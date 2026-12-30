// EVM chains (first: Redbelly). Data comes from our own indexer API (indexer/evm_indexer.py),
// which reads a private node; the browser never talks to the node itself.
import { watchBtn, qrBtn } from './tools.js';
import { idx } from './net.js';
import { $, esc, fmt, ago, card, kv, stat, bar, errBox, icon } from './util.js';
import { linksRow, marketCard } from './overview-extra.js';

const IC = { h: 'M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7 12 12l8.7-5M12 22V12', t: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  x: 'M7 7h13l-3-3M17 17H4l3 3', d: 'M4 19V5M4 19h16M8 15l3-4 3 2 5-6' };
const ts = (s) => new Date(s * 1000);
const when = (s) => {
  const d = ts(s), f = (tz) => d.toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return `${f('Asia/Karachi')} PKT<br><span class="muted">${f('UTC')} UTC</span>`;
};
// big integer string → decimal text with up to `max` decimals, no trailing zeros
export function units(raw, dec = 18, max = 4) {
  let v; try { v = BigInt(String(raw ?? '0')); } catch { return '—'; }
  const neg = v < 0n; if (neg) v = -v;
  const base = 10n ** BigInt(dec ?? 0), whole = v / base, frac = v % base;
  let f = dec ? frac.toString().padStart(dec, '0').slice(0, max).replace(/0+$/, '') : '';
  if (!f && !whole && frac) f = '0'.repeat(max - 1) + '1', f = '<' + f; // tiny amounts
  const w = whole.toLocaleString('en-US');
  return (neg ? '-' : '') + (f.startsWith('<') ? '<0.' + f.slice(1) : w + (f ? '.' + f : ''));
}
const sh = (a, n = 6) => a ? `${a.slice(0, n + 2)}…${a.slice(-4)}` : '—';
const addr = (c, a, me, n = 6) => !a ? '<span class="muted">—</span>' : a === me ? `<span class="m">${sh(a, n)}</span>` : `<a class="m" href="#/${c.id}/address/${a}" title="${a}">${sh(a, n)}</a>`;
const txl = (c, h, n = 10) => `<a class="m" href="#/${c.id}/tx/${h}" title="${h}">${h.slice(0, n)}…${h.slice(-4)}</a>`;
const blk = (c, n) => `<a class="m" href="#/${c.id}/block/${n}">${fmt(n)}</a>`;
const ok = (s) => s === 0 ? '<span class="chip warn">failed</span>' : s === 1 ? '<span class="ok small">●</span>' : '';
const METHODS = { '0xa9059cbb': 'transfer', '0x23b872dd': 'transferFrom', '0x095ea7b3': 'approve', '0x40c10f19': 'mint', '0x42842e0e': 'safeTransferFrom',
  '0xd0e30db0': 'deposit', '0x2e1a7d4d': 'withdraw', '0x3593564c': 'execute', '0x7ff36ab5': 'swapExactETHForTokens', '0x38ed1739': 'swapExactTokensForTokens' };
const method = (t) => t.created ? '<span class="chip">deploy</span>' : t.method ? `<span class="chip">${esc(METHODS[t.method] || t.method)}</span>` : '<span class="chip">transfer</span>';
const status = (c) => idx(c, '/v1/status');

function historyNote(c, s) {
  if (!s || s.history_from <= 1) return '';
  return card(`<div class="pad small"><b>History is still being filled.</b> <span class="muted">Blocks from ${fmt(s.history_from)} to now are indexed (${s.history_pct}% of the chain). Older activity shows up here as indexing continues; nothing needs a refresh.</span></div>`);
}

const txRow = (c, t, me) => `<tr><td>${ok(t.status)} ${txl(c, t.hash)}</td><td>${method(t)}</td><td>${blk(c, t.n)}</td>
  <td>${addr(c, t.frm, me)}</td><td>${t.too ? addr(c, t.too, me) : t.created ? `<span class="muted small">new </span>${addr(c, t.created, me)}` : '—'}</td>
  <td class="r m">${units(t.value)} <span class="muted small">${esc(c.symbol)}</span></td><td class="r muted" title="${ts(t.ts).toISOString()}">${ago(ts(t.ts))}</td></tr>`;
const txHead = `<thead><tr><th scope="col" style="width:17%">Hash</th><th scope="col" style="width:11%">Method</th><th scope="col" style="width:10%">Block</th><th scope="col" style="width:16%">From</th><th scope="col" style="width:16%">To</th><th scope="col" style="width:18%" class="r">Value</th><th scope="col" style="width:12%" class="r">Age</th></tr></thead>`;
const xferRow = (c, x, me) => `<tr><td>${txl(c, x.hash)}</td><td>${addr(c, x.frm, me)}</td><td>${addr(c, x.too, me)}</td>
  <td class="r m">${x.kind === 'erc721' ? '#' + esc(x.value) : units(x.value, x.decimals ?? 18)}</td><td><a href="#/${c.id}/token/${x.token}">${esc(x.symbol || sh(x.token))}</a></td><td class="r muted">${ago(ts(x.ts))}</td></tr>`;
const xferHead = `<thead><tr><th scope="col" style="width:20%">Tx</th><th scope="col" style="width:18%">From</th><th scope="col" style="width:18%">To</th><th scope="col" style="width:20%" class="r">Amount</th><th scope="col" style="width:12%">Token</th><th scope="col" style="width:12%" class="r">Age</th></tr></thead>`;

/* ---------- overview ---------- */
// how much old history was filled lately: "+12,400 blocks in 24 h · ~9 days left"
export const histGain = (s) => {
  const g = s.history_progress;
  if (!g || g.gain == null || !g.gain_hours) return '<br><span class="muted small">progress shows after the first hour</span>';
  const span = g.gain_hours >= 23.5 ? '24 h' : `${Math.round(g.gain_hours)} h`;
  return `<br><span class="small ${g.gain ? 'ok' : 'bad'}">${g.gain ? '▲ +' + fmt(g.gain) + ' blocks' : '■ no progress'} in last ${span}</span>${g.eta_days ? `<span class="muted small"> · ~${g.eta_days < 1 ? Math.round(g.eta_days * 24) + ' h' : Math.round(g.eta_days) + ' days'} to finish</span>` : ''}`;
};

export async function evmOverview(ctx, badge) {
  const c = ctx.chain;
  ctx.main.innerHTML = `
    <section class="hero">
      <div class="hero-l">${badge}<div class="hero-t"><div class="socs">${linksRow(c)}</div><span class="eyebrow">${c.network === 'mainnet' ? 'Mainnet' : 'Testnet'} · EVM</span><h1>${esc(c.name)}</h1>
        <p class="sub">${esc(c.about || '')}</p></div></div>
      <div class="hero-r"><span class="livebadge"><span class="dot live"></span>Live</span><span class="hero-h" id="hh"><span class="sk"></span></span><span class="small muted">latest block</span></div>
    </section>
    ${c.coingecko ? '<div id="market"><div class="card pad muted">Loading market price…</div></div>' : ''}
    <div class="grid4" id="stats">${['Block height', 'Last block', 'Transactions', 'Indexed history'].map((l) => stat(l, '<span class="sk"></span>', '&nbsp;')).join('')}</div>
    <div id="hist"></div>
    <div id="rbnet"></div>
    <div class="grid2 rbgrid" id="rbrow"></div>
    <div class="grid2">
      ${card(`<div class="sect row sb"><h2>Latest blocks</h2><a class="small" href="#/${c.id}/blocks">All blocks →</a></div><div class="tw"><table class="t"><thead><tr><th scope="col" style="width:30%">Height</th><th scope="col" style="width:20%" class="r">Txs</th><th scope="col" style="width:25%" class="r">Gas used</th><th scope="col" style="width:25%" class="r">Age</th></tr></thead><tbody id="eb"><tr><td colspan="4" class="muted">Loading…</td></tr></tbody></table></div>`)}
      ${card(`<div class="sect row sb"><h2>Latest transactions</h2><a class="small" href="#/${c.id}/txs">All transactions →</a></div><div class="tw"><table class="t"><thead><tr><th scope="col" style="width:30%">Hash</th><th scope="col" style="width:40%">From → To</th><th scope="col" style="width:30%" class="r">Value</th></tr></thead><tbody id="et"><tr><td colspan="3" class="muted">Loading…</td></tr></tbody></table></div>`)}
    </div>
    <div id="daily"></div>
    ${c.nodes ? '<div id="feedist"></div>' : ''}`;
  if (c.coingecko) marketCard(c, $('#market'));
  rbPanel(ctx);
  rhythm(ctx);
  activity(ctx);
  if (c.nodes) feeDist(ctx);
  async function tick(first) {
    try {
      const [s, b, t] = await Promise.all([status(c), idx(c, '/v1/blocks?limit=8'), idx(c, '/v1/txs?limit=8')]);
      if (!ctx.current()) return;
      $('#hh').textContent = '#' + fmt(s.tip);
      $('#stats').innerHTML = [
        stat('Block height', fmt(s.tip), 'final as soon as it is committed', '', IC.h),
        stat('Last block', b.blocks[0] ? ago(ts(b.blocks[0].ts)) : '—', 'a block is made only when there are transactions', '', IC.t),
        stat('Transactions', fmt(s.txs_indexed), s.txs_yesterday != null ? `${fmt(s.txs_yesterday)} yesterday · indexed` : 'indexed so far', '', IC.x),
        stat('Indexed history', s.history_pct + '%', s.history_from > 1 ? `from block ${fmt(s.history_from)}${histGain(s)}` : 'complete, from block 1', bar(s.history_pct), IC.d),
      ].join('');
      if (first) $('#hist').innerHTML = historyNote(c, s);
      $('#eb').innerHTML = b.blocks.map((x) => `<tr><td>${blk(c, x.n)}</td><td class="r">${x.txc}</td><td class="r muted">${fmt(x.gas_used)}</td><td class="r muted">${ago(ts(x.ts))}</td></tr>`).join('');
      $('#et').innerHTML = t.txs.length ? t.txs.map((x) => `<tr><td>${ok(x.status)} ${txl(c, x.hash, 8)}</td><td class="small ftw">${addr(c, x.frm, null, 4)} → ${x.too ? addr(c, x.too, null, 4) : '<span class="muted">new contract</span>'}</td><td class="r m">${units(x.value)} <span class="muted small">${esc(c.symbol)}</span></td></tr>`).join('') : '<tr><td colspan="3" class="muted">No transactions yet.</td></tr>';
    } catch (e) { if (first) ctx.main.insertAdjacentHTML('beforeend', errBox(e)); }
  }
  await tick(true);
  ctx.every(8000, () => tick(false));
}

/* ---------- blocks ---------- */
export async function evmBlocks(ctx) {
  const c = ctx.chain;
  let onlyTx = false, low = null;
  ctx.main.innerHTML = `<div class="head"><div><h1>Blocks</h1><p class="sub">Every ${esc(c.name)} block, newest first.</p></div>
    <div class="row"><div class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-f="0">All</button><button type="button" role="tab" aria-selected="false" data-f="1">With transactions</button></div>
    <form class="gotoh" id="goto"><label for="gh" class="sr">Go to block</label><input id="gh" inputmode="numeric" placeholder="Go to height"><button class="btn" type="submit">Go</button></form></div></div>
    ${card(`<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:16%">Height</th><th scope="col" style="width:30%">Hash</th><th scope="col" style="width:10%" class="r">Txs</th><th scope="col" style="width:16%" class="r">Gas used</th><th scope="col" style="width:12%" class="r">Base fee</th><th scope="col" style="width:16%" class="r">Age</th></tr></thead><tbody id="bl"></tbody></table></div>
    <div class="pad center"><button type="button" class="btn" id="more">Load older blocks</button></div>`)}`;
  $('#goto').onsubmit = (e) => { e.preventDefault(); const h = $('#gh').value.trim(); if (/^\d+$/.test(h)) location.hash = `#/${c.id}/block/${h}`; };
  const row = (x) => `<tr><td>${blk(c, x.n)}</td><td class="m muted">${sh(x.hash, 10)}</td><td class="r">${x.txc}</td><td class="r muted">${fmt(x.gas_used)}</td><td class="r muted">${x.base_fee ? units(x.base_fee, 9, 2) + ' gwei' : '—'}</td><td class="r muted">${ago(ts(x.ts))}</td></tr>`;
  async function load(reset) {
    const j = await idx(c, `/v1/blocks?limit=25${onlyTx ? '&nonempty=1' : ''}${!reset && low ? '&before=' + low : ''}`);
    const html = j.blocks.map(row).join('');
    if (reset) $('#bl').innerHTML = html || '<tr><td colspan="6" class="muted">No blocks.</td></tr>'; else $('#bl').insertAdjacentHTML('beforeend', html);
    if (j.blocks.length) low = j.blocks[j.blocks.length - 1].n;
    $('#more').hidden = j.blocks.length < 25;
  }
  ctx.main.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => {
    onlyTx = b.dataset.f === '1'; low = null;
    ctx.main.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-selected', x === b));
    load(true).catch(() => {});
  });
  $('#more').onclick = async (e) => { e.target.disabled = true; await load(false).catch(() => {}); e.target.disabled = false; };
  try { await load(true); } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); }
}

export async function evmBlock(ctx, n) {
  const c = ctx.chain;
  ctx.main.innerHTML = card('<div class="pad muted">Loading block…</div>');
  let j;
  try { j = await idx(c, `/v1/block/${encodeURIComponent(n)}`); }
  catch (e) {
    const s = await status(c).catch(() => null);
    ctx.main.innerHTML = card(`<div class="pad soon"><b>Block ${esc(n)} is not in the index</b><span class="muted">${s && +n > s.tip ? `The chain is at ${fmt(s.tip)}; this block is not made yet.` : s && +n < s.history_from ? `History is indexed from block ${fmt(s.history_from)} so far; older blocks are being added.` : 'Check the number and try again.'}</span><a class="btn" href="#/${c.id}/blocks">All blocks</a></div>`);
    return;
  }
  if (!ctx.current()) return;
  const b = j.block;
  document.title = `Block ${fmt(b.n)} · ${c.name} · Vicky_Pulsican Explorer`;
  ctx.main.innerHTML = `<div class="head"><div><h1>Block <span class="m h1m">#${fmt(b.n)}</span></h1><p class="sub">${esc(c.name)} · chain ID ${esc(c.chainId)}</p></div>
    <div class="row"><a class="btn" href="#/${c.id}/block/${b.n - 1}">← ${fmt(b.n - 1)}</a><a class="btn" href="#/${c.id}/block/${b.n + 1}">${fmt(b.n + 1)} →</a></div></div>
    ${card(`<div class="pad">${kv('Height', fmt(b.n))}${kv('Hash', `<span class="m wrap">${esc(b.hash)}</span>`)}${kv('Time', when(b.ts))}
      ${kv('Transactions', fmt(b.txc))}${kv('Gas used', `${fmt(b.gas_used)} <span class="muted">of ${fmt(b.gas_limit)} (${b.gas_limit ? ((b.gas_used / b.gas_limit) * 100).toFixed(2) : 0}%)</span>`)}
      ${b.base_fee ? kv('Base fee', units(b.base_fee, 9, 4) + ' gwei') : ''}${b.miner ? kv('Fee recipient', addr(c, b.miner)) : ''}</div>`)}
    ${card(`<div class="sect"><h2>Transactions (${j.txs.length})</h2></div>${j.txs.length ? `<div class="tw"><table class="t">${txHead}<tbody>${j.txs.map((t) => txRow(c, t)).join('')}</tbody></table></div>` : '<div class="pad muted">No transactions in this block.</div>'}`)}`;
}

/* ---------- transactions ---------- */
export async function evmTxs(ctx) {
  const c = ctx.chain;
  let low = null;
  ctx.main.innerHTML = `<div class="head"><div><h1>Transactions</h1><p class="sub">Latest ${esc(c.name)} transactions, newest first.</p></div></div>
    ${card(`<div class="tw"><table class="t">${txHead}<tbody id="tl"></tbody></table></div><div class="pad center"><button type="button" class="btn" id="more">Load older</button></div>`)}`;
  async function load() {
    const j = await idx(c, `/v1/txs?limit=25${low ? '&before=' + low : ''}`);
    $('#tl').insertAdjacentHTML('beforeend', j.txs.map((t) => txRow(c, t)).join(''));
    if (j.txs.length) { const l = j.txs[j.txs.length - 1]; low = `${l.n}:${l.i}`; }
    $('#more').hidden = j.txs.length < 25;
  }
  $('#more').onclick = async (e) => { e.target.disabled = true; await load().catch(() => {}); e.target.disabled = false; };
  try { await load(); } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); }
}

export async function evmTx(ctx, hash) {
  const c = ctx.chain, h = hash.toLowerCase().startsWith('0x') ? hash.toLowerCase() : '0x' + hash.toLowerCase();
  ctx.main.innerHTML = card('<div class="pad muted">Loading transaction…</div>');
  let j;
  try { j = await idx(c, `/v1/tx/${h}`); }
  catch { ctx.main.innerHTML = card(`<div class="pad soon"><b>Transaction not found</b><span class="muted m wrap">${esc(h)}</span><a class="btn" href="#/${c.id}/txs">All transactions</a></div>`); return; }
  if (!ctx.current()) return;
  const t = j.tx || {};
  document.title = `Tx ${h.slice(0, 10)}… · ${c.name} · Vicky_Pulsican Explorer`;
  const st = j.pending ? '<span class="chip warn">pending</span>' : t.status === 1 ? '<span class="chip">✓ Success</span>' : t.status === 0 ? '<span class="chip warn">✕ Failed</span>' : '—';
  const input = j.input && j.input !== '0x' ? j.input : '';
  ctx.main.innerHTML = `<div class="head"><div><h1>Transaction</h1><p class="sub m wrap">${esc(h)}</p></div></div>
    ${card(`<div class="pad">${kv('Status', st)}${t.n != null ? kv('Block', blk(c, t.n)) : ''}${t.ts ? kv('Time', when(t.ts)) : ''}
      ${kv('From', `<a class="m wrap" href="#/${c.id}/address/${t.frm}">${esc(t.frm || '')}</a>`)}
      ${kv(t.created ? 'Contract created' : 'To', t.created ? `<a class="m wrap" href="#/${c.id}/address/${t.created}">${esc(t.created)}</a>` : t.too ? `<a class="m wrap" href="#/${c.id}/address/${t.too}">${esc(t.too)}</a>` : '—')}
      ${kv('Value', `${units(t.value, 18, 8)} ${esc(c.symbol)}`)}${kv('Fee', `${units(t.fee, 18, 8)} ${esc(c.symbol)}`)}
      ${kv('Gas used', fmt(t.gas_used || 0) + (j.gas ? ` <span class="muted">of ${fmt(parseInt(j.gas, 16))} limit</span>` : ''))}
      ${j.gas_price ? kv('Gas price', units(BigInt(j.gas_price).toString(), 9, 4) + ' gwei') : ''}${j.nonce ? kv('Nonce', fmt(parseInt(j.nonce, 16))) : ''}
      ${kv('Method', method(t))}</div>`)}
    ${j.transfers.length ? card(`<div class="sect"><h2>Token transfers (${j.transfers.length})</h2></div><div class="tw"><table class="t">${xferHead}<tbody>${j.transfers.map((x) => xferRow(c, x)).join('')}</tbody></table></div>`) : ''}
    ${j.logs.length ? card(`<details class="pad"><summary><b>Event logs (${j.logs.length})</b></summary>${j.logs.map((l, i) => `<div class="kvs small"><div class="kv"><span>#${i} address</span><b><a class="m" href="#/${c.id}/address/${l.address.toLowerCase()}">${esc(l.address)}</a></b></div>${l.topics.map((tp, k) => `<div class="kv"><span>topic ${k}</span><b class="m wrap">${esc(tp)}</b></div>`).join('')}<div class="kv"><span>data</span><b class="m wrap">${esc(l.data)}</b></div></div>`).join('')}</details>`) : ''}
    ${input ? card(`<details class="pad"><summary><b>Input data</b> <span class="muted small">${(input.length - 2) / 2} bytes</span></summary><pre class="code wrap">${esc(input)}</pre></details>`) : ''}`;
}

/* ---------- address ---------- */
export async function evmAddress(ctx, a) {
  const c = ctx.chain;
  a = a.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(a)) { ctx.main.innerHTML = card('<div class="pad err">That is not an address.</div>'); return; }
  ctx.main.innerHTML = card('<div class="pad muted">Loading address…</div>');
  let j, s;
  try { [j, s] = await Promise.all([idx(c, `/v1/address/${a}?limit=25`), status(c).catch(() => null)]); }
  catch (e) { ctx.main.innerHTML = errBox(e); return; }
  if (!ctx.current()) return;
  document.title = `${sh(a)} · ${c.name} · Vicky_Pulsican Explorer`;
  const tok = j.token;
  ctx.main.innerHTML = `<div class="head"><div><h1>${j.contract ? (tok ? esc(tok.name || 'Token') : 'Contract') : 'Address'}</h1><p class="sub m wrap">${esc(a)} <button type="button" class="btn sm" id="cp">Copy</button> ${qrBtn(a)} ${watchBtn(c.id, 'address/' + a, j.contract && tok ? (tok.name || sh(a)) : sh(a), j.contract ? 'Contract' : 'Address')} <span id="perm"></span></p></div></div>
    <div class="grid4">
      ${stat('Balance', j.balance == null ? '—' : units(j.balance, 18, 4), j.balance == null ? 'node busy, try again' : esc(c.symbol))}
      ${stat('Transactions', fmt(j.tx_count), j.first_block ? `first seen in block ${fmt(j.first_block)}` : 'none indexed')}
      ${stat('Type', j.contract ? (tok ? (tok.kind === 'erc721' ? 'NFT contract' : 'Token contract') : 'Contract') : 'Wallet', j.contract ? 'has code' : j.balance == null ? '&nbsp;' : `nonce ${fmt(j.nonce)}`)}
      ${tok ? stat('Token', esc(tok.symbol || '—'), `${fmt(tok.xfers)} transfers`) : stat('Tokens', '<span id="tokn"><span class="sk sm"></span></span>', 'held')}
    </div>
    ${historyNote(c, s)}
    ${tok ? card(`<div class="pad row sb"><span>This is the <b>${esc(tok.name || tok.symbol || 'token')}</b> contract.</span><a class="btn" href="#/${c.id}/token/${a}">Token page →</a></div>`) : ''}
    <div class="row"><div class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-tab="txs">Transactions</button><button type="button" role="tab" aria-selected="false" data-tab="xf">Token transfers</button><button type="button" role="tab" aria-selected="false" data-tab="tk">Tokens</button></div></div>
    <div id="tab"></div>`;
  $('#cp').onclick = (e) => { navigator.clipboard?.writeText(a); e.target.textContent = 'Copied'; };
  if (!j.contract) idx(c, '/v1/allowed/' + a).then((r) => { if (ctx.current() && $('#perm')) $('#perm').innerHTML = allowedBadge(r); }).catch(() => {});
  let tokens = null;
  const loadTokens = () => tokens || (tokens = idx(c, `/v1/address/${a}/tokens`).then((x) => x.tokens).catch(() => []));
  if (!tok) loadTokens().then((t) => { const el = $('#tokn'); if (el) el.textContent = fmt(t.length); });
  const tabs = {
    async txs() {
      let cur = j.txs.length ? `${j.txs[j.txs.length - 1].n}:${j.txs[j.txs.length - 1].i}` : null;
      $('#tab').innerHTML = card(j.txs.length ? `<div class="tw"><table class="t">${txHead}<tbody id="atx">${j.txs.map((t) => txRow(c, t, a)).join('')}</tbody></table></div><div class="pad center"><button type="button" class="btn" id="more" ${j.txs.length < 25 ? 'hidden' : ''}>Load older</button></div>` : '<div class="pad muted">No transactions indexed for this address.</div>');
      const m = $('#more'); if (m) m.onclick = async () => {
        m.disabled = true;
        const x = await idx(c, `/v1/address/${a}?limit=25&before=${cur}`).catch(() => null);
        if (x?.txs.length) { $('#atx').insertAdjacentHTML('beforeend', x.txs.map((t) => txRow(c, t, a)).join('')); const l = x.txs[x.txs.length - 1]; cur = `${l.n}:${l.i}`; }
        m.hidden = !x || x.txs.length < 25; m.disabled = false;
      };
    },
    async xf() {
      $('#tab').innerHTML = card('<div class="pad muted">Loading…</div>');
      const x = await idx(c, `/v1/address/${a}/transfers?limit=50`).catch(() => ({ transfers: [] }));
      $('#tab').innerHTML = card(x.transfers.length ? `<div class="tw"><table class="t">${xferHead}<tbody>${x.transfers.map((r) => xferRow(c, r, a)).join('')}</tbody></table></div>` : '<div class="pad muted">No token transfers indexed for this address.</div>');
    },
    async tk() {
      $('#tab').innerHTML = card('<div class="pad muted">Loading…</div>');
      const t = await loadTokens();
      $('#tab').innerHTML = card(t.length ? `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:40%">Token</th><th scope="col" style="width:30%">Contract</th><th scope="col" style="width:30%" class="r">Balance</th></tr></thead><tbody>${t.map((k) => `<tr><td><a href="#/${c.id}/token/${k.a}"><b>${esc(k.symbol || '?')}</b></a> <span class="muted small">${esc(k.name || '')}</span></td><td>${addr(c, k.a)}</td><td class="r m">${units(k.balance, k.decimals ?? 18)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="pad muted">No ERC-20 balances found.</div>');
    },
  };
  ctx.main.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => {
    ctx.main.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', x === b));
    tabs[b.dataset.tab]();
  });
  tabs.txs();
}

/* ---------- tokens ---------- */
export async function evmTokens(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Tokens</h1><p class="sub">ERC-20 and NFT contracts seen on ${esc(c.name)}, by number of transfers.</p></div></div><div id="tl">${card('<div class="pad muted">Loading…</div>')}</div>`;
  try {
    const j = await idx(c, '/v1/tokens?limit=100');
    $('#tl').innerHTML = card(j.tokens.length ? `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:6%">#</th><th scope="col" style="width:34%">Token</th><th scope="col" style="width:12%">Type</th><th scope="col" style="width:22%">Contract</th><th scope="col" style="width:12%" class="r">Transfers</th><th scope="col" style="width:14%" class="r">First block</th></tr></thead><tbody>
      ${j.tokens.map((k, i) => `<tr><td class="muted">${i + 1}</td><td><a href="#/${c.id}/token/${k.a}"><b>${esc(k.symbol || '?')}</b></a> <span class="muted small">${esc(k.name || '')}</span></td><td><span class="chip">${k.kind === 'erc721' ? 'NFT' : 'ERC-20'}</span></td><td>${addr(c, k.a)}</td><td class="r">${fmt(k.xfers)}</td><td class="r">${blk(c, k.first_n)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="pad muted">No tokens indexed yet.</div>');
  } catch (e) { $('#tl').innerHTML = errBox(e); }
}

export async function evmToken(ctx, a) {
  const c = ctx.chain;
  a = a.toLowerCase();
  ctx.main.innerHTML = card('<div class="pad muted">Loading token…</div>');
  let j;
  try { j = await idx(c, `/v1/token/${a}?limit=50`); }
  catch { ctx.main.innerHTML = card(`<div class="pad soon"><b>Not a token we have seen</b><span class="muted">No transfers of this contract are indexed yet.</span><a class="btn" href="#/${c.id}/address/${a}">Open as address</a></div>`); return; }
  if (!ctx.current()) return;
  const k = j.token;
  document.title = `${k.symbol || 'Token'} · ${c.name} · Vicky_Pulsican Explorer`;
  ctx.main.innerHTML = `<div class="head"><div><h1>${esc(k.name || k.symbol || 'Token')} <span class="muted">${esc(k.symbol || '')}</span></h1><p class="sub m wrap"><a href="#/${c.id}/address/${a}">${esc(a)}</a></p></div></div>
    <div class="grid4">${stat('Type', k.kind === 'erc721' ? 'NFT (ERC-721)' : 'ERC-20', '&nbsp;')}${stat('Decimals', k.decimals ?? '—', '&nbsp;')}${stat('Transfers', fmt(k.xfers), 'indexed')}${stat('First seen', fmt(k.first_n), 'block')}</div>
    ${card(`<div class="sect"><h2>Latest transfers</h2></div><div class="tw"><table class="t">${xferHead}<tbody>${j.transfers.map((x) => xferRow(c, { ...x, symbol: k.symbol, decimals: k.decimals, kind: k.kind })).join('')}</tbody></table></div>`)}`;
}

export const evmBlockTime = (c) => status(c).then((s) => s.block_time);

/* ---------- Redbelly: network panel, wallet checker, activity charts ---------- */
const usd = (v) => v == null ? '—' : v >= 1 ? '$' + v.toFixed(2) : v >= 0.01 ? '$' + v.toFixed(4) : '$' + v.toPrecision(3);
export const allowedBadge = (r) => r == null ? '' : r.allowed
  ? '<span class="rbok"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Allowed to transact</span>'
  : '<span class="rbno"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>Not permitted yet</span>';

async function rbPanel(ctx) {
  const c = ctx.chain;
  let n; try { n = await idx(c, '/v1/network'); } catch { return; }
  if (!ctx.current() || !n || (!n.metrics && n.price_usd == null)) return;
  const m = n.metrics || {};
  const tiles = [
    ['Governors', m.governor_count != null ? fmt(m.governor_count) : '—', 'nodes running consensus · <a href="#/' + c.id + '/nodes">see all →</a>', 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z'],
    ['Superblock', m.super_block_index != null ? '#' + fmt(m.super_block_index) : '—', 'DBFT round, final on commit', 'M21 16V8l-9-5-9 5v8l9 5 9-5z'],
    ['RBNT price', usd(n.price_usd), n.price_ts ? 'on-chain feed · ' + ago(ts(n.price_ts)) : 'on-chain feed', 'M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6'],
    ['Transfer cost', usd(n.transfer_usd), 'a plain 21,000-gas send', 'M7 7h13l-3-3M17 17H4l3 3'],
  ];
  $('#rbnet').innerHTML = `<section class="rbx">
    <div class="rbchk"><span class="eyebrow">Wallet checker</span><h2>Can this wallet transact?</h2>
      <p class="sub small">Every ${esc(c.name)} wallet needs on-chain permission before it can send. Paste an address to check it live.</p>
      <form id="rbf" class="rbform" autocomplete="off"><input id="rbi" class="m" placeholder="0x…" spellcheck="false" aria-label="Wallet address"><button class="btn primary" type="submit">Check</button></form>
      <div id="rbr" class="rbres" aria-live="polite"></div></div>
    <div class="rbtiles">${tiles.map(([l, v, nt, ic]) => `<div class="rbt"><span class="ic">${icon(ic, 16)}</span><span class="lbl">${l}</span><b>${v}</b><small>${nt}</small></div>`).join('')}</div></section>`;
  $('#rbf').onsubmit = async (e) => {
    e.preventDefault();
    const a = $('#rbi').value.trim().toLowerCase(), out = $('#rbr');
    if (!/^0x[0-9a-f]{40}$/.test(a)) { out.innerHTML = '<span class="rbno">That is not a 0x address</span>'; return; }
    out.innerHTML = '<span class="muted small">Checking…</span>';
    try {
      const r = await idx(c, '/v1/allowed/' + a);
      out.innerHTML = `${allowedBadge(r)} <a class="small" href="#/${c.id}/address/${a}">Open address →</a>${r.allowed ? '' : `<p class="small muted">Get access at <a href="https://access.redbelly.network" target="_blank" rel="noopener">access.redbelly.network</a>, then check again.</p>`}`;
    } catch { out.innerHTML = '<span class="muted small">Could not check right now. Try again in a moment.</span>'; }
  };
}

async function activity(ctx) {
  const c = ctx.chain;
  let d;
  try { d = (await idx(c, '/v1/activity?days=30')).days; }
  catch { try { d = (await idx(c, '/v1/daily?limit=30')).days.map((x) => ({ ...x, active: null, contracts: null, failed: null })); } catch { return; } }
  if (!d || !d.length || !ctx.current()) return;
  const sum = (k) => d.reduce((t, x) => t + (x[k] || 0), 0);
  const okRate = sum('txs') ? ((sum('txs') - sum('failed')) / sum('txs')) * 100 : null;
  const S = [['txs', 'Transactions', '#2dd4bf'], ['active', 'Active wallets', '#60a5fa'], ['contracts', 'New contracts', '#fbbf24'], ['fees', 'Fees (RBNT)', '#f43f5e']].filter(([k]) => d.some((x) => x[k] != null));
  $('#daily').innerHTML = card(`<div class="sect row sb"><div><h2>Network activity</h2><span class="muted small">last ${d.length} days, UTC${okRate != null ? ` · <b class="ok">${okRate.toFixed(1)}%</b> of transactions succeeded` : ''}</span></div>
    <div class="tabs" role="tablist">${S.map(([k, l], i) => `<button type="button" role="tab" aria-selected="${!i}" data-ak="${k}">${l}</button>`).join('')}</div></div>
    <div class="pad"><div class="achips">${S.map(([k, l, col]) => `<span style="--c:${col}"><b>${fmt(Math.round(sum(k)))}</b>${l.toLowerCase()} in ${d.length} days</span>`).join('')}</div>
    <div class="akpi" id="akpi"></div>
    <div class="achart" id="achart"><div class="aaxis" id="aaxis"></div><div class="aplot" id="aplot"></div><div class="atip" id="atip" hidden></div></div>
    <div class="axl" id="axl"></div></div>`);
  const lbl = (day) => new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const nice = (m) => { const p = 10 ** Math.floor(Math.log10(Math.max(1, m))), f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
  const draw = (k) => {
    const [, name, col] = S.find((x) => x[0] === k), v = d.map((x) => x[k] || 0);
    const top = nice(Math.max(...v) * 1.08), full = v.slice(0, -1), avg = full.length ? full.reduce((t, x) => t + x, 0) / full.length : 0;
    const peak = Math.max(...v), pi = v.indexOf(peak), last7 = v.slice(-8, -1).reduce((t, x) => t + x, 0), prev7 = v.slice(-15, -8).reduce((t, x) => t + x, 0);
    const chg = prev7 ? ((last7 - prev7) / prev7) * 100 : null;
    const r = (x) => fmt(Math.round(x));
    $('#achart').style.setProperty('--c', col);
    $('#akpi').innerHTML = [['Today so far', r(v[v.length - 1]), 'UTC day, still running'], ['Daily average', r(avg), `last ${full.length} full days`],
      ['Busiest day', r(peak), lbl(d[pi].day)], ['Last 7 days', r(last7), chg == null ? '&nbsp;' : `<span class="${chg >= 0 ? 'ok' : 'bad'}">${chg >= 0 ? '▲' : '▼'} ${Math.abs(chg).toFixed(1)}%</span> vs the 7 before`]]
      .map(([l, val, n]) => `<div><small>${l}</small><b style="color:${col}">${val}</b><span>${n}</span></div>`).join('');
    $('#aaxis').innerHTML = [1, 0.75, 0.5, 0.25, 0].map((f) => `<span style="bottom:${f * 100}%">${top * f >= 1000 ? fmt(top * f / 1000, top * f % 1000 ? 1 : 0) + 'k' : fmt(top * f)}</span>`).join('');
    const n = v.length, pts = v.map((x, i) => `${((i + 0.5) / n) * 100},${100 - (x / top) * 100}`).join(' ');
    $('#aplot').innerHTML = `${[0.25, 0.5, 0.75, 1].map((f) => `<i class="gl" style="bottom:${f * 100}%"></i>`).join('')}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="agr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".35"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
        <polygon points="${((0.5) / n) * 100},100 ${pts} ${((n - 0.5) / n) * 100},100" fill="url(#agr)"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>
      <div class="cols">${v.map((x, i) => `<b data-i="${i}" class="${i === n - 1 ? 'now' : ''}" style="height:${Math.max(1.5, (x / top) * 100)}%"></b>`).join('')}</div>
      ${avg ? `<div class="avgl" style="bottom:${(avg / top) * 100}%"><em>avg ${r(avg)}</em></div>` : ''}`;
    $('#axl').innerHTML = d.map((x, i) => `<span>${i % 5 === 0 || i === n - 1 ? lbl(x.day) : ''}</span>`).join('');
    const tip = $('#atip');
    $('#aplot').onmousemove = (e) => {
      const bx = e.currentTarget.getBoundingClientRect(), i = Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - bx.left) / bx.width) * n)));
      e.currentTarget.querySelectorAll('.cols b').forEach((el, j) => el.classList.toggle('hot', j === i));
      const dv = avg ? ((v[i] - avg) / avg) * 100 : 0;
      tip.hidden = false;
      tip.innerHTML = `<small>${lbl(d[i].day)}${i === n - 1 ? ' · today' : ''}</small><b style="color:${col}">${r(v[i])}</b><span>${name.toLowerCase()}</span>${avg ? `<em class="${dv >= 0 ? 'ok' : 'bad'}">${dv >= 0 ? '+' : ''}${dv.toFixed(0)}% vs avg</em>` : ''}`;
      const x = ((i + 0.5) / n) * bx.width;
      tip.style.left = Math.min(bx.width - 150, Math.max(0, x - 70)) + 'px';
    };
    $('#aplot').onmouseleave = () => { tip.hidden = true; $('#aplot').querySelectorAll('.cols b.hot').forEach((el) => el.classList.remove('hot')); };
  };
  ctx.main.querySelectorAll('[data-ak]').forEach((b) => b.onclick = () => { ctx.main.querySelectorAll('[data-ak]').forEach((x) => x.setAttribute('aria-selected', x === b)); draw(b.dataset.ak); });
  draw(S[0][0]);
}

/* ---------- Redbelly: block rhythm + fee split ---------- */
// Official policy (vine.redbelly.network/network-fees/distribution): [Redbelly, issuers, node operators, burnt] by average daily transactions
const FEE_TIERS = [[1e6, [30, 30, 40, 0]], [3e6, [25, 30, 40, 5]], [4e6, [20, 30, 45, 5]], [6e6, [15, 30, 50, 5]], [8e6, [10, 30, 55, 5]], [12e6, [7.5, 30, 57.5, 5]], [Infinity, [5, 30, 60, 5]]];
const feeSplit = (avg) => FEE_TIERS.find(([lim]) => avg < lim)[1];
const dur = (s) => s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';

async function rhythm(ctx) {
  const c = ctx.chain;
  let net = null, act = null;
  const draw = async (first) => {
    let r; try { r = await idx(c, '/v1/rhythm'); } catch { return; }
    if (!ctx.current() || !r.blocks?.length) return;
    if (first) {
      [net, act] = await Promise.all([idx(c, '/v1/network').catch(() => null), idx(c, '/v1/activity?days=30').catch(() => null)]);
      if (!ctx.current()) return;
    }
    const B = r.blocks, now = r.now, R = B.slice(-41), gaps = R.slice(1).map((b, i) => b.ts - R[i].ts).filter((g) => g >= 0).sort((a, b) => a - b);
    const med = gaps.length ? gaps[Math.floor(gaps.length / 2)] : null, p90 = gaps.length ? gaps[Math.floor(gaps.length * 0.9)] : null;
    const last = B[B.length - 1], W = 30 * 60, x0 = now - W;
    const inView = B.filter((b) => b.ts >= x0);
    const stems = inView.map((b) => {
      const x = ((b.ts - x0) / W) * 100, h = 18 + Math.min(82, Math.log2(1 + b.txc) * 22);
      return `<a class="stem" href="#/${c.id}/block/${b.n}" style="left:${x.toFixed(2)}%;height:${h.toFixed(0)}%" title="#${fmt(b.n)} · ${b.txc} tx · ${ago(ts(b.ts))}"><i></i></a>`;
    }).join('');
    const days = act?.days || [], avg = days.length ? days.reduce((t, d) => t + d.txs, 0) / days.length : 0;
    const [rb, iss, op, burn] = feeSplit(avg), fees = r.today.fees || 0, px = net?.price_usd;
    const part = (pct) => `${fmt(Math.round((fees * pct) / 100))} RBNT${px ? ` <span class="muted">≈ $${((fees * pct) / 100 * px).toFixed(2)}</span>` : ''}`;
    $('#rbrow').innerHTML = `
      <section class="card rbr"><div class="sect row sb"><h2>Block rhythm</h2><span class="muted small">last 30 min · blocks come in bursts</span></div>
        <div class="pad"><div class="rbkpi"><div><b id="rbago">${dur(now - last.ts)}</b><small>since last block</small></div><div><b>${med != null ? dur(med) : '—'}</b><small>median gap · last 40</small></div><div><b>${p90 != null ? dur(p90) : '—'}</b><small>p90 gap</small></div><div><b>${fmt(r.today.blocks)}</b><small>blocks today</small></div></div>
        <div class="stems">${stems || '<span class="muted small">No blocks in the last 30 minutes. Redbelly makes a block only when there is a transaction.</span>'}<span class="nowline"></span></div>
        <div class="row sb small muted"><span>−30 min</span><span>−15 min</span><span>now</span></div>
        <p class="small muted">Stem height grows with the number of transactions. Click a stem to open the block.</p></div></section>
      <section class="card rbf"><div class="sect row sb"><h2>Fees today</h2><span class="muted small">${fmt(r.today.txs)} transactions since 00:00 UTC</span></div>
        <div class="pad"><div class="rbfee"><b>${fmt(Math.round(fees))} <span>RBNT</span></b>${px ? `<small>≈ $${(fees * px).toFixed(2)}</small>` : ''}</div>
        <div class="splitbar"><span style="flex:${op};--c:#2dd4bf" title="Node operators ${op}%"></span><span style="flex:${rb};--c:#f43f5e" title="Redbelly ${rb}%"></span><span style="flex:${iss};--c:#60a5fa" title="Issuers ${iss}%"></span>${burn ? `<span style="flex:${burn};--c:#a3a3a3" title="Burnt ${burn}%"></span>` : ''}</div>
        <div class="splitlist">
          <div><i style="--c:#2dd4bf"></i><span>Node operators · ${op}%</span><b>${part(op)}</b></div>
          <div><i style="--c:#f43f5e"></i><span>Redbelly Network · ${rb}%</span><b>${part(rb)}</b></div>
          <div><i style="--c:#60a5fa"></i><span>Accredited issuers · ${iss}%</span><b>${part(iss)}</b></div>
          ${burn ? `<div><i style="--c:#a3a3a3"></i><span>Burnt · ${burn}%</span><b>${part(burn)}</b></div>` : ''}
        </div>
        <p class="small muted">Split from Redbelly's <a href="https://vine.redbelly.network/fees-distribution" target="_blank" rel="noopener">fee policy</a> at ~${fmt(Math.round(avg))} transactions a day. Within the operators' share a governor gets twice a candidate's portion. Payouts happen about every 1,000 s.</p></div></section>`;
  };
  await draw(true);
  ctx.every(15000, () => draw(false));
}

/* ---------- Redbelly: where the fees go (policy split + estimate per node) ---------- */
// Operators' share is shared by governors and paid candidates; a governor gets twice a candidate's portion (vine.redbelly.network, reconfiguration).
async function feeDist(ctx) {
  const c = ctx.chain, el = $('#feedist');
  const lbl = (day) => new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const [act, nd, net] = await Promise.all([idx(c, '/v1/activity?days=30').catch(() => null), idx(c, '/v1/nodes').catch(() => null), idx(c, '/v1/network').catch(() => null)]);
  const days = (act?.days || []).slice().sort((a, b) => (a.day < b.day ? -1 : 1));
  if (!ctx.current() || !el || !days.length) return;
  const px = net?.price_usd, full = days.slice(0, -1), avg = full.length ? full.reduce((t, d) => t + d.txs, 0) / full.length : days[0].txs;
  const [rbP, issP, opP, burnP] = feeSplit(avg);
  const G = nd?.governors ?? null, candAll = nd ? (nd.pay_only_authorized ? nd.nodes.filter((n) => n.role === 'candidate' && n.authorized).length : nd.candidates) : null;
  const C = nd ? Math.min(candAll, nd.paid_candidate_limit || candAll) : null, W = G != null ? 2 * G + C : null;
  const mine = nd?.nodes.find((n) => n.host === 'vickyrbnt.online');
  const usd = (x) => px ? `<small>≈ $${(x * px).toFixed(x * px < 10 ? 2 : 0)}</small>` : '';
  const rb = (x) => x >= 100 ? fmt(Math.round(x)) : x >= 1 ? x.toFixed(2) : x.toFixed(3);
  const P = [['1', 'Today'], ['7', '7 days'], ['30', '30 days']];
  const COL = { op: '#2dd4bf', rb: '#f43f5e', iss: '#60a5fa', burn: '#a3a3a3' };
  el.innerHTML = card(`<div class="sect row sb"><div><h2>Where the fees go</h2><span class="muted small">Redbelly fee policy at ~${fmt(Math.round(avg))} transactions a day · amounts in RBNT</span></div>
      <div class="tabs" role="tablist">${P.map(([k, l], i) => `<button type="button" role="tab" aria-selected="${i === 2}" data-fp="${k}">${l}</button>`).join('')}</div></div>
    <div class="pad"><div class="fdgrid"><div class="fdl" id="fdl"></div><div class="fdr" id="fdr"></div></div>
    <div class="fdbars" id="fdbars"></div><div class="row sb small muted fdax"><span>${lbl(days[0].day)}</span><span>today</span></div>
    <p class="small muted">Shares follow Redbelly's <a href="https://vine.redbelly.network/network-fees/distribution/" target="_blank" rel="noopener">fee policy</a>. Per-node amounts are an estimate: the node operators' share is split between ${G != null ? `${fmt(G)} governors and ${fmt(C)} paid candidates` : 'governors and paid candidates'}, and a governor gets twice a candidate's portion. Jailed nodes get nothing while jailed. Real payouts can differ a little as nodes rotate during the day.</p></div>`, 'fdcard');
  const draw = (k) => {
    const D = k === '1' ? days.slice(-1) : days.slice(-+k), tot = D.reduce((t, d) => t + (d.fees || 0), 0);
    const op = (tot * opP) / 100, perC = W ? op / W : null, perG = perC != null ? perC * 2 : null;
    const row = (key, label, pct) => `<div class="fdrow"><i style="--c:${COL[key]}"></i><span>${label}<em>${pct}%</em></span><b>${rb((tot * pct) / 100)}</b>${usd((tot * pct) / 100)}</div>`;
    $('#fdl').innerHTML = `<div class="fdtot"><small>Total fees · ${k === '1' ? 'today so far' : `last ${k} days`}</small><b>${rb(tot)} <span>RBNT</span></b>${usd(tot)}</div>
      <div class="splitbar"><span style="flex:${opP};--c:${COL.op}"></span><span style="flex:${rbP};--c:${COL.rb}"></span><span style="flex:${issP};--c:${COL.iss}"></span>${burnP ? `<span style="flex:${burnP};--c:${COL.burn}"></span>` : ''}</div>
      ${row('op', 'Node operators (validators)', opP)}${row('rb', 'Redbelly team', rbP)}${row('iss', 'Accredited issuers', issP)}${burnP ? row('burn', 'Burnt', burnP) : ''}`;
    $('#fdr').innerHTML = perC == null ? '<p class="muted small">Node list not available right now.</p>' : `
      <div class="fdnode gov"><span>👑 Each governor</span><b>${rb(perG)} <small>RBNT</small></b>${usd(perG)}<em>${fmt(G)} governors · ${(200 / W).toFixed(2)}% of the operators' share each</em></div>
      <div class="fdnode cand"><span>Each paid candidate</span><b>${rb(perC)} <small>RBNT</small></b>${usd(perC)}<em>${fmt(C)} candidates · ${(100 / W).toFixed(2)}% each</em></div>
      ${mine ? `<div class="fdnode me"><span>vickyrbnt.online <span class="you">Vicky_Pulsican</span></span><b>${rb(mine.role === 'governor' ? perG : perC)} <small>RBNT</small></b>${usd(mine.role === 'governor' ? perG : perC)}<em>now a ${mine.role}${mine.queue ? ` · queue #${mine.queue}` : ''}</em></div>` : ''}`;
    const mx = Math.max(...days.map((d) => d.fees || 0), 1e-9);
    $('#fdbars').innerHTML = days.map((d, i) => { const f = d.fees || 0, h = (f / mx) * 100, on = i >= days.length - D.length;
      return `<span class="${on ? 'on' : ''}" title="${lbl(d.day)} · ${rb(f)} RBNT · operators ${rb((f * opP) / 100)} · Redbelly ${rb((f * rbP) / 100)}"><i style="height:${(h * opP) / 100}%;--c:${COL.op}"></i><i style="height:${(h * rbP) / 100}%;--c:${COL.rb}"></i><i style="height:${(h * issP) / 100}%;--c:${COL.iss}"></i>${burnP ? `<i style="height:${(h * burnP) / 100}%;--c:${COL.burn}"></i>` : ''}</span>`; }).join('');
  };
  el.querySelectorAll('[data-fp]').forEach((b) => b.onclick = () => { el.querySelectorAll('[data-fp]').forEach((x) => x.setAttribute('aria-selected', x === b)); draw(b.dataset.fp); });
  draw('30');
}
