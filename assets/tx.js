import { api } from './net.js';
import { validators, latestBlock, block } from './data.js';
import { txHash } from './blocks.js';
import { $, esc, fmt, ago, card, kv, errBox } from './util.js';

const getTx = (c, h) => api(c, `/cosmos/tx/v1beta1/txs/${h}`);
const typeName = (t) => (t || '').split('.').pop().replace(/^Msg/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
const coin = (c, x) => {
  if (!x) return '—';
  if (x.denom === c.denom) return `${(Number(x.amount) / 10 ** c.decimals).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${c.symbol}`;
  return `${fmt(x.amount)} <span class="muted">${esc(x.denom.length > 20 ? x.denom.slice(0, 12) + '…' : x.denom)}</span>`;
};
const coins = (c, a) => Array.isArray(a) ? (a.length ? a.map((x) => coin(c, x)).join(', ') : '—') : coin(c, a);

export function addrLink(c, a, names) {
  if (typeof a !== 'string') return esc(a);
  if (a.startsWith(c.prefix + 'valoper1')) return `<a class="m wrap" href="#/${c.id}/validator/${a}">${names?.get(a) ? esc(names.get(a)) : esc(a)}</a>`;
  if (a.startsWith(c.prefix + '1')) return `<a class="m wrap" href="#/${c.id}/account/${a}">${esc(a)}</a>`;
  return `<span class="m wrap">${esc(a)}</span>`;
}

function msgRows(c, m, names) {
  const skip = new Set(['@type']);
  const label = (k) => k.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
  return Object.entries(m).filter(([k]) => !skip.has(k)).map(([k, v]) => {
    let val;
    if (k === 'amount' || k === 'token' || k === 'value' && v?.denom) val = coins(c, v);
    else if (typeof v === 'string') val = /address|voter|sender|receiver|granter|grantee|delegator|validator/.test(k) ? addrLink(c, v, names) : (k === 'option' ? esc(v.replace('VOTE_OPTION_', '').replace(/_/g, ' ').toLowerCase()) : `<span class="wrap">${esc(v)}</span>`);
    else if (typeof v === 'number' || typeof v === 'boolean') val = esc(String(v));
    else val = `<pre class="m jsonmini">${esc(JSON.stringify(v, null, 2))}</pre>`;
    return kv(label(k), val);
  }).join('');
}

export async function viewTx(ctx, hash) {
  const c = ctx.chain;
  hash = hash.toUpperCase();
  ctx.main.innerHTML = card('<div class="pad muted">Loading transaction…</div>');
  let j, names = new Map();
  try { j = await getTx(c, hash); } catch (e) {
    ctx.main.innerHTML = card(`<div class="pad soon"><b>Transaction not found</b><span class="m muted wrap">${esc(hash)}</span><span class="muted">None of the endpoints could find it. Some nodes do not keep a transaction index.</span><a class="btn" href="#/${c.id}/txs">Recent transactions</a></div>`);
    return;
  }
  if (!ctx.current()) return;
  try { (await validators(c)).all.forEach((v) => names.set(v.op, v.moniker)); } catch {}
  const r = j.tx_response, tx = j.tx || r.tx, msgs = tx?.body?.messages || [];
  const ok = r.code === 0;
  document.title = `Tx ${hash.slice(0, 8)}… · ${c.name} · Vicky_Pulsican Explorer`;
  ctx.main.innerHTML = `
    <div class="head"><div><h1>Transaction</h1><p class="sub m wrap">${esc(r.txhash)}</p></div><button type="button" class="btn" id="cp">Copy hash</button></div>
    <div class="grid4">
      <div class="card stat"><span class="lbl">Status</span><span class="val ${ok ? 'ok' : 'bad'}">${ok ? 'Success' : 'Failed'}</span><span class="note">code ${r.code}${r.codespace ? ' · ' + esc(r.codespace) : ''}</span></div>
      <div class="card stat"><span class="lbl">Height</span><span class="val"><a href="#/${c.id}/block/${r.height}">${fmt(r.height)}</a></span><span class="note">${r.timestamp ? ago(r.timestamp) : '&nbsp;'}</span></div>
      <div class="card stat"><span class="lbl">Fee</span><span class="val small-val">${coins(c, tx?.auth_info?.fee?.amount)}</span><span class="note">&nbsp;</span></div>
      <div class="card stat"><span class="lbl">Gas used / wanted</span><span class="val small-val">${fmt(r.gas_used)}</span><span class="note">of ${fmt(r.gas_wanted)}</span></div>
    </div>
    ${!ok && r.raw_log ? card(`<div class="pad err"><b>Error:</b> ${esc(r.raw_log)}</div>`) : ''}
    ${card(`<div class="pad col"><div class="row sb"><h2>Messages <span class="muted">(${msgs.length})</span></h2>
      <div class="tabs" role="tablist" aria-label="View"><button type="button" role="tab" aria-selected="true" data-v="dec">Decoded</button><button type="button" role="tab" aria-selected="false" data-v="raw">Raw JSON</button></div></div>
      <div id="dec" class="col">${msgs.map((m, i) => `<div class="msg"><div class="msghead"><span class="muted">#${i + 1}</span><b>${esc(typeName(m['@type']))}</b><span class="m muted wrap">${esc(m['@type'])}</span></div><div class="pad">${msgRows(c, m, names)}</div></div>`).join('')}
      ${kv('Memo', tx?.body?.memo ? esc(tx.body.memo) : '<span class="muted">(empty)</span>')}</div>
      <pre id="raw" class="m jsonbox" hidden>${esc(JSON.stringify(j, null, 2))}</pre></div>`)}`;
  $('#cp').onclick = (e) => navigator.clipboard?.writeText(r.txhash).then(() => { e.target.textContent = 'Copied'; setTimeout(() => (e.target.textContent = 'Copy hash'), 1500); });
  ctx.main.querySelectorAll('[data-v]').forEach((b) => b.onclick = () => {
    ctx.main.querySelectorAll('[data-v]').forEach((x) => x.setAttribute('aria-selected', x === b));
    $('#dec').hidden = b.dataset.v !== 'dec'; $('#raw').hidden = b.dataset.v !== 'raw';
  });
}

// recent transactions: hashes from the latest blocks, details from the tx index
export async function viewTxs(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Transactions</h1><p class="sub">The latest transactions on ${esc(c.chainId)}, taken from the newest blocks.</p></div></div>
    ${card(`<div class="tw"><table class="t wide"><thead><tr><th scope="col" style="width:24%">Hash</th><th scope="col" style="width:30%">Type</th><th scope="col" style="width:12%">Status</th><th scope="col" style="width:16%" class="r">Height</th><th scope="col" style="width:18%" class="r">Time</th></tr></thead><tbody id="tlist"><tr><td colspan="5" class="muted">Scanning recent blocks…</td></tr></tbody></table></div>`)}
    <p class="sub small" id="tnote"></p>`;
  let top;
  try { top = +(await latestBlock(c)).header.height; } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); return; }
  const found = [];
  for (let h = top; h > top - 300 && found.length < 15; h -= 10) {
    if (!ctx.current()) return;
    const bs = await Promise.all(Array.from({ length: 10 }, (_, i) => block(c, h - i).catch(() => null)));
    for (const b of bs) if (b) for (const t of b.data.txs || []) if (found.length < 15) found.push({ h: +b.header.height, time: b.header.time, hash: await txHash(t) });
    $('#tnote').textContent = `Scanned blocks ${fmt(h - 9)} to ${fmt(top)}.`;
  }
  if (!found.length) { $('#tlist').innerHTML = '<tr><td colspan="5" class="muted">No transactions in the last 300 blocks.</td></tr>'; return; }
  const row = (f, r) => `<tr><td><a class="m" href="#/${c.id}/tx/${f.hash}">${f.hash.slice(0, 10)}…${f.hash.slice(-6)}</a></td>
    <td>${r ? esc([...new Set((r.tx?.body?.messages || []).map((m) => typeName(m['@type'])))].join(', ') || '—') : '<span class="muted">—</span>'}</td>
    <td>${r ? (r.code === 0 ? '<span class="ok">● Success</span>' : '<span class="bad">● Failed</span>') : '<span class="muted">not indexed</span>'}</td>
    <td class="r"><a class="m" href="#/${c.id}/block/${f.h}">${fmt(f.h)}</a></td><td class="r muted" data-t="${f.time}">${ago(f.time)}</td></tr>`;
  $('#tlist').innerHTML = found.map((f) => row(f, null)).join('');
  const res = await Promise.all(found.map((f) => getTx(c, f.hash).then((j) => j.tx_response && { ...j.tx_response, tx: j.tx || j.tx_response.tx }).catch(() => null)));
  if (!ctx.current()) return;
  $('#tlist').innerHTML = found.map((f, i) => row(f, res[i])).join('');
}
