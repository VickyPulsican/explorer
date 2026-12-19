import { api, rpc } from './net.js';
import { validators, latestBlock, block } from './data.js';
import { txHash } from './blocks.js';
import { $, esc, fmt, ago, card, kv, errBox } from './util.js';
import { searchTxs, txBadge, kindSummary, feeText, gasText } from './txkinds.js';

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

// --- read message types straight from raw tx bytes (TxRaw → TxBody → Any.type_url), no extra requests ---
function fields(u8) {
  const out = []; let i = 0;
  const varint = () => { let r = 0, s = 0, b; do { b = u8[i++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80 && i < u8.length); return r; };
  while (i < u8.length) {
    const key = varint(), no = Math.floor(key / 8), wt = key & 7;
    if (wt === 2) { const len = varint(); out.push([no, u8.subarray(i, i + len)]); i += len; }
    else if (wt === 0) varint(); else if (wt === 1) i += 8; else if (wt === 5) i += 4; else break;
  }
  return out;
}
export function msgTypes(b64) {
  try {
    const raw = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const body = fields(raw).find(([n]) => n === 1)?.[1]; if (!body) return [];
    return fields(body).filter(([n]) => n === 1).map(([, any]) => new TextDecoder().decode(fields(any).find(([n]) => n === 1)?.[1] || new Uint8Array()));
  } catch { return []; }
}

// recent transactions: one tx_search on the RPC (fast); REST search or a block scan if the RPC has no index
async function viaRpc(c, top) {
  return (await searchTxs(c, `tx.height>${Math.max(0, top - 50000)}`, 50)).list;
}
async function viaRest(c) {
  for (const k of ['query', 'events']) {
    try {
      const j = await api(c, `/cosmos/tx/v1beta1/txs?${k}=${encodeURIComponent('tx.height>0')}&pagination.limit=20&order_by=ORDER_BY_DESC`);
      if (j.tx_responses?.length) return j.tx_responses.map((r) => ({ h: +r.height, hash: r.txhash, time: r.timestamp, types: (r.tx?.body?.messages || []).map((m) => m['@type']), code: r.code }));
    } catch {}
  }
  return null;
}
async function viaScan(c, top, ctx) {
  const found = [];
  for (let h = top; h > top - 200 && found.length < 15; h -= 20) {
    if (!ctx.current()) return found;
    const bs = await Promise.all(Array.from({ length: 20 }, (_, i) => block(c, h - i).catch(() => null)));
    for (const b of bs) if (b) for (const t of b.data.txs || []) if (found.length < 15) found.push({ h: +b.header.height, time: b.header.time, hash: await txHash(t), types: msgTypes(t), code: null });
  }
  return found;
}

export async function viewTxs(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Transactions</h1><p class="sub">The latest transactions on ${esc(c.name)}, newest first, coloured by type.</p></div></div>
    <div id="tsum"></div>
    ${card(`<div class="tw"><table class="t wide"><thead><tr><th scope="col" style="width:18%">Type</th><th scope="col" style="width:20%">Hash</th><th scope="col" style="width:11%">Status</th><th scope="col" style="width:14%" class="r">Fee</th><th scope="col" style="width:9%" class="r">Gas</th><th scope="col" style="width:13%" class="r">Height</th><th scope="col" style="width:15%" class="r">Time</th></tr></thead><tbody id="tlist">${'<tr><td colspan="7"><span class="sk" style="width:100%;height:18px"></span></td></tr>'.repeat(6)}</tbody></table></div>`)}
    <p class="sub small" id="tnote"></p>`;
  let top;
  try { top = +(await latestBlock(c)).header.height; } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); return; }
  let list = null, how = '';
  try { list = await viaRpc(c, top); how = 'from the chain\'s transaction index'; } catch {}
  if (!list?.length) { list = await viaRest(c); how = 'from the REST transaction search'; }
  if (!list?.length) { $('#tnote').textContent = 'Scanning the latest blocks…'; list = await viaScan(c, top, ctx); how = 'from the latest 200 blocks'; }
  if (!ctx.current()) return;
  if (!list.length) { $('#tlist').innerHTML = '<tr><td colspan="7" class="muted">No transactions found recently.</td></tr>'; return; }
  $('#tsum').innerHTML = kindSummary(list);
  $('#tlist').innerHTML = txRows(c, list);
  $('#tnote').textContent = `Loaded ${how}.`;
}

export const txRows = (c, list) => list.map((f) => `<tr><td>${txBadge(f.types)}</td>
    <td><a class="m" href="#/${c.id}/tx/${f.hash}">${f.hash.slice(0, 8)}…${f.hash.slice(-6)}</a></td>
    <td>${f.code === null || f.code === undefined ? '<span class="muted">—</span>' : f.code === 0 ? '<span class="st ok">Success</span>' : '<span class="st bad">Failed</span>'}</td>
    <td class="r">${f.fee ? feeText(c, f.fee) : '<span class="muted">—</span>'}</td>
    <td class="r muted">${f.gasUsed ? gasText(f.gasUsed) : '—'}</td>
    <td class="r"><a class="m" href="#/${c.id}/block/${f.h}">${fmt(f.h)}</a></td><td class="r muted"${f.time ? ` data-t="${f.time}"` : ''}>${f.time ? ago(f.time) : '—'}</td></tr>`).join('');
