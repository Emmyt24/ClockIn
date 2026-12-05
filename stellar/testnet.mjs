import { execFileSync } from 'node:child_process';

export const rpcUrl = 'https://soroban-testnet.stellar.org';
export const networkPassphrase = 'Test SDF Network ; September 2015';
export const usdcIssuer = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const usdcContract = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
export const isAccount = (value) => typeof value === 'string' && /^G[A-Z2-7]{55}$/.test(value);
export const isContract = (value) => typeof value === 'string' && /^C[A-Z2-7]{55}$/.test(value);
export const isHash = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

function stellar(args, input = '') {
  return execFileSync('stellar', args, {
    input: `${input}\n`, encoding: 'utf8', timeout: 5_000, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

export function decodeEnvelope(xdr) {
  return JSON.parse(stellar(['xdr', 'decode', '--type', 'TransactionEnvelope'], xdr));
}

export function transactionHash(xdr) {
  return stellar(['tx', 'hash', '--network-passphrase', networkPassphrase], xdr);
}

export function decodeEvents(xdr) {
  if (!xdr?.length) return [];
  if (!xdr.every((event) => typeof event === 'string' && /^AAAA[A-Za-z0-9+/]*={0,2}$/.test(event))) {
    throw new Error('Stellar returned invalid contract event XDR.');
  }
  return stellar(['xdr', 'decode', '--type', 'ContractEvent', '--input', 'single-base64', '--', ...xdr])
    .split('\n').map((line) => JSON.parse(line));
}

export async function rpc(method, params, request = fetch) {
  const response = await request(rpcUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10_000), redirect: 'error',
  });
  if (!response.ok) throw new Error(`Stellar RPC returned HTTP ${response.status}.`);
  const { result, error } = await response.json();
  if (error || !result) throw new Error('Stellar RPC did not return a result.');
  return result;
}
