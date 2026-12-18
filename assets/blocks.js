import { api } from './net.js';
import { validators, latestBlock } from './data.js';
import { $, esc, fmt, ago, b64hex, card, kv, errBox, avatar, fillAvatars } from './util.js';

const full = (c, h) => api(c, `/cosmos/base/tendermint/v1beta1/blocks/${h}`);
export async function txHash(b64) {
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}
const when = (t) => {
  const d = new Date(t);
  const f = (tz) => d.toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return `${f('Asia/Karachi')} PKT<br><span class="muted">${f('UTC')} UTC</span>`;
};
const proposer = (c, byHex, b) => {
  const v = byHex.get(b64hex(b.header.proposer_address));
  return v ? `<a class="who" href="#/${c.id}/validator/${v.op}">${avatar(v.moniker, v.identity)}${esc(v.moniker)}</a>` : `<span class="m muted">${b64hex(b.header.proposer_address).slice(0, 12)}…</span>`;
};

export async function viewBlocks(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Blocks</h1><p class="sub">Every block of ${esc(c.chainId)}, newest first. New blocks appear on their own.</p></div>
    <form class="gotoh" id="goto"><label for="gh" class="sr">Go to block height</label><input id="gh" inputmode="numeric" placeholder="Go to height"><button class="btn" type="submit">Go</button></form></div>
    ${card(`<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:16%">Height</th><th scope="col" style="width:26%">Hash</th><th scope="col" style="width:32%">Proposer</th><th scope="col" style="width:10%" class="r">Txs</th><th scope="col" style="width:16%" class="r">Time</th></tr></thead><tbody id="blist"><tr><td colspan="5" class="muted">Loading…</td></tr></tbody></table></div>
    <div class="pad center"><button type="button" class="btn" id="more">Load older blocks</button></div>`)}`;
  $('#goto').onsubmit = (e) => { e.preventDefault(); const h = $('#gh').value.trim(); if (/^\d+$/.test(h)) location.hash = `#/${c.id}/block/${h}`; };
  let byHex = new Map();
  validators(c).then((v) => (byHex = v.byHex)).catch(() => {});
  const rows = new Map(); // height -> html
  let low = 0, top = 0;
  const row = (j) => { const b = j.block, h = +b.header.height;
    return `<tr><td><a class="m" href="#/${c.id}/block/${h}">${fmt(h)}</a></td><td class="m muted">${j.block_id?.hash ? b64hex(j.block_id.hash).slice(0, 8) + '…' + b64hex(j.block_id.hash).slice(-6) : '—'}</td><td>${proposer(c, byHex, b)}</td><td class="r">${(b.data.txs || []).length}</td><td class="r muted" data-t="${b.header.time}">${ago(b.header.time)}</td></tr>`; };
  const draw = () => { $('#blist').innerHTML = [...rows.keys()].sort((a, b) => b - a).map((h) => rows.get(h)).join(''); fillAvatars($('#blist')); };
  async function load(from, n) {
    const hs = Array.from({ length: n }, (_, i) => from - i).filter((h) => h > 0);
    const js = await Promise.all(hs.map((h) => full(c, h).catch(() => null)));
    js.filter(Boolean).forEach((j) => rows.set(+j.block.header.height, row(j)));
  }
  try {
    await validators(c).then((v) => (byHex = v.byHex)).catch(() => {});
    top = +(await latestBlock(c)).header.height;
    await load(top, 20); low = top - 19; draw();
  } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); return; }
  $('#more').onclick = async (e) => { e.target.disabled = true; await load(low - 1, 20); low -= 20; draw(); e.target.disabled = false; };
  ctx.every(6000, async () => {
    const h = +(await latestBlock(c)).header.height;
    if (h <= top) return;
    await load(h, Math.min(5, h - top)); top = h; draw();
  });
}

export async function viewBlock(ctx, height) {
  const c = ctx.chain;
  const h = parseInt(height, 10);
  ctx.main.innerHTML = card('<div class="pad muted">Loading block…</div>');
  let j, next = null, vals;
  try {
    [j, vals] = await Promise.all([full(c, h), validators(c).catch(() => ({ byHex: new Map(), active: [] }))]);
  } catch (e) {
    const top = await latestBlock(c).then((b) => +b.header.height).catch(() => 0);
    ctx.main.innerHTML = card(`<div class="pad soon"><b>Block ${fmt(h)} not found</b><span class="muted">${top && h > top ? `The chain is at ${fmt(top)}. This block is not made yet.` : 'The endpoint may have pruned it (old blocks are not kept by every node).'}</span><a class="btn" href="#/${c.id}/blocks">All blocks</a></div>`);
    return;
  }
  if (!ctx.current()) return;
  document.title = `Block ${fmt(h)} · ${c.name} · Vicky_Pulsican Explorer`;
  const b = j.block, txs = b.data.txs || [];
  next = await full(c, h + 1).catch(() => null);
  const hashes = await Promise.all(txs.map(txHash));
  const sigs = next?.block?.last_commit?.signatures || [];
  const signedHex = new Set(sigs.filter((s) => s.validator_address && s.block_id_flag !== 'BLOCK_ID_FLAG_ABSENT').map((s) => b64hex(s.validator_address)));
  const act = vals.active || [];
  ctx.main.innerHTML = `
    <div class="head"><div><h1>Block <span class="m h1m">#${fmt(h)}</span></h1><p class="sub">${esc(c.name)} · ${esc(c.chainId)}</p></div>
      <div class="row"><a class="btn" href="#/${c.id}/block/${h - 1}">← ${fmt(h - 1)}</a>${next ? `<a class="btn" href="#/${c.id}/block/${h + 1}">${fmt(h + 1)} →</a>` : '<span class="btn ghostbtn">Latest block</span>'}</div></div>
    <div class="grid2">
      ${card(`<div class="pad">
        ${kv('Height', fmt(h))}
        ${kv('Hash', `<span class="m wrap">${j.block_id?.hash ? b64hex(j.block_id.hash) : '—'}</span>`)}
        ${kv('Time', when(b.header.time))}
        ${kv('Proposer', proposer(c, vals.byHex, b))}
        ${kv('Transactions', fmt(txs.length))}
        ${b.header.app_hash ? kv('App hash', `<span class="m wrap">${b64hex(b.header.app_hash)}</span>`) : ''}
      </div>`)}
      ${card(`<div class="pad col"><div class="row sb"><h2>Signatures</h2><span class="muted small">${next ? `${signedHex.size} of ${act.length} active validators` : 'waiting for the next block'}</span></div>
        ${next ? `<div class="sigs">${act.map((v) => `<a href="#/${c.id}/validator/${v.op}" class="sig ${signedHex.has(v.hex) ? 'ok' : 'miss'}" title="${esc(v.moniker)}: ${signedHex.has(v.hex) ? 'signed' : 'missed'}"></a>`).join('')}</div>
        <p class="small muted">Each square is one active validator; hover to see who. Red = did not sign this block.</p>` : ''}</div>`)}
    </div>
    ${card(`<div class="sect"><h2>Transactions (${txs.length})</h2></div>${txs.length ? `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:8%">#</th><th scope="col" style="width:92%">Hash</th></tr></thead><tbody>
      ${hashes.map((x, i) => `<tr><td class="muted">${i + 1}</td><td><a class="m wrap" href="#/${c.id}/tx/${x}">${x}</a></td></tr>`).join('')}</tbody></table></div>` : '<div class="pad muted">No transactions in this block.</div>'}`)}`;
  fillAvatars(ctx.main);
}
