import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { escrowTransaction, prepareEscrow, RequestError, submitEscrow } from './escrow.mjs';
import { verifyRelease } from './verify-release.mjs';
import { networkPassphrase } from './testnet.mjs';

const pages = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/companion.js', ['companion.js', 'text/javascript; charset=utf-8']],
  ['/clockin.css', ['clockin.css', 'text/css; charset=utf-8']],
]);

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function body(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError('Send an application/json request.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 280_000) throw new RequestError('Request body is too large.');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Report malformed JSON and non-object payloads in the same way.
  }
  throw new RequestError('Send a JSON object.');
}

export function companion({ apiKey, factory, request: upstream = fetch } = {}) {
  return createServer(async (request, response) => {
    try {
      if (!/^(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?$/.test(request.headers.host ?? '')) {
        return json(response, 403, { error: 'Use the companion’s localhost address.' });
      }
      const url = new URL(request.url, 'http://localhost');
      const page = pages.get(url.pathname);
      if (request.method === 'GET' && page) {
        const [file, type] = page;
        const text = await readFile(new URL(`./web/${file}`, import.meta.url));
        response.writeHead(200, {
          'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'self'; script-src 'self' https://unpkg.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
        });
        response.end(text);
        return;
      }
      if (request.method === 'GET' && url.pathname === '/api/config') {
        return json(response, 200, { signingEnabled: Boolean(apiKey), networkPassphrase });
      }
      if (request.method === 'GET' && url.pathname === '/api/tx') {
        return json(response, 200, await escrowTransaction(url.searchParams.get('hash'), upstream));
      }
      if (request.method === 'POST') {
        const origin = request.headers.origin;
        if (origin && ![`http://${request.headers.host}`, `https://${request.headers.host}`].includes(origin)) {
          return json(response, 403, { error: 'Open the companion directly to submit a request.' });
        }
        switch (url.pathname) {
          case '/api/prepare':
            return json(response, 200, await prepareEscrow(await body(request), { apiKey, factory, request: upstream }));
          case '/api/submit':
            if (!apiKey) throw new RequestError('Set CLOCKIN_TRUSTLESS_WORK_API_KEY on the companion server.');
            return json(response, 200, await submitEscrow(await body(request), upstream));
          case '/api/receipt':
            try {
              return json(response, 200, await verifyRelease(await body(request), upstream));
            } catch (error) {
              if (error instanceof RequestError) throw error;
              if (error.cause || error.name === 'TimeoutError') {
                return json(response, 502, { error: 'Stellar Testnet is currently unreachable. Try again.' });
              }
              return json(response, 422, { error: error.message });
            }
        }
      }
      json(response, 404, { error: 'This route does not exist.' });
    } catch (error) {
      if (error instanceof RequestError) return json(response, 400, { error: error.message });
      json(response, 502, { error: 'The Testnet service could not complete the request. Check its status before retrying.' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = companion({
    apiKey: process.env.CLOCKIN_TRUSTLESS_WORK_API_KEY?.trim(),
    factory: process.env.CLOCKIN_STELLAR_FACTORY,
  });
  const port = Number(process.env.CLOCKIN_STELLAR_PORT ?? '8787');
  server.listen(port, '127.0.0.1', () => {
    console.log(`ClockIn Stellar Testnet companion at http://127.0.0.1:${server.address().port}`);
  });
}
