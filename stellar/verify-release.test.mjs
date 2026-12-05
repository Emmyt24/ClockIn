import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { verifyRelease } from './verify-release.mjs';

const escrow = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const worker = 'GDXAMD42PZV5MN67U6LLXLTVD53VB3LLB2KN54ROWLDAHYAEVIAVO22Y';
const asset = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const feeAccount = 'GCHTFFIG3GG7SWIKKH4NXF3SARDCOAOPCUTP4EOTNULDSAU75NOZ27LR';

function encode(type, value) {
  return execFileSync('stellar', ['xdr', 'encode', '--type', type], {
    input: `${JSON.stringify(value)}\n`,
    encoding: 'utf8',
  }).trim();
}

function transaction(functionName = 'release_funds', network = 'testnet') {
  const envelopeXdr = encode('TransactionEnvelope', {
    tx: {
      tx: {
        source_account: worker, fee: 100, seq_num: '1', cond: 'none', memo: 'none', ext: 'v0',
        operations: [{
          source_account: null,
          body: { invoke_host_function: {
            host_function: { invoke_contract: {
              contract_address: escrow, function_name: functionName, args: [{ address: worker }, { address: feeAccount }],
            } },
            auth: [],
          } },
        }],
      },
      signatures: [],
    },
  });
  const hash = execFileSync('stellar', ['tx', 'hash', '--network', network], {
    input: `${envelopeXdr}\n`, encoding: 'utf8',
  }).trim();
  return { envelopeXdr, hash };
}

function transfer(amount, contractId = asset, recipient = worker) {
  return encode('ContractEvent', {
    ext: 'v0',
    contract_id: contractId,
    type_: 'contract',
    body: { v0: {
      topics: [{ symbol: 'transfer' }, { address: escrow }, { address: recipient }],
      data: { i128: amount },
    } },
  });
}

function rpc(transaction, status, events = []) {
  return async (url, request) => {
    assert.equal(url, 'https://soroban-testnet.stellar.org');
    assert.equal(JSON.parse(request.body).method, 'getTransaction');
    assert.equal(JSON.parse(request.body).params.hash, transaction.hash);
    return Response.json({ result: {
      status, ledger: 42, envelopeXdr: transaction.envelopeXdr, events: { contractEventsXdr: [events] },
    } });
  };
}

const release = transaction();
const payout = { hash: release.hash, escrow, worker, amount: '10000000' };
const matchingEvent = transfer(payout.amount);

test('verifies a successful Testnet release with a matching USDC transfer', async () => {
  const feeEvent = transfer('30000', asset, feeAccount);
  const receipt = await verifyRelease(payout, rpc(release, 'SUCCESS', [feeEvent, matchingEvent]));
  assert.deepEqual(receipt, {
    status: 'verified', network: 'testnet', hash: release.hash, escrow, worker,
    asset: 'USDC', amountBaseUnits: payout.amount, ledger: 42,
  });
});

test('the protocol fee transfer does not verify as a payout', async () => {
  const feeEvent = transfer('30000', asset, feeAccount);
  await assert.rejects(
    verifyRelease({ ...payout, worker: feeAccount, amount: '30000' }, rpc(release, 'SUCCESS', [feeEvent, matchingEvent])),
    /fee account/,
  );
});

test('checks the protocol fee separately from the worker transfer when expected', async () => {
  const feeEvent = transfer('30000', asset, feeAccount);
  const zeroPlatformFee = transfer('0', asset, escrow);
  const request = rpc(release, 'SUCCESS', [feeEvent, zeroPlatformFee, matchingEvent]);
  assert.equal((await verifyRelease({ ...payout, fee: '30000' }, request)).status, 'verified');
  await assert.rejects(verifyRelease({ ...payout, fee: '30001' }, request), /protocol fee/);
});

test('returns distinct statuses for missing and failed transactions', async () => {
  assert.equal((await verifyRelease(payout, rpc(release, 'NOT_FOUND'))).status, 'unconfirmed');
  assert.equal((await verifyRelease(payout, rpc(release, 'FAILED', [matchingEvent]))).status, 'failed');
});

test('rejects a release with the wrong asset or amount', async () => {
  const wrongAsset = transfer(payout.amount, escrow);
  const wrongAmount = transfer('9000000');
  for (const event of [wrongAsset, wrongAmount]) {
    await assert.rejects(verifyRelease(payout, rpc(release, 'SUCCESS', [event])), /expected net USDC payout/);
  }
});

test('rejects a payout from a different invoke function or network', async () => {
  const dispute = transaction('resolve_dispute');
  await assert.rejects(
    verifyRelease({ ...payout, hash: dispute.hash }, rpc(dispute, 'SUCCESS', [matchingEvent])),
    /direct release_funds call/,
  );
  const mainnet = transaction('release_funds', 'mainnet');
  await assert.rejects(
    verifyRelease({ ...payout, hash: mainnet.hash }, rpc(mainnet, 'SUCCESS', [matchingEvent])),
    /does not match the Testnet hash/,
  );
});
