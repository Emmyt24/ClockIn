const steps = [
  ['create', 'Create escrow', 'client'], ['fund', 'Fund escrow', 'client'],
  ['deliver', 'Mark work ready', 'worker'], ['approve', 'Approve work', 'client'], ['release', 'Release payment', 'client'],
];
const key = 'clockin-stellar-testnet-job-v1';
const byId = (id) => document.getElementById(id);
const form = byId('job');
const inputs = ['client', 'worker', 'amount'].map(byId);
const status = byId('status');
const advance = byId('advance');
const check = byId('check');
const resend = byId('resend');
let busy = false;
let config = {};
let job = null;
try {
  const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
  if (Array.isArray(saved?.history)) job = saved;
} catch {
  status.textContent = 'This browser could not restore the saved job.';
}

async function api(path, data) {
  const response = await fetch(path, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function save() {
  if (job) localStorage.setItem(key, JSON.stringify(job));
  else localStorage.removeItem(key);
}

function render() {
  const done = job?.history.length ?? 0;
  if (job) for (const input of inputs) input.value = job[input.id];
  for (const input of inputs) input.disabled = Boolean(job) || busy;
  const list = byId('steps');
  list.replaceChildren(...steps.map(([, label, role], index) => {
    const row = document.createElement('li');
    row.textContent = `${label} · ${role}`;
    if (index < done) {
      const explorer = document.createElement('a');
      explorer.textContent = 'Confirmed';
      explorer.href = `https://stellar.expert/explorer/testnet/tx/${job.history[index]}`;
      explorer.target = '_blank';
      explorer.rel = 'noopener noreferrer';
      row.append(' · ', explorer);
    } else if (index === done) {
      row.setAttribute('aria-current', 'step');
      if (job?.pending) row.append(' · awaiting confirmation');
    }
    return row;
  }));
  const escrow = byId('escrow');
  escrow.hidden = !job?.escrow;
  escrow.textContent = job?.escrow ?? '';
  advance.hidden = Boolean(job?.pending) || done === steps.length;
  advance.disabled = busy || !config.signingEnabled;
  advance.textContent = steps[done]?.[1] ?? 'Complete';
  check.hidden = resend.hidden = !job?.pending;
  check.disabled = resend.disabled = busy;
  byId('receipt').hidden = done < steps.length;
  byId('new-job').hidden = !job || Boolean(job.pending);
  byId('new-job').disabled = busy;
}

async function run(action) {
  if (busy) return;
  status.textContent = '';
  busy = true;
  render();
  try {
    await action();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    busy = false;
    render();
  }
}

async function reconcile() {
  const { hash, expiresAt, preparedAt } = job.pending;
  const result = await api(`/api/tx?hash=${encodeURIComponent(hash)}`);
  if (result.status === 'pending') {
    if (expiresAt && result.latestLedgerAt > expiresAt && result.oldestLedgerAt < preparedAt) {
      job.pending = null;
      save();
      status.textContent = 'The transaction expired before confirmation. Prepare this step again.';
      return;
    }
    status.textContent = 'Stellar has yet to report a result. Check again after the next ledger closes.';
    return;
  }
  if (result.status === 'confirmed') {
    if (!job.escrow) {
      if (!result.escrow) throw new Error('The create transaction confirmed, but its escrow ID could not be recovered. Open the transaction in Stellar Expert.');
      job.escrow = result.escrow;
    }
    job.history.push(hash);
    status.textContent = 'Transaction confirmed on Stellar Testnet.';
  } else {
    status.textContent = 'Stellar rejected the transaction. Review the Testnet accounts and try this step again.';
  }
  job.pending = null;
  save();
}

async function submit() {
  await api('/api/submit', job.pending);
  await reconcile();
}

advance.addEventListener('click', () => {
  if (!job && !form.reportValidity()) return;
  void run(async () => {
    const current = job ?? {
      engagementId: `clockin-${crypto.randomUUID()}`, history: [],
      ...Object.fromEntries(inputs.map((input) => [input.id, input.value.trim()])),
    };
    const [action, , role] = steps[current.history.length];
    const wallet = window.freighterApi;
    if (!wallet || !(await wallet.isConnected()).isConnected) throw new Error('Install the Varial (Freighter) browser wallet and reload this page.');
    const access = await wallet.requestAccess();
    if (access.error) throw new Error(access.error.message);
    if (access.address !== current[role]) throw new Error(`Switch to the ${role} account in your wallet.`);
    const network = await wallet.getNetwork();
    if (network.networkPassphrase !== config.networkPassphrase) throw new Error('Switch the wallet to Stellar Testnet.');

    const prepared = await api('/api/prepare', { action, job: current, signer: access.address });
    const signed = await wallet.signTransaction(prepared.xdr, {
      address: access.address, networkPassphrase: config.networkPassphrase,
    });
    if (signed.error) throw new Error(signed.error.message);
    if (!signed.signedTxXdr || signed.signerAddress !== access.address) throw new Error('The expected account did not sign the transaction.');
    current.pending = {
      hash: prepared.hash, xdr: signed.signedTxXdr,
      expiresAt: prepared.expiresAt, preparedAt: Math.floor(Date.now() / 1000),
    };
    job = current;
    save();
    await submit();
  });
});

check.addEventListener('click', () => void run(reconcile));
resend.addEventListener('click', () => void run(submit));
form.addEventListener('submit', (event) => { event.preventDefault(); advance.click(); });
byId('new-job').addEventListener('click', () => {
  if (!window.confirm('Clear this job from the browser and start another? Keep the escrow or receipt details if you need them later.')) return;
  job = null;
  save();
  form.reset();
  byId('verify').reset();
  byId('receipt-status').textContent = status.textContent = '';
  byId('explorer').hidden = byId('share').hidden = byId('copy').hidden = true;
  render();
});

byId('verify').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  const current = job;
  const receiptStatus = byId('receipt-status');
  const explorer = byId('explorer');
  explorer.hidden = byId('share').hidden = byId('copy').hidden = true;
  button.disabled = true;
  try {
    const net = byId('net').value.trim();
    if (!/^\d+(?:\.\d{1,7})?$/.test(net)) throw new Error('Enter the agreed net USDC amount with up to seven decimal places.');
    const [whole, fraction = ''] = net.split('.');
    const amount = (BigInt(whole) * 10_000_000n + BigInt(fraction.padEnd(7, '0'))).toString();
    const reference = { hash: current.history.at(-1), escrow: current.escrow, worker: current.worker, amount };
    const result = await api('/api/receipt', reference);
    if (current !== job) return;
    if (result.status !== 'verified') throw new Error('The release could not be confirmed on Stellar Testnet.');
    receiptStatus.textContent = `Verified ${net} USDC on Stellar Testnet.`;
    explorer.href = `https://stellar.expert/explorer/testnet/tx/${result.hash}`;
    byId('receipt-data').value = JSON.stringify(reference);
    explorer.hidden = byId('share').hidden = byId('copy').hidden = false;
  } catch (error) {
    if (current === job) receiptStatus.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

byId('copy').addEventListener('click', async () => {
  const reference = byId('receipt-data');
  try {
    await navigator.clipboard.writeText(reference.value);
    byId('receipt-status').textContent = 'Receipt copied. Paste it into ClockIn Android.';
  } catch {
    reference.focus();
    reference.select();
  }
});

try {
  config = await api('/api/config');
  if (!config.signingEnabled) {
    byId('setup').textContent = 'Set CLOCKIN_TRUSTLESS_WORK_API_KEY on the companion server to enable wallet actions.';
    byId('setup').hidden = false;
  }
} catch (error) {
  status.textContent = error.message;
}
render();
