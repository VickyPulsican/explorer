import { watchPanel } from './tools.js';
import { CHAINS, chainById } from './chains.js';
import { api, idx, probe, health, onHealth, pin, pinned, pinnedKind, pinKind, unpinAll } from './net.js';
import { $, esc, fmt, ago, b64hex, amount, short, icon, card, stat, bar, kv, errBox, avatar, fillAvatars } from './util.js';
import { validators, params, latestBlock, block as getBlock, blockTime } from './data.js';
import { viewValidators, viewValidator } from './validators.js';
import { viewBlocks, viewBlock } from './blocks.js';
import { viewTxs, viewTx } from './tx.js';
import { viewAccount } from './account.js';
import { viewGov, viewProposal } from './gov.js';
import { viewUpgrades } from './upgrades.js';
import { viewUptime } from './uptime.js';
import { viewHome } from './home.js';
import { openDelegate, walletOf, providerOf, pickWallet, onWallet, disconnect, autoReconnect, errHtml } from './delegate.js';
import { linksRow, marketCard, liveness, paramsGrid } from './overview-extra.js';
import { evmOverview, evmBlocks, evmBlock, evmTxs, evmTx, evmAddress, evmTokens, evmToken, evmBlockTime } from './evm.js';
import { rbNodes, rbNode } from './rbnodes.js';
import { gl1Extras } from './gl1extra.js';
import { encode as b32, hexToBytes } from './bech32.js';
import { qbOverview, qbBlocks, qbBlock, qbTxs, qbTx, qbAccount, qbValidators, qbBlockTime, qbUpgrades } from './qubit.js';
import { subOverview, subValidators, subBlocks, subBlock, subActivity, subExtrinsic, subAccount, subBlockTime, subUptime, subEvm, subFind, subRewards, subAccounts } from './substrate.js';

// logos that fail to load are removed (replaces inline onerror handlers, which the CSP blocks)
document.addEventListener('error', (e) => { if (e.target?.matches?.('img[data-fallback]')) e.target.remove(); }, true);

const PAGES = [
  ['overview', 'Overview', 'M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z'],
  ['blocks', 'Blocks', 'M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7 12 12l8.7-5M12 22V12'],
  ['txs', 'Transactions', 'M7 7h13l-3-3M17 17H4l3 3'],
  ['validators', 'Validators', 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zM9 12l2 2 4-4'],
  ['uptime', 'Uptime', 'M3 12h4l3-8 4 16 3-8h4'],
  ['governance', 'Governance', 'M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-7 10 7z'],
  ['upgrades', 'Upgrade board', 'M12 19V5M5 12l7-7 7 7'],
  ['tokens', 'Tokens', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 9h6M12 9v7'],
  ['nodes', 'Nodes', 'M4 5h16v5H4zM4 14h16v5H4zM8 7.5h.01M8 16.5h.01'],
  ['rewards', 'Rewards', 'M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6'],
  ['accounts', 'Top accounts', 'M3 3v18h18M7 15l4-4 3 3 5-6'],
  ['endpoints', 'Endpoints', 'M5 12a7 7 0 0 1 14 0M8.5 12a3.5 3.5 0 0 1 7 0M12 12v.01'],
];

// EVM chains have their own, shorter menu
const EVM_PAGES = ['overview', 'blocks', 'txs', 'tokens', 'nodes', 'endpoints'];
const SUB_PAGES = ['overview', 'blocks', 'txs', 'validators', 'uptime', 'rewards', 'accounts', 'endpoints'];
const QB_PAGES = ['overview', 'blocks', 'txs', 'validators', 'upgrades', 'endpoints'];
const pagesOf = (c) => c.kind === 'qubit' ? PAGES.filter(([k]) => QB_PAGES.includes(k)) : c.kind === 'evm' ? PAGES.filter(([k]) => EVM_PAGES.includes(k) && (k !== 'nodes' || c.nodes)) : c.kind === 'substrate' ? PAGES.filter(([k]) => SUB_PAGES.includes(k)) : PAGES.filter(([k]) => !['tokens', 'nodes', 'rewards', 'accounts'].includes(k));
const indexed = (c) => c.kind === 'evm' || c.kind === 'substrate' || c.kind === 'qubit';
let route = { chain: CHAINS[0], page: 'overview' };

function parse() {
  const [, c, p, arg] = (location.hash || '').split('/');
  const chain = chainById(c) || CHAINS[0];
  if (!chainById(c)) return { chain, page: 'home' };
  if (p === 'validator' && arg) return { chain, page: 'validators', sub: 'validator', arg: decodeURIComponent(arg) };
  if (p === 'block' && arg) return { chain, page: 'blocks', sub: 'block', arg };
  if (p === 'tx' && arg) return { chain, page: 'txs', sub: 'tx', arg };
  if (p === 'account' && arg) return { chain, page: 'overview', sub: 'account', arg };
  if (p === 'evm' && arg && chain.kind === 'substrate') return { chain, page: 'overview', sub: 'evm', arg };
  if (p === 'proposal' && arg) return { chain, page: 'governance', sub: 'proposal', arg };
  if (p === 'address' && arg) return { chain, page: 'overview', sub: 'address', arg };
  if (p === 'token' && arg) return { chain, page: 'tokens', sub: 'token', arg };
  if (p === 'node' && arg && chain.nodes) return { chain, page: 'nodes', sub: 'node', arg };
  const page = pagesOf(chain).some(([k]) => k === p) ? p : 'overview';
  return { chain, page };
}

/* ---------- shell ---------- */
// chain logo from the website; the coloured letters stay underneath if the picture cannot load
const badge = (x, cls = '') => `<span class="chain-badge ${cls}" style="background:${x.color}">${x.short}${x.logo ? `<img src="${x.logo}" alt="" loading="lazy" data-fallback>` : ''}</span>`;
function renderShell() {
  const c = route.chain;
  document.documentElement.style.setProperty('--chain', c.color);
  $('#chain-btn').innerHTML = `${badge(c)}
    <span class="chain-txt"><b>${esc(c.name)}</b></span><span class="chev">${icon('m7 10 5 5 5-5', 16)}</span>`;
  const item = (x) => `<li><a href="#/${x.id}/${route.page}" class="${x === c ? 'on' : ''}" style="--c:${x.color}" ${x === c ? 'aria-current="true"' : ''}>${badge(x)}<span class="chain-txt"><b>${esc(x.name)}</b></span>${x === c ? `<span class="tick">${icon('M5 12l4 4 10-10', 16)}</span>` : ''}</a></li>`;
  $('#chain-list').innerHTML = ['mainnet', 'testnet'].map((n) => { const xs = CHAINS.filter((x) => x.network === n); return xs.length ? `<li class="cap"><span>${n === 'mainnet' ? 'Mainnets' : 'Testnets'}</span><i>${xs.length}</i></li>${xs.map(item).join('')}` : ''; }).join('');
  $('#nav').innerHTML = pagesOf(c).map(([k, l, d]) => `<a href="#/${c.id}/${k}" class="${k === route.page ? 'on' : ''}" ${k === route.page ? 'aria-current="page"' : ''}>${icon(d)}${l}</a>`).join('');
  $('#guide-link').href = c.guide;

  const del = $('#delegate-link');
  del.hidden = !c.ourValoper;
  del.href = c.ourValoper ? `#/${c.id}/validator/${c.ourValoper}` : `#/${c.id}/validators`;
  del.onclick = async (e) => {
    if (!c.keplr || !c.ourValoper) return;
    e.preventDefault();
    location.hash = `#/${c.id}/validator/${c.ourValoper}`;
    try { const v = (await validators(c)).all.find((x) => x.op === c.ourValoper); if (v) openDelegate(c, v); } catch {}
  };
  renderWallet();
  if (c.keplr) autoReconnect(c);
  document.body.classList.toggle('is-home', route.page === 'home');
  if (route.page !== 'home') document.title = `${PAGES.find(([k]) => k === route.page)[1]} · ${c.name} · Vicky_Pulsican Explorer`;
  renderPill();
}

function renderWallet() {
  const c = route.chain, b = $('#wallet-btn'); if (!b) return;
  b.hidden = !c.keplr || route.page === 'home';
  const k = walletOf(c), p = providerOf(c);
  b.classList.toggle('on', !!k);
  b.setAttribute('aria-haspopup', k ? 'true' : 'dialog');
  b.innerHTML = k ? `<img src="${p?.icon || 'assets/wallets/keplr.png'}" alt="" width="18" height="18">${esc(k.bech32Address.slice(0, c.prefix.length + 5))}…${esc(k.bech32Address.slice(-4))}${icon('m7 10 5 5 5-5', 14)}` : `${icon("M3 7h18v12H3zM3 7l2-3h12l2 3M16 13h2", 16)}<span class="wl-t">Connect wallet</span>`;
  b.title = k ? `${k.name || p?.name || 'Wallet'} · ${k.bech32Address}` : 'Connect Keplr, Leap or Cosmostation to delegate';
}
onWallet(() => { renderWallet(); closeWalletMenu(); });
// place a top-bar popover under its button, kept inside the bar
function placePop(m, btn) {
  const bar = btn.offsetParent || document.body, w = Math.min(m.offsetWidth || 420, bar.clientWidth - 16);
  const left = Math.max(8, Math.min(btn.offsetLeft, bar.clientWidth - w - 8));
  m.style.left = left + 'px'; m.style.top = (btn.offsetTop + btn.offsetHeight + 8) + 'px';
}
function closeWalletMenu() { $('#wallet-pop')?.remove(); }
async function openWalletMenu() {
  const c = route.chain, k = walletOf(c), p = providerOf(c), a = k.bech32Address;
  closeWalletMenu();
  const m = document.createElement('div'); m.id = 'wallet-pop'; m.className = 'tpop';
  m.innerHTML = `<div class="row sb"><span class="row"><img src="${p?.icon || 'assets/wallets/keplr.png'}" alt="" width="22" height="22"><b>${esc(k.name || p?.name || 'Wallet')}</b></span><span class="chip">${esc(p?.name || '')}</span></div>
    <div class="waddr m">${esc(a)}</div><button type="button" class="btn sm" id="wcopy">Copy address</button>
    <div class="grid-mini"><div class="mini"><small>Available</small><b id="wbal"><span class="sk sm"></span></b></div><div class="mini"><small>Delegated</small><b id="wdel"><span class="sk sm"></span></b></div></div>
    <a class="btn" href="#/${c.id}/account/${a}">My account →</a>
    <div class="row sb"><button type="button" class="btn sm" id="wswitch">Switch wallet</button><button type="button" class="btn sm warnbtn" id="wout">Disconnect</button></div>`;
  $('#wallet-btn').after(m); placePop(m, $('#wallet-btn'));
  m.querySelector('#wcopy').onclick = (e) => { navigator.clipboard?.writeText(a); e.target.textContent = 'Copied'; };
  m.querySelector('#wout').onclick = () => { disconnect(c); closeWalletMenu(); };
  m.querySelector('#wswitch').onclick = () => { closeWalletMenu(); disconnect(c); pickWallet(c); };
  const n = (raw) => fmt(Number(BigInt(String(raw || 0).split('.')[0]) / 10n ** BigInt(Math.max(0, c.decimals - 4))) / 1e4, 4);
  api(c, `/cosmos/bank/v1beta1/balances/${a}/by_denom?denom=${c.denom}`).then((j) => { const el = m.querySelector('#wbal'); if (el) el.textContent = `${n(j.balance?.amount)} ${c.symbol}`; }).catch(() => { const el = m.querySelector('#wbal'); if (el) el.textContent = '—'; });
  api(c, `/cosmos/staking/v1beta1/delegations/${a}`).then((j) => { const t = (j.delegation_responses || []).reduce((s, d) => s + BigInt(d.balance.amount), 0n); const el = m.querySelector('#wdel'); if (el) el.textContent = `${n(t)} ${c.symbol}`; }).catch(() => { const el = m.querySelector('#wdel'); if (el) el.textContent = '—'; });
}
document.addEventListener('click', async (e) => {
  if (!e.target.closest('#wallet-pop') && !e.target.closest('#wallet-btn')) closeWalletMenu();
  const b = e.target.closest('#wallet-btn'); if (!b) return;
  const c = route.chain;
  if (walletOf(c)) { $('#wallet-pop') ? closeWalletMenu() : openWalletMenu(); return; }
  try { await pickWallet(c); } catch (err) {
    const d = document.createElement('dialog'); d.className = 'modal';
    d.innerHTML = `<form method="dialog" class="col"><div class="row sb"><h2>Connect wallet</h2><button class="icon-btn" value="x" aria-label="Close">✕</button></div><p class="small">${errHtml(err)}</p></form>`;
    document.body.appendChild(d); d.addEventListener('close', () => d.remove()); d.showModal();
  }
});

async function renderStatus() {
  const c = route.chain, h = health(c), el = $('#net-status'); if (!el) return;
  const ok = h.best && !h.pinnedDown, any = h.list.some((e) => e.ok);
  const st = !h.at ? ['wait', 'Checking'] : ok ? ['live', 'Healthy'] : any ? ['wait', 'Degraded'] : ['bad', 'Offline'];
  const next = h.at ? Math.max(0, 60 - Math.round((Date.now() - h.at) / 1000)) : null;
  let bt = '';
  if (c.kind !== 'evm') try { bt = (await (c.kind === 'substrate' ? subBlockTime(c) : c.kind === 'qubit' ? qbBlockTime(c) : blockTime(c))).toFixed(1) + ' s'; } catch {} // Redbelly makes blocks only on demand: no meaningful average
  el.innerHTML = `<span class="dot ${st[0]}"></span><span class="ns-t"><b>${st[1]}</b></span>`;
  el.title = `${st[1]}${bt ? ` · average block ${bt}` : ''}${next !== null ? ` · next check in ${next}s` : ''}`;
}
setInterval(renderStatus, 1000);

function renderPill() {
  const c = route.chain, h = health(c), b = h.best, pill = $('#ep-pill');
  pill.href = `#/${c.id}/endpoints`;
  const manual = h.manual || pinnedKind(c, 'rpc') || pinnedKind(c, 'api');
  if (!h.at) { pill.innerHTML = '<span class="dot wait"></span>Connecting…'; return; }
  pill.innerHTML = b ? `<span class="dot live"></span><span class="ep-t" title="${esc(manual ? '' : 'Auto · ')}${esc(b.name)}">${manual ? esc(b.name) : 'Auto'}</span>${icon('m7 10 5 5 5-5', 14)}` : '<span class="dot bad"></span>No endpoint';
  pill.title = 'Endpoint in use (click to change)';
  if ($('#ep-pop')) openEpMenu(true);
}
function closeEpMenu() { $('#ep-pop')?.remove(); }
function openEpMenu(refresh) {
  const c = route.chain, h = health(c), want = pinned(c), split = pinnedKind(c, 'rpc') || pinnedKind(c, 'api');
  const list = h.list.length ? h.list : c.endpoints, idx = indexed(c);
  const host = (u) => { try { return new URL(u).host; } catch { return '—'; } };
  const mode = (id, title, sub, on) => `<button type="button" class="epm ${on ? 'on' : ''}" data-m="${esc(id)}"><span class="radio"></span><span><b>${esc(title)}</b><small>${esc(sub)}</small></span></button>`;
  const rpcE = h.list.find((e) => e.name === pinnedKind(c, 'rpc')) || h.best, apiE = h.list.find((e) => e.name === pinnedKind(c, 'api')) || h.best;
  const html = `<div class="row sb"><b>Endpoint</b><span class="small muted">Auto picks the best healthy one</span></div>
    <div class="epmodes">${mode('', 'Auto', idx ? 'our indexer, with failover' : 'ours when in sync, else the fastest', !want && !split)}${list.filter((e) => e.ok !== false || e.name === want).map((e) => mode(e.name, e.name, idx ? 'pin this source' : 'pin this RPC + API pair', want === e.name)).join('')}</div>
    ${!idx && h.best ? `<div class="grid-mini"><div class="mini"><small>RPC in use</small><b>${esc(rpcE?.name || '—')}</b><span class="m small muted">${esc(host(rpcE?.rpc))}</span></div><div class="mini"><small>API in use</small><b>${esc(apiE?.name || '—')}</b><span class="m small muted">${esc(host(apiE?.api))}</span></div></div>` : ''}
    <div class="ephealth"><div class="row sb small"><b>Provider health</b><span class="muted">${list.length} configured</span></div>
    ${list.map((e) => `<div class="eph"><span class="dot ${e.ok === undefined ? 'wait' : e.ok ? (e.synced !== false ? 'live' : 'wait') : 'bad'}"></span><span class="grow">${esc(e.name)}${e.ours ? ' <span class="chip">ours</span>' : ''}</span><span class="m small muted">${e.height ? '#' + fmt(e.height) : '—'}</span><span class="small muted">${e.ms ? e.ms + ' ms' : e.ok === false ? 'down' : ''}</span></div>`).join('')}</div>
    <div class="row sb"><a class="small" href="#/${c.id}/endpoints">Separate RPC / API & details →</a><button type="button" class="btn sm" id="epretry">Check again</button></div>`;
  let m = $('#ep-pop');
  if (refresh && !m) return;
  if (!m) { m = document.createElement('div'); m.id = 'ep-pop'; m.className = 'tpop ep'; $('#ep-pill').after(m); }
  m.innerHTML = html; placePop(m, $('#ep-pill'));
  m.querySelectorAll('[data-m]').forEach((x) => x.onclick = () => { unpinAll(c); if (x.dataset.m) pin(c, x.dataset.m); renderPill(); openEpMenu(true); });
  m.querySelector('#epretry').onclick = () => probe(c);
}
document.addEventListener('click', (e) => {
  if (e.target.closest('#ep-pill')) { e.preventDefault(); $('#ep-pop') ? closeEpMenu() : openEpMenu(); return; }
  if (!e.target.closest('#ep-pop')) closeEpMenu();
});
window.addEventListener('hashchange', () => { closeEpMenu(); closeWalletMenu(); });

onHealth((c) => { if (c === route.chain) renderPill(); if (route.page === 'endpoints' && c === route.chain) viewEndpoints(); });

/* ---------- views ---------- */
const main = () => $('#view');

async function viewOverview(ctx) {
  const c = route.chain;
  const IC = { h: 'M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7 12 12l8.7-5M12 22V12', t: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z', b: 'M6 11V7a6 6 0 0 1 12 0v4M5 11h14v10H5z', v: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zM9 12l2 2 4-4' };
  main().innerHTML = `
    <section class="hero">
      <div class="hero-l">${badge(c, 'xl')}<div class="hero-t"><div class="socs">${linksRow(c)}</div><span class="eyebrow">${c.network === 'mainnet' ? 'Mainnet' : 'Testnet'}</span><h1>${esc(c.name)}</h1>
        <p class="sub">${esc(c.about || 'Blocks, validators and governance, read live from public endpoints.')}</p></div></div>
      <div class="hero-r"><span class="livebadge"><span class="dot live"></span>Live</span><span class="hero-h" id="hh"><span class="sk"></span></span><span class="small muted">latest block</span>
        <div class="nextblk" aria-hidden="true"><span id="nb"></span></div><span class="small muted" id="nbt">&nbsp;</span></div>
    </section>
    ${c.coingecko ? '<div id="market"><div class="card pad muted">Loading market price…</div></div>' : ''}
    ${c.dex || c.statsUrls ? '<div id="gl1x"></div>' : ''}
    <div class="grid4" id="stats">${[['Block height', 'h'], ['Avg block time', 't'], ['Bonded ratio', 'b'], ['Active validators', 'v']].map(([l, k]) => stat(l, '<span class="sk"></span>', '&nbsp;', '', IC[k])).join('')}</div>
    <div id="ourval"></div>
    <div class="grid2">
      ${card(`<div class="sect"><h2>Latest blocks</h2></div><div class="tw"><table class="t"><thead><tr><th scope="col" style="width:24%">Height</th><th scope="col" style="width:46%">Proposer</th><th scope="col" style="width:10%" class="r">Txs</th><th scope="col" style="width:20%" class="r">Time</th></tr></thead><tbody id="blocks"><tr><td colspan="4" class="muted">Loading…</td></tr></tbody></table></div>`)}
      <div id="live">${card('<div class="pad muted">Loading signing data…</div>')}</div>
    </div>
    <div id="pg"></div>`;
  if (c.coingecko) marketCard(c, $('#market'));
  if (c.dex || c.statsUrls) gl1Extras(c, $('#gl1x'));
  liveness(c, $('#live'));
  paramsGrid(c, $('#pg'));
  let blocks = [];
  let lastH = 0;
  const vals = validators(c).catch(() => ({ byHex: new Map(), active: [] }));

  const block = (h) => getBlock(c, h);
  let fresh = new Set(), avgBt = 6;
  const heroTick = (b) => {
    const el = $('#hh'); if (!el) return;
    el.textContent = '#' + fmt(b.header.height);
    const nb = $('#nb'); nb.style.animation = 'none'; void nb.offsetWidth; nb.style.animation = `fillbar ${avgBt}s linear forwards`;
    $('#nbt').textContent = `next block in ~${avgBt.toFixed(1)} s`;
  };
  const row = (b, byHex) => {
    const v = byHex.get(b64hex(b.header.proposer_address));
    return `<tr class="${fresh.has(+b.header.height) ? 'new' : ''}"><td><a class="m" href="#/${c.id}/block/${b.header.height}">${fmt(b.header.height)}</a></td><td>${v ? `<a class="who" href="#/${c.id}/validator/${v.op}">${avatar(v.moniker, v.identity)}${esc(v.moniker)}</a>` : `<span class="m muted">${b64hex(b.header.proposer_address).slice(0, 12)}…</span>`}</td><td class="r">${(b.data.txs || []).length}</td><td class="r muted" data-t="${b.header.time}">${ago(b.header.time)}</td></tr>`;
  };

  async function tick(first) {
    if (!ctx.current()) return;
    try {
      const latest = await latestBlock(c);
      const h = +latest.header.height;
      const { byHex, active } = await vals;
      if (first) {
        const prev = await Promise.all([1, 2, 3, 4, 5, 6, 7].map((i) => block(h - i).catch(() => null)));
        blocks = [latest, ...prev.filter(Boolean)];
        const old = await block(h - 100).catch(() => null);
        const bt = old ? (new Date(latest.header.time) - new Date(old.header.time)) / 100000 : null;
        if (bt) avgBt = bt;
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
          stat('Block height', `<span id="hgt">${fmt(h)}</span>`, bt ? `+1 every ~${bt.toFixed(1)} s` : '&nbsp;', '', IC.h),
          stat('Avg block time', bt ? bt.toFixed(2) + ' s' : '—', 'last 100 blocks', '', IC.t),
          stat('Bonded ratio', ratio ? ratio.toFixed(1) + '%' : '—', bonded ? `${short(bonded)} ${c.symbol} staked` : '&nbsp;', ratio ? bar(ratio) : '', IC.b),
          stat('Active validators', fmt(active.length), maxv ? `of ${maxv} slots` : 'bonded', '', IC.v),
        ].join('');

        if (c.ourValoper) {
          const v = await api(c, `/cosmos/staking/v1beta1/validators/${c.ourValoper}`).catch(() => null);
          if (v?.validator) {
            const x = v.validator, vp = amount(c, x.tokens), share = bonded ? (vp / bonded) * 100 : null;
            const ok = x.status === 'BOND_STATUS_BONDED' && !x.jailed;
            $('#ourval').innerHTML = `<a class="card ourv" href="#/${c.id}/validator/${c.ourValoper}"><span class="av big pic own" style="background-image:url(assets/avatar.png)" aria-hidden="true"></span>
              <span class="grow"><b>Vicky_Pulsican</b><small>${ok ? 'Bonded · signing' : esc(x.status.replace('BOND_STATUS_', '')) + (x.jailed ? ' · jailed' : '')} · ${short(vp)} ${c.symbol}${share ? ` · ${share.toFixed(2)}% voting power` : ''} · commission ${(parseFloat(x.commission.commission_rates.rate) * 100).toFixed(0)}%</small></span>
              <span class="chip ${ok ? '' : 'warn'}">${ok ? 'Active' : 'Check'}</span></a>`;
          }
        }
      } else if (h > lastH) {
        const add = [latest];
        for (let i = h - 1; i > lastH && add.length < 4; i--) add.push(await block(i).catch(() => null));
        fresh = new Set(add.filter(Boolean).map((b) => +b.header.height));
        const seen = new Set();
        blocks = [...add.filter(Boolean), ...blocks].filter((b) => !seen.has(b.header.height) && seen.add(b.header.height)).sort((a, b) => b.header.height - a.header.height).slice(0, 8);
        const el = $('#hgt'); if (el) el.textContent = fmt(h);
      }
      if (h !== lastH) heroTick(latest);
      lastH = h;
      $('#blocks').innerHTML = blocks.map((b) => row(b, byHex)).join('');
      fillAvatars($('#blocks'));
    } catch (e) {
      if (first) main().insertAdjacentHTML('beforeend', errBox(e));
    }
  }
  await tick(true);
  ctx.every(6000, () => tick(false));
}

function viewEndpoints() {
  const c = route.chain, h = health(c), want = pinned(c), wRpc = pinnedKind(c, 'rpc'), wApi = pinnedKind(c, 'api');
  if (indexed(c)) {
    const host = (u) => { try { return new URL(u).host; } catch { return '—'; } };
    main().innerHTML = `<div class="head"><div><h1>Endpoints</h1><p class="sub">${esc(c.name)} data in this explorer comes from our indexer, which reads our own archive node. The node itself is not public.</p></div><div class="row"><button type="button" class="btn" id="reprobe">Check again</button></div></div>
      ${card(`<div class="tw"><table class="t wide"><thead><tr><th scope="col" style="width:30%">Source</th><th scope="col" style="width:30%">Indexer API</th><th scope="col" style="width:16%">Status</th><th scope="col" style="width:14%" class="r">Height</th><th scope="col" style="width:10%" class="r">Latency</th></tr></thead><tbody>
      ${(h.list.length ? h.list : c.endpoints).map((e) => `<tr><td><b>${esc(e.name)}</b>${e.ours ? ' <span class="chip">ours</span>' : ''}</td><td class="m muted small">${esc(host(e.idx))}</td><td>${e.ok === undefined ? '<span class="muted">checking…</span>' : e.ok ? '<span class="ok">● live</span>' : `<span class="bad">● down</span><br><small class="muted">${esc(e.error || '')}</small>`}</td><td class="r m">${e.height ? fmt(e.height) : '—'}</td><td class="r">${e.ms ? e.ms + ' ms' : '—'}</td></tr>`).join('')}</tbody></table></div>`)}`;
    $('#reprobe').onclick = () => probe(c);
    return;
  }
  const anyPin = want || wRpc || wApi;
  const host = (u) => { try { const x = new URL(u); return x.host + x.pathname.replace(/\/$/, ''); } catch { return '—'; } };
  const inUse = (e, kind) => (kind === 'rpc' ? wRpc : wApi) ? (kind === 'rpc' ? wRpc : wApi) === e.name : h.best === e;
  const btn = (e, kind, label) => !e[kind] ? '<span class="muted small">—</span>'
    : (kind === 'rpc' ? wRpc : wApi) === e.name ? `<span class="chip">${label} ✓</span>`
    : `<button type="button" class="btn sm" data-k="${kind}" data-n="${esc(e.name)}" ${e.ok === false ? 'disabled' : ''}>${label}</button>`;
  const rows = (h.list.length ? h.list : c.endpoints).map((e) => `<tr class="${h.best === e ? 'mine' : ''}">
    <td><b>${esc(e.name)}</b>${e.ours ? ' <span class="chip">ours</span>' : ''}${h.best === e ? ` <span class="chip blue">in use${h.manual ? ' · chosen' : ''}</span>` : ''}</td>
    <td class="m muted small">${e.rpc ? `<span class="${inUse(e, 'rpc') ? 'epuse' : ''}">${esc(host(e.rpc))}</span>` : '—'}</td>
    <td class="m muted small">${e.api ? `<span class="${inUse(e, 'api') ? 'epuse' : ''}">${esc(host(e.api))}</span>` : '—'}</td>
    <td>${e.ok === undefined ? '<span class="muted">checking…</span>' : e.ok ? (e.synced ? '<span class="ok">● in sync</span>' : '<span class="warn">● behind</span>') : `<span class="bad">● down</span><br><small class="muted">${esc(e.error || '')}</small>`}</td>
    <td class="r m">${e.height ? fmt(e.height) : '—'}</td><td class="r">${e.lag ?? '—'}</td><td class="r">${e.ms ? e.ms + ' ms' : '—'}</td>
    <td class="r"><span class="epbtns">${want === e.name ? '<span class="chip">Both ✓</span>' : `<button type="button" class="btn sm" data-pin="${esc(e.name)}" ${e.ok === false ? 'disabled' : ''}>Both</button>`}${btn(e, 'rpc', 'RPC')}${btn(e, 'api', 'API')}</span></td></tr>`).join('');
  const chosen = [want && `both: <b>${esc(want)}</b>`, wRpc && `RPC: <b>${esc(wRpc)}</b>`, wApi && `REST API: <b>${esc(wApi)}</b>`].filter(Boolean).join(' · ');
  main().innerHTML = `<div class="head"><div><h1>Endpoints</h1><p class="sub">Every ${esc(c.name)} endpoint this explorer can use. <b>Auto</b> picks ours when it is in sync, otherwise the fastest one that is. Choose one provider for both with <b>Both</b>, or pick the <b>RPC</b> and the <b>REST API</b> separately. Choices are kept in this browser, and Auto takes over if a choice stops answering.</p></div>
    <div class="row">${anyPin ? '<button type="button" class="btn pri" id="unpin">Back to Auto</button>' : '<span class="chip">Auto</span>'}<button type="button" class="btn" id="reprobe">Check again</button></div></div>
    ${anyPin ? card(`<div class="pad small">Your choice: ${chosen}</div>`) : ''}
    ${h.pinnedDown ? card(`<div class="pad err">Your chosen endpoint (${esc(want)}) is not answering, so Auto is in use until it is back.</div>`) : ''}
    ${card(`<div class="tw"><table class="t wide"><thead><tr><th scope="col" style="width:15%">Endpoint</th><th scope="col" style="width:16%">RPC</th><th scope="col" style="width:16%">REST API</th><th scope="col" style="width:11%">Status</th><th scope="col" style="width:9%" class="r">Height</th><th scope="col" style="width:5%" class="r">Lag</th><th scope="col" style="width:7%" class="r">Latency</th><th scope="col" style="width:21%" class="r">Use for</th></tr></thead><tbody>${rows}</tbody></table></div>`)}
    <p class="sub">${h.at ? 'Checked ' + ago(h.at) + ' · re-checked every minute.' : 'Checking…'} Health is measured on the ${c.blocksVia === 'rpc' ? 'RPC' : 'REST API'}; if a chosen ${c.blocksVia === 'rpc' ? 'REST API' : 'RPC'} fails, the next healthy one is used.</p>`;
  $('#reprobe').onclick = () => probe(c);
  const u = $('#unpin'); if (u) u.onclick = () => { unpinAll(c); viewEndpoints(); };
  main().querySelectorAll('[data-pin]').forEach((b) => b.onclick = () => { pin(c, b.dataset.pin); viewEndpoints(); });
  main().querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { pinKind(c, b.dataset.k, b.dataset.n); viewEndpoints(); });
}

function viewSoon() {
  const name = PAGES.find(([k]) => k === route.page)[1];
  main().innerHTML = `<div class="head"><div><h1>${name}</h1><p class="sub">${esc(route.chain.name)}</p></div></div>
    ${card(`<div class="pad soon">${icon(PAGES.find(([k]) => k === route.page)[2], 28)}<b>Coming in the next update</b><span class="muted">This page is being built. The overview and endpoint status already read live chain data.</span><a class="btn" href="#/${route.chain.id}/overview">Back to overview</a></div>`)}`;
}

// the watchlist panel goes under the hero of every overview, once the page has drawn itself
function withWatch(ctx, p) {
  const put = () => { if (!ctx.current() || $('#wpanel', ctx.main)) return; const h = ctx.main.querySelector('.hero'); const html = watchPanel(ctx.chain); if (h && html) h.insertAdjacentHTML('afterend', `<div id="wpanel">${html}</div>`); };
  requestAnimationFrame(put);
  return Promise.resolve(p).finally(put);
}

function go() {
  route = parse();
  renderShell();
  document.body.classList.remove('menu-open');
  main().focus({ preventScroll: true });
  window.scrollTo(0, 0);
  if (!health(route.chain).at) probe(route.chain);
  const r = route;
  const ctx = { chain: r.chain, main: main(), current: () => route === r,
    every: (ms, fn) => { const id = setInterval(() => { if (route !== r) return clearInterval(id); fn().catch(() => {}); }, ms); } };
  if (r.page === 'home') return viewHome(ctx);
  if (r.chain.kind === 'qubit') {
    if (r.sub === 'block') return qbBlock(ctx, r.arg);
    if (r.sub === 'tx') return qbTx(ctx, r.arg);
    if (r.sub === 'account' || r.sub === 'validator' || r.sub === 'address') return qbAccount(ctx, r.arg);
    return ({ overview: () => withWatch(ctx, qbOverview(ctx, badge(r.chain, 'xl'))), blocks: () => qbBlocks(ctx), txs: () => qbTxs(ctx), validators: () => qbValidators(ctx), upgrades: () => qbUpgrades(ctx), endpoints: viewEndpoints }[r.page] || viewSoon)();
  }
  if (r.chain.kind === 'substrate') {
    if (r.sub === 'block') return subBlock(ctx, r.arg);
    if (r.sub === 'tx') return subExtrinsic(ctx, r.arg);
    if (r.sub === 'account' || r.sub === 'validator') return subAccount(ctx, r.arg);
    if (r.sub === 'evm') return subEvm(ctx, r.arg);
    return ({ overview: () => withWatch(ctx, subOverview(ctx, badge(r.chain, 'xl'))), blocks: () => subBlocks(ctx), txs: () => subActivity(ctx), validators: () => subValidators(ctx), uptime: () => subUptime(ctx), rewards: () => subRewards(ctx), accounts: () => subAccounts(ctx), endpoints: viewEndpoints }[r.page] || viewSoon)();
  }
  if (r.chain.kind === 'evm') {
    if (r.sub === 'block') return evmBlock(ctx, r.arg);
    if (r.sub === 'tx') return evmTx(ctx, r.arg);
    if (r.sub === 'address') return evmAddress(ctx, r.arg);
    if (r.sub === 'token') return evmToken(ctx, r.arg);
    if (r.sub === 'node') return rbNode(ctx, r.arg);
    return ({ overview: () => withWatch(ctx, evmOverview(ctx, badge(r.chain, 'xl'))), blocks: () => evmBlocks(ctx), txs: () => evmTxs(ctx), tokens: () => evmTokens(ctx), nodes: () => rbNodes(ctx), endpoints: viewEndpoints }[r.page] || viewSoon)();
  }
  if (r.sub === 'validator') return viewValidator(ctx, r.arg);
  if (r.sub === 'block') return viewBlock(ctx, r.arg);
  if (r.sub === 'tx') return viewTx(ctx, r.arg);
  if (r.sub === 'account') return viewAccount(ctx, r.arg);
  if (r.sub === 'proposal') return viewProposal(ctx, r.arg);
  ({ overview: () => withWatch(ctx, viewOverview(ctx)), endpoints: viewEndpoints, validators: () => viewValidators(ctx), blocks: () => viewBlocks(ctx), txs: () => viewTxs(ctx), governance: () => viewGov(ctx), upgrades: () => viewUpgrades(ctx), uptime: () => viewUptime(ctx) }[r.page] || viewSoon)();
}

/* ---------- controls ---------- */
$('#chain-btn').onclick = (e) => { const open = $('#chain-pop').toggleAttribute('hidden') === false; e.currentTarget.setAttribute('aria-expanded', open); };
document.addEventListener('click', (e) => { if (!e.target.closest('.picker')) { $('#chain-pop').hidden = true; $('#chain-btn').setAttribute('aria-expanded', 'false'); } });
// picking a chain (or any route change) closes the chain menu
const closePicker = () => { $('#chain-pop').hidden = true; $('#chain-btn').setAttribute('aria-expanded', 'false'); };
$('#chain-list').addEventListener('click', (e) => { if (e.target.closest('a')) closePicker(); });
window.addEventListener('hashchange', closePicker);
$('#menu-btn').onclick = () => document.body.classList.toggle('menu-open');
$('#theme-btn').onclick = () => {
  const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('vp-theme', t); } catch {}
};
const say = (t) => { $('#search-msg').textContent = t; setTimeout(() => ($('#search-msg').textContent = ''), 4000); };
$('#search').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('#q').value.trim(), c = route.chain;
  if (!q) return;
  if (c.kind === 'qubit') {
    const go2 = (h) => { location.hash = h; $('#q').value = ''; };
    if (/^\d+$/.test(q)) return go2(`#/${c.id}/block/${q}`);
    if (/^(0x)?[0-9a-fA-F]{64}$/.test(q)) return go2(`#/${c.id}/tx/${q.replace(/^0x/, '').toLowerCase()}`);
    if (/^0x[0-9a-fA-F]{40}$/.test(q)) return go2(`#/${c.id}/account/${q.toLowerCase()}`);
    try { const v = (await idx(c, '/v1/validators')).validators.find((x) => (x.name || '').toLowerCase().includes(q.toLowerCase()) || x.id.startsWith(q.toLowerCase())); if (v) return go2(`#/${c.id}/account/${v.address}`); } catch {}
    say('Type a block number, a transaction hash, a 0x address or a validator name or id.');
    return;
  }
  if (c.kind === 'substrate') {
    const go2 = (h) => { location.hash = h; $('#q').value = ''; };
    if (/^\d+$/.test(q)) return go2(`#/${c.id}/block/${q}`);
    if (/^\d+-\d+$/.test(q) || /^0x[0-9a-fA-F]{64}$/.test(q)) return go2(`#/${c.id}/tx/${q.toLowerCase()}`);
    if (/^[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(q)) return go2(`#/${c.id}/account/${q}`);
    if (/^0x[0-9a-fA-F]{40}$/.test(q)) return go2(`#/${c.id}/evm/${q.toLowerCase()}`);
    const hit = (await subFind(c, q))[0];
    if (hit) return go2(`#/${c.id}/account/${hit.a}`);
    say('Type a block number, an extrinsic (block-index), an account, a 0x EVM address or a validator name.');
    return;
  }
  if (c.kind === 'evm') {
    const go2 = (h) => { location.hash = h; $('#q').value = ''; };
    if (/^\d+$/.test(q)) return go2(`#/${c.id}/block/${q}`);
    if (/^0x[0-9a-fA-F]{40}$/.test(q)) return go2(`#/${c.id}/address/${q.toLowerCase()}`);
    if (/^(0x)?[0-9a-fA-F]{64}$/.test(q)) return go2(`#/${c.id}/tx/0x${q.replace(/^0x/, '').toLowerCase()}`);
    say(c.nodes ? 'Type a block number, a 0x address or hash, a node hostname or a token symbol.' : 'Type a block number, a 0x address or a 0x transaction hash.');
    return;
  }
  if (q.startsWith(c.prefix + 'valoper1')) { location.hash = `#/${c.id}/validator/${q}`; return; }
  if (c.keplr?.coinType === 60 && /^0x[0-9a-fA-F]{40}$/.test(q)) { location.hash = `#/${c.id}/account/${b32(c.prefix, hexToBytes(q.slice(2)))}`; $('#q').value = ''; return; }
  if (/^\d+$/.test(q)) { location.hash = `#/${c.id}/block/${q}`; $('#q').value = ''; return; }
  if (q.startsWith(c.prefix + '1') && !q.startsWith(c.prefix + 'valoper')) { location.hash = `#/${c.id}/account/${q}`; $('#q').value = ''; return; }
  if (/^(0x)?[0-9A-Fa-f]{64}$/.test(q)) { location.hash = `#/${c.id}/tx/${q.replace(/^0x/, '').toUpperCase()}`; $('#q').value = ''; return; }
  try {
    const { all } = await validators(c);
    const hit = all.find((v) => v.moniker.toLowerCase() === q.toLowerCase()) || all.find((v) => v.moniker.toLowerCase().includes(q.toLowerCase()));
    if (hit) { location.hash = `#/${c.id}/validator/${hit.op}`; $('#q').value = ''; return; }
  } catch {}
  say('No block, transaction, address or validator matches that.');
};
// --- search suggestions: validators, chains, pages, and what the typed text looks like ---
(function suggest() {
  const q = $('#q'), form = $('#search');
  const box = document.createElement('div'); box.className = 'sugg'; box.id = 'sugg'; box.setAttribute('role', 'listbox'); box.hidden = true;
  form.appendChild(box); q.setAttribute('aria-controls', 'sugg'); q.setAttribute('aria-autocomplete', 'list');
  let items = [], sel = -1, seq = 0;
  const close = () => { box.hidden = true; sel = -1; };
  const go2 = (it) => { if (!it) return; close(); q.value = ''; q.blur(); location.hash = it.href; };
  const render = () => {
    if (!items.length) { close(); return; }
    let lastGroup = '';
    box.innerHTML = items.map((it, i) => {
      const head = it.group !== lastGroup ? `<div class="sg-h">${esc(it.group)}</div>` : ''; lastGroup = it.group;
      return `${head}<a class="sg${i === sel ? ' on' : ''}" role="option" data-i="${i}" href="${it.href}">${it.ico || ''}<span class="sg-t">${it.html}</span>${it.meta ? `<small>${it.meta}</small>` : ''}</a>`;
    }).join('');
    box.hidden = false; fillAvatars(box);
  };
  const build = async () => {
    const t = q.value.trim(), c = route.chain, my = ++seq, low = t.toLowerCase(), out = [];
    if (!t) { close(); return; }
    if (/^\d+$/.test(t)) out.push({ group: 'Go to', href: `#/${c.id}/block/${t}`, html: `Block <b>#${fmt(+t)}</b>`, meta: c.name, ico: icon('M21 16V8l-9-5-9 5v8l9 5 9-5z', 16) });
    const evm = indexed(c);
    if (evm && /^0x[0-9A-Fa-f]{40}$/.test(t)) out.push({ group: 'Go to', href: c.kind === 'substrate' ? `#/${c.id}/evm/${t.toLowerCase()}` : `#/${c.id}/address/${t.toLowerCase()}`, html: `${c.kind === 'substrate' ? 'EVM address' : 'Address'} <b>${esc(t.slice(0, 12))}…</b>`, meta: c.name, ico: icon('M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10', 16) });
    if (/^(0x)?[0-9A-Fa-f]{64}$/.test(t)) out.push({ group: 'Go to', href: evm ? `#/${c.id}/tx/0x${t.replace(/^0x/, '').toLowerCase()}` : `#/${c.id}/tx/${t.replace(/^0x/, '').toUpperCase()}`, html: `Transaction <b>${esc(t.slice(0, 10))}…</b>`, meta: c.name, ico: icon('M7 7h13l-3-3M17 17H4l3 3', 16) });
    if (!evm && c.keplr?.coinType === 60 && /^0x[0-9A-Fa-f]{40}$/.test(t)) { const b = b32(c.prefix, hexToBytes(t.slice(2))); out.push({ group: 'Go to', href: `#/${c.id}/account/${b}`, html: `Account <b>${esc(b.slice(0, 16))}…</b> <span class="muted">from ${esc(t.slice(0, 8))}…</span>`, meta: 'EVM → Cosmos', ico: icon('M7 7h13l-3-3M17 17H4l3 3', 16) }); }
    if (c.kind === 'substrate' && /^[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(t)) out.push({ group: 'Go to', href: `#/${c.id}/account/${t}`, html: `Account <b>${esc(t.slice(0, 14))}…</b>`, meta: c.name, ico: icon('M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10', 16) });
    if (!evm && t.startsWith(c.prefix + 'valoper1')) out.push({ group: 'Go to', href: `#/${c.id}/validator/${t}`, html: `Validator <b>${esc(t.slice(0, 18))}…</b>`, meta: c.name, ico: icon('M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z', 16) });
    else if (!evm && t.startsWith(c.prefix + '1')) out.push({ group: 'Go to', href: `#/${c.id}/account/${t}`, html: `Account <b>${esc(t.slice(0, 16))}…</b>`, meta: c.name, ico: icon('M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10', 16) });
    CHAINS.filter((x) => x.name.toLowerCase().includes(low) || x.short?.toLowerCase().includes(low) || x.id.includes(low)).slice(0, 3)
      .forEach((x) => out.push({ group: 'Networks', href: `#/${x.id}/overview`, html: `<b>${esc(x.name)}</b>`, meta: x.network === 'mainnet' ? 'Mainnet' : 'Testnet', ico: `<img class="sg-logo" src="${x.logo}" alt="">` }));
    pagesOf(c).filter(([, n]) => n.toLowerCase().startsWith(low)).slice(0, 2)
      .forEach(([k, n, d]) => out.push({ group: 'Pages', href: `#/${c.id}/${k}`, html: `${esc(n)}`, meta: c.name, ico: icon(d, 16) }));
    items = out; sel = items.length ? 0 : -1; render();
    if (c.kind === 'substrate' && t.length >= 2 && !/^\d+(-\d+)?$/.test(t) && !/^0x/i.test(t)) {
      try {
        const vs = (await subFind(c, t)).slice(0, 7);
        if (my !== seq) return;
        items = [...vs.map((v) => ({ group: `Validators · ${c.name}`, href: `#/${c.id}/account/${v.a}`, html: v.n ? `<b>${esc(v.n)}</b>` : `<b class="m">${esc(v.a.slice(0, 14))}…</b>`,
          meta: v.inSet ? 'in the set' : 'not in the set now', ico: v.n ? avatar(v.n, '', 'sm') : icon('M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z', 16) })), ...out];
        sel = items.length ? 0 : -1; render();
      } catch {}
      return;
    }
    if (evm && t.length >= 2 && !/^\d+$/.test(t) && !/^0x[0-9a-f]{20,}$/i.test(t)) {
      try {
        const [nd, tk] = await Promise.all([c.nodes ? (c._nodesP ||= idx(c, '/v1/nodes').catch((e) => { c._nodesP = null; throw e; })) : null, (c._tokP ||= idx(c, '/v1/tokens?limit=200').catch(() => ({ tokens: [] })))]);
        if (my !== seq) return;
        const n0 = low.replace(/^#/, '');
        const ns = nd ? [...nd.nodes, ...(nd.jailed || [])].filter((n) => (n.host || '').toLowerCase().includes(low) || String(n.id) === n0)
          .sort((a, b) => ((b.host || '').toLowerCase().startsWith(low) - (a.host || '').toLowerCase().startsWith(low)) || (a.id ?? 1e9) - (b.id ?? 1e9)).slice(0, 6) : [];
        const ts = (tk.tokens || []).filter((x) => (x.symbol || '').toLowerCase().includes(low) || (x.name || '').toLowerCase().includes(low)).slice(0, 4);
        const tag = { 'vickyrbnt.online': 'Vicky_Pulsican' };
        items = [...ns.map((n) => ({ group: `Nodes · ${c.name}`, href: `#/${c.id}/node/${n.address}`,
          html: `<b>${esc(n.host)}</b>${tag[n.host] ? ` <span class="you">${tag[n.host]}</span>` : ''}`, meta: `#${n.id} · ${n.role === 'governor' ? 'Governor' : n.role === 'jailed' ? 'Jailed' : 'Candidate'}`,
          ico: tag[n.host] ? avatar(tag[n.host], '', 'sm') : icon('M4 5h16v5H4zM4 14h16v5H4z', 16) })),
          ...ts.map((x) => ({ group: `Tokens · ${c.name}`, href: `#/${c.id}/token/${x.a}`, html: `<b>${esc(x.symbol || '?')}</b> <span class="muted">${esc(x.name || '')}</span>`, meta: `${fmt(x.xfers)} transfers`, ico: icon('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 16) })), ...out];
        sel = items.length ? 0 : -1; render();
      } catch {}
      return;
    }
    if (evm || t.length < 2 || /^\d+$/.test(t)) return;
    try {
      const { all } = await validators(c);
      if (my !== seq) return;
      const vs = all.filter((v) => v.moniker.toLowerCase().includes(low) || v.op === t)
        .sort((a, b) => (b.moniker.toLowerCase().startsWith(low) - a.moniker.toLowerCase().startsWith(low)) || (a.rank || 999) - (b.rank || 999)).slice(0, 6);
      items = [...vs.map((v) => ({ group: `Validators · ${c.name}`, href: `#/${c.id}/validator/${v.op}`,
        html: `<b>${esc(v.moniker)}</b>`, meta: v.status === 'BOND_STATUS_BONDED' ? (v.jailed ? 'jailed' : `#${v.rank} · ${short(v.tokens)} ${esc(c.symbol)}`) : (v.jailed ? 'jailed' : 'inactive'),
        ico: avatar(v.moniker, v.identity, 'sm') })), ...out];
      sel = 0; render();
    } catch {}
  };
  let tmr;
  q.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(build, 120); });
  q.addEventListener('focus', () => { if (q.value.trim()) build(); });
  q.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % items.length; render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; render(); }
    else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); go2(items[sel]); }
    else if (e.key === 'Escape') close();
  });
  box.addEventListener('mousedown', (e) => { const a = e.target.closest('.sg'); if (a) { e.preventDefault(); go2(items[+a.dataset.i]); } });
  document.addEventListener('click', (e) => { if (!form.contains(e.target)) close(); });
  window.addEventListener('hashchange', close);
})();
document.addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('#q').focus(); } });
setInterval(() => document.querySelectorAll('[data-t]').forEach((el) => (el.textContent = ago(el.dataset.t))), 1000);
window.addEventListener('hashchange', go);
// card spotlight: a soft light follows the pointer over cards
document.addEventListener('pointermove', (e) => {
  const el = e.target.closest?.('.card,.hero');
  if (!el) return;
  const r = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
}, { passive: true });
CHAINS.forEach((c) => probe(c));
setInterval(() => probe(route.chain), 60000);
go();
