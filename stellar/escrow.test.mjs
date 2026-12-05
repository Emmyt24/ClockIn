import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { escrowTransaction, prepareEscrow, submitEscrow } from './escrow.mjs';
import { transactionHash, usdcContract } from './testnet.mjs';

const client = 'GCHTFFIG3GG7SWIKKH4NXF3SARDCOAOPCUTP4EOTNULDSAU75NOZ27LR';
const worker = 'GDXAMD42PZV5MN67U6LLXLTVD53VB3LLB2KN54ROWLDAHYAEVIAVO22Y';
const escrow = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const factory = 'CDHAZ2RTE2MDHYQQ7NATF5IVKIFVGLX6FHJ66OPK6MUXBSTRRXFXJ6QB';
const job = { client, worker, escrow, amount: '1.25', engagementId: 'clockin-01234567-89ab-4def-8123-456789abcdef' };
const address = (value) => ({ address: value });
const map = (entries) => ({ map: Object.keys(entries).sort().map((symbol) => ({ key: { symbol }, val: entries[symbol] })) });

function encode(type, value) {
  return execFileSync('stellar', ['xdr', 'encode', '--type', type], {
    input: JSON.stringify(value), encoding: 'utf8',
  }).trim();
}

const terms = map({
  amount: { i128: '12500000' },
  engagement_id: { string: job.engagementId },
  title: { string: 'ClockIn freelance job' },
  description: { string: 'Single-deliverable Testnet escrow' },
  platform_fee: { u32: 0 },
  receiver_memo: { i128: '0' },
  trustline: map({ address: address(usdcContract) }),
  milestones: { vec: [map({ approved: { bool: false }, description: { string: 'Deliver the agreed work' }, status: { string: 'pending' } })] },
  flags: map({ disputed: { bool: false }, released: { bool: false }, resolved: { bool: false } }),
  roles: map({
    approver: address(client), platform_address: address(client), release_signer: address(client),
    dispute_resolver: address(client), service_provider: address(worker), receiver: address(worker),
  }),
});

function envelope(contract, source, name, args, signatures = []) {
  return encode('TransactionEnvelope', { tx: {
    signatures,
    tx: {
      source_account: source, fee: 100, seq_num: '1', cond: { time: { min_time: '0', max_time: '1800000000' } }, memo: 'none', ext: 'v0',
      operations: [{ source_account: null, body: { invoke_host_function: {
        host_function: { invoke_contract: { contract_address: contract, function_name: name, args } }, auth: [],
      } } }],
    },
  } });
}

test('prepares all five actions with the correct signer and matching on-chain inputs', async () => {
  const actions = [
    ['create', client, factory, 'tw_new_single_release_escrow', [address(client), { bytes: '00'.repeat(32) }, { bytes: '01'.repeat(32) }, { symbol: 'initialize_escrow' }, { vec: [terms] }, { vec: [] }], 'deploy'],
    ['fund', client, escrow, 'fund_escrow', [address(client), terms, { i128: '12500000' }], 'fund'],
    ['deliver', worker, escrow, 'change_milestone_status', [{ i128: '0' }, { string: 'ready for review' }, 'void', address(worker)], 'change-milestone-status'],
    ['approve', client, escrow, 'approve_milestone', [{ i128: '0' }, address(client)], 'approve-milestone'],
    ['release', client, escrow, 'release_funds', [address(client), address(factory)], 'release-funds'],
  ];

  for (const [action, signer, contract, method, args, path] of actions) {
    const xdr = envelope(contract, signer, method, args);
    const prepared = await prepareEscrow({ action, job, signer }, { apiKey: 'test-key', factory, request: async (url, options) => {
      assert.equal(url, `https://beta.api.trustlesswork.com/escrow/single-release/v1/${path}`);
      assert.equal(options.headers['x-api-key'], 'test-key');
      const payload = JSON.parse(options.body);
      if (action === 'create') {
        assert.equal(payload.trustline.contractId, usdcContract);
        assert.equal(payload.roles.receiver, worker);
      } else {
        assert.equal(payload.contractId, escrow);
      }
      if (['deliver', 'approve'].includes(action)) assert.equal(payload.milestoneIndex, 0);
      return Response.json({ unsignedXdr: xdr, txHash: transactionHash(xdr) });
    } });
    assert.equal(prepared.hash, transactionHash(xdr));
    assert.equal(prepared.expiresAt, 1_800_000_000);
  }
});

test('rejects a wrong signer and a provider response that changes the funded amount', async () => {
  await assert.rejects(prepareEscrow({ action: 'fund', job, signer: worker }, { apiKey: 'test-key' }), /client account/);
  const xdr = envelope(escrow, client, 'fund_escrow', [address(client), terms, { i128: '12500001' }]);
  await assert.rejects(prepareEscrow({ action: 'fund', job, signer: client }, {
    apiKey: 'test-key', request: async () => Response.json({ unsignedXdr: xdr, txHash: transactionHash(xdr) }),
  }), /differs from the requested/);
});

test('rejects a different provider hash for an otherwise matching transaction', async () => {
  const xdr = envelope(escrow, client, 'release_funds', [address(client), address(factory)]);
  await assert.rejects(prepareEscrow({ action: 'release', job, signer: client }, {
    apiKey: 'test-key', request: async () => Response.json({ unsignedXdr: xdr, txHash: '0'.repeat(64) }),
  }), /hash does not match/);
});

test('reuses a submitted hash and gets a created escrow ID from its confirmed event', async () => {
  const xdr = envelope(factory, client, 'tw_new_single_release_escrow', [], [{ hint: '01020304', signature: 'ff'.repeat(64) }]);
  const hash = transactionHash(xdr);
  const event = encode('ContractEvent', {
    ext: 'v0', type_: 'contract', contract_id: escrow,
    body: { v0: { topics: [{ symbol: 'tw_init' }], data: 'void' } },
  });
  const rpc = async (_, request) => {
    const { method, params } = JSON.parse(request.body);
    if (method === 'sendTransaction') {
      assert.equal(params.transaction, xdr);
      return Response.json({ result: { status: 'DUPLICATE', hash } });
    }
    assert.equal(params.hash, hash);
    return Response.json({ result: {
      status: 'SUCCESS', envelopeXdr: xdr, ledger: 42, events: { contractEventsXdr: [[event]] },
    } });
  };
  assert.deepEqual(await submitEscrow({ hash, xdr }, rpc), { hash });
  assert.deepEqual(await escrowTransaction(hash, rpc), { status: 'confirmed', ledger: 42, escrow });
});
