import { pathToFileURL } from 'node:url';
import { decodeEnvelope, decodeEvents, isAccount, isContract, isHash, rpc, transactionHash, usdcContract } from './testnet.mjs';

export async function verifyRelease({ hash, escrow, worker, amount, fee }, request = fetch) {
  if (!isHash(hash)) {
    throw new Error('Provide a lowercase 64-character transaction hash.');
  }
  if (!isContract(escrow) || !isAccount(worker)) {
    throw new Error('Provide a Stellar escrow contract ID and a Stellar worker account.');
  }
  if (typeof amount !== 'string' || !/^[1-9][0-9]{0,38}$/.test(amount) || BigInt(amount) >= 2n ** 127n) {
    throw new Error('Provide the expected net payment as a positive i128 integer in USDC base units.');
  }

  const result = await rpc('getTransaction', { hash }, request);
  if (result.status === 'NOT_FOUND') return { status: 'unconfirmed', hash };
  if (!['SUCCESS', 'FAILED'].includes(result.status) || !result.envelopeXdr) {
    throw new Error('Stellar RPC returned an unexpected transaction result.');
  }

  const envelopeHash = transactionHash(result.envelopeXdr);
  if (envelopeHash !== hash) throw new Error('The transaction envelope does not match the Testnet hash.');
  if (result.status === 'FAILED') return { status: 'failed', hash };

  const envelope = decodeEnvelope(result.envelopeXdr);
  const operations = envelope.tx?.tx.operations;
  const invocation = operations?.[0]?.body.invoke_host_function?.host_function.invoke_contract;
  if (operations?.length !== 1 || invocation?.contract_address !== escrow || invocation.function_name !== 'release_funds') {
    throw new Error('Expected a direct release_funds call to the specified escrow.');
  }
  const feeAccount = invocation.args[1]?.address;
  if (feeAccount === worker) {
    throw new Error('The expected recipient is the Trustless Work fee account.');
  }

  const eventXdr = result.events?.contractEventsXdr?.[0];
  if (!Array.isArray(eventXdr) || !eventXdr.length) {
    throw new Error('The successful transaction has no contract events to verify.');
  }

  const events = decodeEvents(eventXdr);
  const outgoing = events.filter((event) => {
    const { topics } = event.body.v0;
    return event.type_ === 'contract' && event.contract_id === usdcContract &&
      topics[0]?.symbol === 'transfer' && topics[1]?.address === escrow;
  });
  const payments = outgoing.filter((event) => event.body.v0.topics[2]?.address === worker);
  if (payments.length !== 1 || payments[0].body.v0.data.i128 !== amount) {
    throw new Error('The transaction does not contain the expected net USDC payout.');
  }
  if (fee !== undefined) {
    // The single-release contract can emit a zero-value platform transfer.
    const transfers = outgoing.filter((event) => event.body.v0.data.i128 !== '0');
    const fees = transfers.filter((event) => event.body.v0.topics[2]?.address === feeAccount);
    const matches = fee === '0'
      ? transfers.length === 1
      : transfers.length === 2 && fees.length === 1 && fees[0].body.v0.data.i128 === fee;
    if (!matches) throw new Error('The transaction does not contain the expected USDC protocol fee.');
  }

  return { status: 'verified', network: 'testnet', hash, escrow, worker, asset: 'USDC', amountBaseUnits: amount, ledger: result.ledger };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [hash, escrow, worker, amount] = process.argv.slice(2);
  try {
    const receipt = await verifyRelease({ hash, escrow, worker, amount });
    console.log(JSON.stringify(receipt, null, 2));
    process.exitCode = receipt.status === 'verified' ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    if (error.cause?.code) console.error(error.cause.code);
    process.exitCode = 1;
  }
}
