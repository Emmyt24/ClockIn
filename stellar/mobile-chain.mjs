import { Address, Keypair, Transaction, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import { escrowTransaction, prepareEscrow, submitEscrow } from './escrow.mjs';
import { decodeEnvelope, networkPassphrase, rpc, usdcContract } from './testnet.mjs';
import { verifyRelease } from './verify-release.mjs';
import { MobileApiError } from './wallet-auth.mjs';

const unitsPerUsdc = 10_000_000n;
const symbol = (value) => xdr.ScVal.scvSymbol(value);
const dataKey = (address, key) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: Address.fromString(address).toScAddress(),
  key,
  durability: xdr.ContractDataDurability.persistent,
})).toXDR('base64');

export function formatUsdc(units) {
  const amount = BigInt(units);
  const whole = amount / unitsPerUsdc;
  const fractional = (amount % unitsPerUsdc).toString().padStart(7, '0').replace(/0+$/, '');
  return fractional ? `${whole}.${fractional}` : whole.toString();
}

function escrowStateMismatch() {
  return new MobileApiError(409, 'escrow_changed', 'The Stellar escrow no longer matches this job. Refresh its status.');
}

export async function readEscrow(job, request = fetch) {
  const storageKey = xdr.ScVal.scvVec([symbol('Escrow')]);
  const escrowKey = dataKey(job.escrow, storageKey);
  const instanceKey = dataKey(job.escrow, xdr.ScVal.scvLedgerKeyContractInstance());
  const balanceKey = dataKey(usdcContract, xdr.ScVal.scvVec([symbol('Balance'), Address.fromString(job.escrow).toScVal()]));
  const { entries } = await rpc('getLedgerEntries', { keys: [escrowKey, instanceKey, balanceKey] }, request);
  if (!Array.isArray(entries)) throw new Error('Missing Stellar ledger entries.');
  const getEntry = (key) => {
    const entry = entries.find((item) => item.key === key);
    if (!entry) return null;
    return xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64').contractData.val;
  };
  const instance = getEntry(instanceKey);
  const escrowValue = getEntry(escrowKey) ?? instance?.value?.storage?.find(
    (entry) => entry.key.toXdr('base64') === storageKey.toXdr('base64'),
  )?.val;
  const escrow = escrowValue ? scValToNative(escrowValue) : null;
  const roles = escrow?.roles;
  const flags = escrow?.flags;
  const milestone = escrow?.milestones?.[0];
  if (!roles || !flags || !milestone ||
      escrow.engagement_id !== job.id || BigInt(escrow.amount) !== BigInt(job.amount) ||
      escrow.trustline?.address !== usdcContract || escrow.platform_fee !== 0 ||
      escrow.milestones.length !== 1 ||
      roles.approver !== job.client || roles.release_signer !== job.client ||
      roles.dispute_resolver !== job.client || (roles.platform_address ?? roles.platform) !== job.client ||
      roles.service_provider !== job.worker || roles.receiver !== job.worker) {
    throw escrowStateMismatch();
  }
  if (flags.disputed !== false || flags.resolved !== false || typeof flags.released !== 'boolean' ||
      typeof milestone.approved !== 'boolean' || !['ready for review', 'pending'].includes(milestone.status)) {
    throw escrowStateMismatch();
  }
  const balance = getEntry(balanceKey);
  const amountHeld = balance === null ? 0n : BigInt(scValToNative(balance).amount);
  if (amountHeld < 0n) throw escrowStateMismatch();
  const stage = flags.released
    ? 'released'
    : milestone.approved
      ? 'approved'
      : milestone.status === 'ready for review'
        ? 'delivered'
        : amountHeld >= BigInt(job.amount) ? 'funded' : 'created';
  return { stage, amountHeld };
}

export function verifySignedTransaction(xdrString, attempt) {
  if (typeof xdrString !== 'string' || xdrString.length > 262_144) {
    throw new MobileApiError(400, 'invalid_transaction', 'Provide the signed Stellar transaction.');
  }
  try {
    const transaction = TransactionBuilder.fromXDR(xdrString, networkPassphrase);
    if (transaction instanceof Transaction &&
        transaction.source === attempt.signer &&
        Buffer.from(transaction.hash()).toString('hex') === attempt.hash &&
        transaction.toXDR() === xdrString &&
        transaction.signatures.length === 1) {
      const keypair = Keypair.fromPublicKey(attempt.signer);
      const [proof] = transaction.signatures;
      if (Buffer.from(proof.hint.toBytes()).equals(keypair.signatureHint()) &&
          keypair.verify(transaction.hash(), proof.signature.toBytes())) return;
    }
  } catch {
    // Report corrupt envelopes and invalid signatures in the same way.
  }
  throw new MobileApiError(400, 'invalid_transaction', 'The wallet signature does not match the prepared Testnet transaction.');
}

export function stellarMobileChain({ apiKey, factory, request = fetch }) {
  return {
    read: (job) => readEscrow(job, request),
    async prepare(action, job, signer) {
      const prepared = await prepareEscrow({
        action,
        signer,
        job: {
          client: job.client, worker: job.worker,
          engagementId: job.id, escrow: job.escrow, amount: formatUsdc(job.amount),
        },
      }, { apiKey, factory, request });
      const tx = decodeEnvelope(prepared.xdr).tx.tx;
      const auth = tx.operations[0].body.invoke_host_function.auth;
      if (!Array.isArray(auth) || auth.some((entry) => entry.credentials !== 'source_account') ||
          !Number.isSafeInteger(tx.fee) || tx.fee <= 0) {
        throw new Error('The provider prepared unexpected authorization or fees.');
      }
      return { ...prepared, fee: tx.fee };
    },
    verifySignature: verifySignedTransaction,
    submit: (hash, signedXdr) => submitEscrow({ hash, xdr: signedXdr }, request),
    status: (hash) => escrowTransaction(hash, request),
    async receipt(job) {
      const gross = BigInt(job.amount);
      // Trustless Work single-release charges 30 basis points. ClockIn sets
      // the platform fee to zero and verifies the exact net transfer on-chain.
      const fee = gross * 30n / 10_000n;
      return verifyRelease({
        hash: job.releaseHash,
        escrow: job.escrow,
        worker: job.worker,
        amount: (gross - fee).toString(),
        fee: fee.toString(),
      }, request);
    },
  };
}
