import { CHAINS, chainById } from './chains.js';
import { api, probe, health, onHealth } from './net.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 0) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - new Date(t)) / 1000)); return s < 60 ? s + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : Math.floor(s / 3600) + 'h ago'; };
const b64hex = (b) => [...atob(b)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
const amount = (c, raw) => Number(BigInt(raw || 0) / 10n ** BigInt(Math.max(0, c.decimals - 2))) / 100;
const initials = (n) => { const w = n.split(/[\s_\-.]+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : n.slice(0, 2)).toUpperCase(); };
const short = (n) => n >= 1e9 ? fmt(n / 1e9, 2) + 'B' : n >= 1e6 ? fmt(n / 1e6, 2) + 'M' : n >= 1e3 ? fmt(n / 1e3, 1) + 'K' : fmt(n, 2);

const PAGES = [
  ['overview', 'Overview', 'M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z'],
  ['blocks', 'Blocks', 'M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7 12 12l8.7-5M12 22V12'],
  ['txs', 'Transactions', 'M7 7h13l-3-3M17 17H4l3 3'],
  ['validators', 'Validators', 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zM9 12l2 2 4-4'],
  ['governance', 'Governance', 'M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-7 10 7z'],
  ['upgrades', 'Upgrade board', 'M12 19V5M5 12l7-7 7 7'],
  ['endpoints', 'Endpoints', 'M5 12a7 7 0 0 1 14 0M8.5 12a3.5 3.5 0 0 1 7 0M12 12v.01'],
];
const icon = (d, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

let route = { chain: CHAINS[0], page: 'overview' };
let timer = null;
const valCache = new Map(); // chainId -> { map: hex -> moniker, list, at }

function parse() {
  const [, c, p] = (location.hash || '').split('/');
  const chain = chainById(c) || CHAINS[0];
  const page = PAGES.some(([k]) => k === p) ? p : 'overview';
  return { chain, page };
}

/* ---------- shell ---------- */
function renderShell() {
  const c = route.chain;
  document.documentElement.style.setProperty('--chain', c.color);
  $('#chain-btn').innerHTML = `<span class="chain-badge" style="background:${c.color}">${c.short}</span>
    <span class="chain-txt"><b>${esc(c.name)}</b><small>${esc(c.chainId)} · ${c.network}</small></span>${icon('m7 10 5 5 5-5', 16)}`;
  $('#chain-list').innerHTML = CHAINS.map((x) => `<li><a href="#/${x.id}/${route.page}" class="${x === c ? 'on' : ''}"><span class="chain-badge" style="background:${x.color}">${x.short}</span><span class="chain-txt"><b>${esc(x.name)}</b><small>${esc(x.chainId)}</small></span></a></li>`).join('');
  $('#nav').innerHTML = PAGES.map(([k, l, d]) => `<a href="#/${c.id}/${k}" class="${k === route.page ? 'on' : ''}" ${k === route.page ? 'aria-current="page"' : ''}>${icon(d)}${l}</a>`).join('');
  $('#guide-link').href = c.guide;
  const del = $('#delegate-link');
  del.hidden = !c.ourValoper;
  del.href = `#/${c.id}/validators`;
  document.title = `${PAGES.find(([k]) => k === route.page)[1]} · ${c.name} · Vicky_Pulsican Explorer`;
  renderPill();
}

function renderPill() {
  const h = health(route.chain), b = h.best;
  const pill = $('#ep-pill');
  pill.href = `#/${route.chain.id}/endpoints`;
  if (!h.at) { pill.innerHTML = '<span class="dot wait"></span>Connecting…'; return; }
  pill.innerHTML = b
    ? `<span class="dot live"></span>${esc(new URL(b.api).host)} <span class="muted">· ${b.ms} ms</span>`
    : '<span class="dot bad"></span>No endpoint reachable';
}
onHealth((c) => { if (c === route.chain) renderPill(); if (route.page === 'endpoints' && c === route.chain) viewEndpoints(); });

/* ---------- data helpers ---------- */
async function consHex(pubB64) {
  const bytes = Uint8Array.from(atob(pubB64), (ch) => ch.charCodeAt(0));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...h.slice(0, 20)].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}
async function validators(c) {
  const v = valCache.get(c.id);
  if (v && Date.now() - v.at < 300000) return v;
  const j = await api(c, '/cosmos/staking/v1beta1/validators?status=BOND_STATUS_BONDED&pagination.limit=500');
  const map = new Map();
  await Promise.all(j.validators.map(async (x) => { try { map.set(await consHex(x.consensus_pubkey.key), x.description.moniker); } catch {} }));
  const out = { list: j.validators, map, at: Date.now() };
  valCache.set(c.id, out);
  return out;
}

/* ---------- views ---------- */
const main = () => $('#view');
const card = (inner, cls = '') => `<section class="card ${cls}">${inner}</section>`;
const stat = (label, value, note, extra = '') => `<div class="card stat"><span class="lbl">${label}</span><span class="val">${value}</span><span class="note">${note}</span>${extra}</div>`;
const bar = (pct, color = 'var(--accent)') => `<div class="bar"><span style="width:${Math.min(100, pct)}%;background:${color}"></span></div>`;
const errBox = (e) => card(`<div class="pad err">Could not load data from any endpoint (${esc(e.message || e)}). Retrying…</div>`);

async function viewOverview() {
  const c = route.chain;
  main().innerHTML = `
    <div class="head"><div><h1>${esc(c.name)} <span class="tag">${esc(c.chainId)}</span></h1>
    <p class="sub">Data read live from public RPC/API endpoints, ours first.</p></div>
    <span class="livebadge"><span class="dot live"></span>Live · updates every block</span></div>
    <div class="grid4" id="stats">${['Block height', 'Avg block time', 'Bonded ratio', 'Active validators'].map((l) => stat(l, '<span class="sk"></span>', '&nbsp;')).join('')}</div>
    <div id="ourval"></div>
    <div class="grid2">
      ${card(`<div class="sect"><h2>Latest blocks</h2></div><div class="tw"><table class="t"><thead><tr><th scope="col" style="width:24%">Height</th><th scope="col" style="width:46%">Proposer</th><th scope="col" style="width:10%" class="r">Txs</th><th scope="col" style="width:20%" class="r">Time</th></tr></thead><tbody id="blocks"><tr><td colspan="4" class="muted">Loading…</td></tr></tbody></table></div>`)}
      ${card(`<div class="sect"><h2>Chain parameters</h2></div><div class="pad kvs" id="params"><span class="muted">Loading…</span></div>`)}
    </div>`;
  let blocks = [];
  let lastH = 0;
  const vals = validators(c).catch(() => ({ map: new Map(), list: [] }));

  async function block(h) { return (await api(c, `/cosmos/base/tendermint/v1beta1/blocks/${h}`)).block; }
  const row = (b, map) => {
    const prop = map.get(b64hex(b.header.proposer_address));
    return `<tr><td class="m">${fmt(b.header.height)}</td><td>${prop ? `<span class="who"><span class="av" style="background:${prop === 'Vicky_Pulsican' ? '#007a60' : 'var(--chip)'}">${esc(initials(prop))}</span>${esc(prop)}</span>` : `<span class="m muted">${b64hex(b.header.proposer_address).slice(0, 12)}…</span>`}</td><td class="r">${(b.data.txs || []).length}</td><td class="r muted" data-t="${b.header.time}">${ago(b.header.time)}</td></tr>`;
  };

  async function tick(first) {
    if (route.page !== 'overview' || route.chain !== c) return;
    try {
      const latest = (await api(c, '/cosmos/base/tendermint/v1beta1/blocks/latest')).block;
      const h = +latest.header.height;
      const { map, list } = await vals;
      if (first) {
        const prev = await Promise.all([1, 2, 3, 4, 5, 6, 7].map((i) => block(h - i).catch(() => null)));
        blocks = [latest, ...prev.filter(Boolean)];
        const old = await block(h - 100).catch(() => null);
        const bt = old ? (new Date(latest.header.time) - new Date(old.header.time)) / 100000 : null;
        const [pool, supply, inflation, slashing, staking] = await Promise.all([
          api(c, '/cosmos/staking/v1beta1/pool').catch(() => null),
          api(c, `/cosmos/bank/v1beta1/supply/by_denom?denom=${c.denom}`).catch(() => null),
          api(c, '/cosmos/mint/v1beta1/inflation').catch(() => null),
          api(c, '/cosmos/slashing/v1beta1/params').catch(() => null),
          api(c, '/cosmos/staking/v1beta1/params').catch(() => null),
        ]);
        const bonded = pool ? amount(c, pool.pool.bonded_tokens) : null;
        const total = supply ? amount(c, supply.amount.amount) : null;
        const ratio = bonded && total ? (bonded / total) * 100 : null;
        const maxv = staking?.params?.max_validators;
        $('#stats').innerHTML = [
          stat('Block height', `<span id="hgt">${fmt(h)}</span>`, bt ? `+1 every ~${bt.toFixed(1)} s` : '&nbsp;'),
          stat('Avg block time', bt ? bt.toFixed(2) + ' s' : '—', 'last 100 blocks'),
          stat('Bonded ratio', ratio ? ratio.toFixed(1) + '%' : '—', bonded ? `${short(bonded)} ${c.symbol} staked` : '&nbsp;', ratio ? bar(ratio) : ''),
          stat('Active validators', fmt(list.length), maxv ? `of ${maxv} slots` : 'bonded'),
        ].join('');
        const sp = slashing?.params;
        const unb = staking?.params?.unbonding_time ? Math.round(parseInt(staking.params.unbonding_time) / 86400) + ' days' : '—';
        const kv = (k, v) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
        $('#params').innerHTML = [
          kv('Inflation', inflation ? (parseFloat(inflation.inflation) * 100).toFixed(2) + '%' : '—'),
          kv('Total supply', total ? `${short(total)} ${c.symbol}` : '—'),
          kv('Unbonding time', unb),
          kv('Signed blocks window', sp ? fmt(sp.signed_blocks_window) + ' blocks' : '—'),
          kv('Min signed per window', sp ? (parseFloat(sp.min_signed_per_window) * 100).toFixed(0) + '%' : '—'),
          kv('Downtime jail', sp ? Math.round(parseInt(sp.downtime_jail_duration) / 60) + ' min' : '—'),
          kv('Downtime slash', sp ? (parseFloat(sp.slash_fraction_downtime) * 100).toFixed(2) + '%' : '—'),
          kv('Double-sign slash', sp ? (parseFloat(sp.slash_fraction_double_sign) * 100).toFixed(0) + '%' : '—'),
        ].join('');
        if (c.ourValoper) {
          const v = await api(c, `/cosmos/staking/v1beta1/validators/${c.ourValoper}`).catch(() => null);
          if (v) {
            const x = v.validator, vp = amount(c, x.tokens), share = bonded ? (vp / bonded) * 100 : null;
            const ok = x.status === 'BOND_STATUS_BONDED' && !x.jailed;
            $('#ourval').innerHTML = `<a class="card ourv" href="#/${c.id}/validators"><span class="av big">VP</span>
              <span class="grow"><b>Vicky_Pulsican</b><small>${ok ? 'Bonded · signing' : esc(x.status.replace('BOND_STATUS_', '')) + (x.jailed ? ' · jailed' : '')} · ${short(vp)} ${c.symbol}${share ? ` · ${share.toFixed(2)}% voting power` : ''} · commission ${(parseFloat(x.commission.commission_rates.rate) * 100).toFixed(0)}%</small></span>
              <span class="chip ${ok ? '' : 'warn'}">${ok ? 'Active' : 'Check'}</span></a>`;
          }
        }
      } else if (h > lastH) {
        const add = [latest];
        for (let i = h - 1; i > lastH && add.length < 4; i--) add.push(await block(i).catch(() => null));
        blocks = [...add.filter(Boolean), ...blocks].slice(0, 8);
        const el = $('#hgt'); if (el) el.textContent = fmt(h);
      }
      lastH = h;
      $('#blocks').innerHTML = blocks.map((b) => row(b, map)).join('');
    } catch (e) {
      if (first) main().insertAdjacentHTML('beforeend', errBox(e));
    }
  }
  await tick(true);
  timer = setInterval(() => tick(false), 6000);
}

function viewEndpoints() {
  const c = route.chain, h = health(c);
  const rows = (h.list.length ? h.list : c.endpoints).map((e) => `<tr>
    <td><b>${esc(e.name)}</b>${e.ours ? ' <span class="chip">ours</span>' : ''}${h.best === e ? ' <span class="chip blue">in use</span>' : ''}</td>
    <td class="m muted">${esc(new URL(e.api).host)}</td>
    <td>${e.ok === undefined ? '<span class="muted">…</span>' : e.ok ? (e.synced ? '<span class="ok">● in sync</span>' : '<span class="warn">● behind</span>') : `<span class="bad">● down</span>`}</td>
    <td class="r m">${e.height ? fmt(e.height) : '—'}</td><td class="r">${e.lag ?? '—'}</td><td class="r">${e.ms ? e.ms + ' ms' : '—'}</td></tr>`).join('');
  main().innerHTML = `<div class="head"><div><h1>Endpoints</h1><p class="sub">Every ${esc(c.name)} endpoint this explorer can use. It picks ours when it is in sync, otherwise the fastest one that is.</p></div>
    <button type="button" class="btn" id="reprobe">Check again</button></div>
    ${card(`<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:26%">Endpoint</th><th scope="col" style="width:28%">REST API</th><th scope="col" style="width:14%">Status</th><th scope="col" style="width:12%" class="r">Height</th><th scope="col" style="width:8%" class="r">Lag</th><th scope="col" style="width:12%" class="r">Latency</th></tr></thead><tbody>${rows}</tbody></table></div>`)}
    <p class="sub">${h.at ? 'Checked ' + ago(h.at) + ' · re-checked every minute.' : 'Checking…'}</p>`;
  $('#reprobe').onclick = () => probe(c);
}

function viewSoon() {
  const name = PAGES.find(([k]) => k === route.page)[1];
  main().innerHTML = `<div class="head"><div><h1>${name}</h1><p class="sub">${esc(route.chain.name)}</p></div></div>
    ${card(`<div class="pad soon">${icon(PAGES.find(([k]) => k === route.page)[2], 28)}<b>Coming in the next update</b><span class="muted">This page is being built. The overview and endpoint status already read live chain data.</span><a class="btn" href="#/${route.chain.id}/overview">Back to overview</a></div>`)}`;
}

function go() {
  clearInterval(timer);
  route = parse();
  renderShell();
  document.body.classList.remove('menu-open');
  main().focus({ preventScroll: true });
  window.scrollTo(0, 0);
  if (!health(route.chain).at) probe(route.chain);
  ({ overview: viewOverview, endpoints: viewEndpoints }[route.page] || viewSoon)();
}

/* ---------- controls ---------- */
$('#chain-btn').onclick = (e) => { const open = $('#chain-pop').toggleAttribute('hidden') === false; e.currentTarget.setAttribute('aria-expanded', open); };
document.addEventListener('click', (e) => { if (!e.target.closest('.picker')) { $('#chain-pop').hidden = true; $('#chain-btn').setAttribute('aria-expanded', 'false'); } });
$('#menu-btn').onclick = () => document.body.classList.toggle('menu-open');
$('#theme-btn').onclick = () => {
  const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('vp-theme', t); } catch {}
};
$('#search').onsubmit = (e) => {
  e.preventDefault();
  $('#search-msg').textContent = 'Search arrives with the block and transaction pages in the next update.';
  setTimeout(() => ($('#search-msg').textContent = ''), 4000);
};
document.addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('#q').focus(); } });
setInterval(() => document.querySelectorAll('[data-t]').forEach((el) => (el.textContent = ago(el.dataset.t))), 1000);
window.addEventListener('hashchange', go);
CHAINS.forEach((c) => probe(c));
setInterval(() => probe(route.chain), 60000);
go();
