import { decodeEnvelope, decodeEvents, isAccount, isContract, isHash, rpc, transactionHash, usdcContract } from './testnet.mjs';

const provider = 'https://beta.api.trustlesswork.com';
const title = 'ClockIn freelance job';
const description = 'Single-deliverable Testnet escrow';
const milestone = 'Deliver the agreed work';
const ready = 'ready for review';
const prefix = '/escrow/single-release/v1/';

const steps = {
  create: { path: `${prefix}deploy`, method: 'tw_new_single_release_escrow', role: 'client' },
  fund: { path: `${prefix}fund`, method: 'fund_escrow', role: 'client' },
  deliver: { path: `${prefix}change-milestone-status`, method: 'change_milestone_status', role: 'worker' },
  approve: { path: `${prefix}approve-milestone`, method: 'approve_milestone', role: 'client' },
  release: { path: `${prefix}release-funds`, method: 'release_funds', role: 'client' },
};

export class RequestError extends Error {}

function expect(condition, message) {
  if (!condition) throw new RequestError(message);
}

function baseUnits(amount) {
  expect(typeof amount === 'string' && /^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,7})?$/.test(amount), 'Enter an amount with up to seven decimal places.');
  const [whole, fraction = ''] = amount.split('.');
  const units = BigInt(whole) * 10_000_000n + BigInt(fraction.padEnd(7, '0'));
  expect(units > 0n && units <= BigInt(Number.MAX_SAFE_INTEGER), 'Enter a positive USDC amount within the supported range.');
  return units.toString();
}

function fields(value) {
  return Object.fromEntries((value?.map ?? []).map(({ key, val }) => [key.symbol, val]));
}

function matchesEscrow(value, job, units) {
  const escrow = fields(value);
  const roles = fields(escrow.roles);
  const flags = fields(escrow.flags);
  const terms = fields(escrow.milestones?.vec?.[0]);
  return escrow.amount?.i128 === units && escrow.engagement_id?.string === job.engagementId &&
    escrow.title?.string === title && escrow.description?.string === description && escrow.platform_fee?.u32 === 0 &&
    fields(escrow.trustline).address?.address === usdcContract && escrow.milestones?.vec?.length === 1 &&
    terms.description?.string === milestone && terms.approved?.bool === false && terms.status?.string === 'pending' &&
    flags.disputed?.bool === false && flags.released?.bool === false && flags.resolved?.bool === false &&
    escrow.receiver_memo?.i128 === '0' &&
    roles.approver?.address === job.client && roles.platform_address?.address === job.client &&
    roles.release_signer?.address === job.client && roles.dispute_resolver?.address === job.client &&
    roles.service_provider?.address === job.worker && roles.receiver?.address === job.worker;
}

function payload(action, job, signer) {
  const contractId = job.escrow;
  switch (action) {
    case 'create':
      return {
        signer, engagementId: job.engagementId, title, description,
        amount: Number(job.amount), platformFee: 0, milestones: [{ description: milestone }],
        roles: {
          approver: job.client, platformAddress: job.client, releaseSigner: job.client,
          disputeResolver: job.client, serviceProvider: job.worker, receiver: job.worker,
        },
        trustline: { symbol: 'USDC', contractId: usdcContract },
      };
    case 'fund': return { contractId, signer, amount: Number(job.amount) };
    case 'deliver': return { contractId, milestoneIndex: 0, newStatus: ready, newEvidence: '', serviceProvider: signer };
    case 'approve': return { contractId, milestoneIndex: 0, approver: signer };
    case 'release': return { contractId, releaseSigner: signer };
  }
}

function matchesArguments(action, args, job, signer, units) {
  switch (action) {
    case 'create':
      // The factory calls initialize_escrow with the escrow supplied in init_args.
      return args[0]?.address === signer && args[3]?.symbol === 'initialize_escrow' &&
        args[4]?.vec?.length === 1 && matchesEscrow(args[4].vec[0], job, units);
    case 'fund': return args[0]?.address === signer && matchesEscrow(args[1], job, units) && args[2]?.i128 === units;
    case 'deliver': return args[0]?.i128 === '0' && args[1]?.string === ready &&
      (args[2] === 'void' || args[2]?.string === '') && args[3]?.address === signer;
    case 'approve': return args[0]?.i128 === '0' && args[1]?.address === signer;
    case 'release': return args[0]?.address === signer;
  }
}

export async function prepareEscrow({ action, job, signer }, { apiKey, factory, request = fetch }) {
  const step = Object.hasOwn(steps, action) ? steps[action] : null;
  expect(step && job && isAccount(job.client) && isAccount(job.worker) && job.client !== job.worker, 'Use separate Stellar client and worker accounts.');
  expect(signer === job[step.role], `Connect the ${step.role} account in your wallet.`);
  expect(typeof job.engagementId === 'string' && /^clockin-[0-9a-f-]{36}$/.test(job.engagementId), 'Invalid job reference.');
  if (action === 'create') {
    expect(!factory || isContract(factory), 'CLOCKIN_STELLAR_FACTORY must be a Stellar contract ID.');
  } else {
    expect(isContract(job.escrow), 'A confirmed escrow contract is required.');
  }
  const units = baseUnits(job.amount);
  if (!apiKey) throw new RequestError('Set CLOCKIN_TRUSTLESS_WORK_API_KEY on the companion server.');

  const response = await request(`${provider}${step.path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify(payload(action, job, signer)),
    signal: AbortSignal.timeout(15_000), redirect: 'error',
  });
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    const message = typeof details.detail === 'string' ? ` ${details.detail.replaceAll(apiKey, '[redacted]').slice(0, 250)}` : '';
    throw new RequestError(`Trustless Work could not prepare the transaction (${response.status}).${message}`);
  }

  const { unsignedXdr: unsignedTransaction, txHash } = await response.json();
  expect(typeof unsignedTransaction === 'string' && unsignedTransaction.length > 0, 'Trustless Work returned no unsigned transaction.');
  const envelope = decodeEnvelope(unsignedTransaction).tx;
  const operations = envelope?.tx.operations;
  const operation = operations?.[0];
  const invocation = operation?.body.invoke_host_function?.host_function.invoke_contract;
  const target = action === 'create' ? factory : job.escrow;
  expect(envelope?.signatures.length === 0 && envelope.tx.source_account === signer && operations.length === 1 &&
    (operation.source_account ?? signer) === signer && isContract(invocation?.contract_address) &&
    (!target || invocation.contract_address === target) &&
    invocation.function_name === step.method && matchesArguments(action, invocation.args, job, signer, units),
  'The prepared transaction differs from the requested escrow action.');
  const timeBounds = envelope.tx.cond?.time ?? envelope.tx.cond?.v2?.time_bounds;
  const hash = transactionHash(unsignedTransaction);
  expect(txHash === hash, 'Trustless Work’s transaction hash does not match the unsigned Testnet transaction.');
  return {
    xdr: unsignedTransaction,
    hash,
    expiresAt: Number(timeBounds?.max_time ?? 0),
  };
}

export async function submitEscrow({ hash, xdr }, request = fetch) {
  expect(isHash(hash) && typeof xdr === 'string' && xdr.length <= 262_144, 'Provide the signed Testnet transaction.');
  const envelope = decodeEnvelope(xdr).tx;
  expect(envelope?.signatures.length && transactionHash(xdr) === hash, 'Signed XDR differs from the prepared transaction.');
  const result = await rpc('sendTransaction', { transaction: xdr }, request);
  expect(result.hash === hash && ['PENDING', 'DUPLICATE'].includes(result.status),
    `Stellar did not accept the transaction (${result.status}). Check the transaction hash before retrying.`);
  return { hash };
}

export async function escrowTransaction(hash, request = fetch) {
  expect(isHash(hash), 'Provide a Stellar transaction hash.');
  const result = await rpc('getTransaction', { hash }, request);
  if (result.status === 'NOT_FOUND') return {
    status: 'pending',
    oldestLedgerAt: Number(result.oldestLedgerCloseTime),
    latestLedgerAt: Number(result.latestLedgerCloseTime),
  };
  expect(['SUCCESS', 'FAILED'].includes(result.status) && result.envelopeXdr && transactionHash(result.envelopeXdr) === hash,
    'The Stellar Testnet response does not match the transaction.');
  if (result.status === 'FAILED') return { status: 'failed' };
  const initialized = decodeEvents(result.events?.contractEventsXdr?.[0]).filter((event) =>
    event.type_ === 'contract' && event.body.v0.topics[0]?.symbol === 'tw_init' && isContract(event.contract_id));
  return { status: 'confirmed', ledger: result.ledger, escrow: initialized.length === 1 ? initialized[0].contract_id : null };
}
