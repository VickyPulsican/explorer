// Redbelly nodes: governors and candidates from the network's own registry (NetworkConfiguration),
// and a per-node card (stake, rewards, Redbelly-funded vesting, standing, readiness). Read-only, via our indexer API.
import { watchBtn, csvBtn, alertBtn } from './tools.js';
import { idx } from './net.js';
import { $, esc, fmt, card, avatar, bar } from './util.js';
import { units } from './evm.js';

const OURS = { 'vickyrbnt.online': 'Vicky_Pulsican' }; // only our own public node gets a name tag
const DAPP = 'https://node-ops.dapp.redbelly.network/';
const day = (t) => t ? new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const sh = (a) => a ? `${a.slice(0, 8)}…${a.slice(-4)}` : '—';
const rb = (w, d = 2) => units(w, 18, d);
const chip = (n) => n.role === 'governor' ? '<span class="nchip gov">Governor</span>' : n.role === 'jailed' ? '<span class="nchip bad">Jailed</span>' : n.role === 'tombstoned' ? '<span class="nchip bad">Tombstoned</span>' : '<span class="nchip cand">Candidate</span>';
const span = (t) => { const s = Math.max(0, Date.now() / 1000 - t), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600); return d ? `${d}d ${h}h` : `${h}h`; };

export async function rbNodes(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Nodes</h1><p class="sub">Every registered ${esc(c.name)} node, read live from the network's own registry contract.</p></div></div>
    <div id="nsum" class="grid4">${card('<div class="pad muted">Loading the registry…</div>')}</div>
    <section class="card nfind"><div class="pad row sb"><div><b>Check a node</b><p class="small muted">Paste a node address, or type a hostname, to open its stake, rewards, vesting and readiness card.</p></div>
      <form id="nf" class="rbform nfwrap" autocomplete="off"><input id="ni" class="m" placeholder="0x… node address or hostname" spellcheck="false" aria-label="Node address or hostname"><button class="btn primary" type="submit">Open</button></form></div></section>
    <div id="nearn"></div>
    <div class="utools"><div class="tabs" role="tablist" id="ntabs"></div>
      <label class="filter"><span class="sr">Filter</span><input id="nq" type="search" placeholder="Filter by hostname or #ID" autocomplete="off"></label></div>
    <div id="nlist"></div>`;
  let r;
  try { r = await idx(c, '/v1/nodes'); } catch { $('#nsum').innerHTML = card(`<div class="pad err">The node list is being read from the chain right now (it takes about 20 seconds after a restart). This page retries on its own.</div>`); setTimeout(() => { if (ctx.current()) rbNodes(ctx); }, 8000); return; }
  if (!ctx.current()) return;
  earn(ctx);
  const N = r.nodes, X = [...(r.jailed || []), ...(r.tombstoned || [])], LIM = r.paid_candidate_limit || 400;
  $('#nsum').innerHTML = [
    ['Governors', fmt(r.governors), 'seated in consensus now'],
    ['Candidates', fmt(r.candidates), `paid set up to ${fmt(r.paid_candidate_limit)}`],
    ['Put forward', fmt(r.authorized_total), 'authorized governors, seated or not'],
    ['Pay rule', r.pay_only_authorized ? 'On' : 'Not yet', r.pay_only_authorized ? 'only authorized candidates are paid' : 'from early 2027 only authorized candidates are paid'],
  ].map(([l, v, n]) => `<div class="card stat"><span class="lbl">${l}</span><span class="val">${v}</span><span class="note">${n}</span></div>`).join('');
  let tab = 'all';
  const cnt = { all: N.length, governor: N.filter((n) => n.role === 'governor').length, candidate: N.filter((n) => n.role === 'candidate').length, auth: N.filter((n) => n.authorized).length, jailed: (r.jailed || []).length, tombstoned: (r.tombstoned || []).length };
  $('#ntabs').innerHTML = [['all', 'All nodes'], ['governor', 'Governors'], ['candidate', 'Candidates'], ['auth', 'Put forward'], ['jailed', 'Jailed'], ...(cnt.tombstoned ? [['tombstoned', 'Tombstoned']] : [])]
    .map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === tab}" data-nt="${k}">${l} <span class="tcount">${fmt(cnt[k])}</span></button>`).join('');
  const row = (n) => {
    const tag = OURS[n.host];
    return `<tr class="${tag ? 'mine' : ''}" data-a="${n.address}"><td class="m muted">#${n.id ?? '—'}</td>
      <td><a class="nhost" href="#/${c.id}/node/${n.address}">${tag ? avatar(tag, '', 'sm') : `<span class="ndot ${n.role}"></span>`}<span><b>${esc(n.host || sh(n.address))}${tag ? ` <span class="you">${esc(tag)}</span>` : ''}</b></span></a></td>
      <td class="nw">${n.queue ? `<span class="rpill cand" title="Candidate · place ${n.queue} in the queue; the first ${LIM} are paid"><span>Candidate</span><em class="${n.queue <= LIM ? 'in' : ''}">#${n.queue}</em></span>` : chip(n)}</td><td class="c">${n.authorized ? '<span class="ok">✓</span>' : '<span class="muted">—</span>'}</td>
      <td class="c muted">${day(n.registered)}</td><td class="c muted">${n.role === 'jailed' ? `<span class="bad">jailed ${day(n.jailed_at)}</span><small> · ${n.jailings}× · free after ${day(n.jailed_at + n.days_to_serve * 86400)}</small>` : n.role === 'tombstoned' ? '<span class="bad">removed for good</span>' : n.role === 'governor' ? (n.last_governor ? `<span class="ok">since ${day(n.last_governor)}</span> <small>(${span(n.last_governor)})</small>` : '<span class="ok">now</span>') : n.last_governor ? day(n.last_governor) : 'never'}</td></tr>`;
  };
  let sk = 'id', dir = 1;
  const RO = { governor: 0, candidate: 1, jailed: 2, tombstoned: 3 };
  const SK = { id: (n) => n.id ?? 1e9, host: (n) => (n.host || '').toLowerCase(), role: (n) => (RO[n.role] ?? 9) * 1e4 + (n.queue || 0),
    auth: (n) => (n.authorized ? 1 : 0), reg: (n) => n.registered || 0, gov: (n) => n.role === 'jailed' ? n.jailed_at || 0 : n.last_governor || 0 };
  const draw = () => {
    const q = $('#nq').value.trim().toLowerCase();
    const L = (tab === 'jailed' || tab === 'tombstoned' ? X : N).filter((n) => (tab === 'all' || (tab === 'auth' ? n.authorized : n.role === tab)) && (!q || (n.host || '').toLowerCase().includes(q) || String(n.id) === q.replace('#', '') || n.address.includes(q)))
      .sort((a, b) => { const x = SK[sk](a), y = SK[sk](b); return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.id ?? 1e9) - (b.id ?? 1e9); });
    const th = (k, l, w, cls = '') => `<th scope="col" style="width:${w}" class="${cls}"><button type="button" class="sortb${sk === k ? ' on' : ''}" data-sk="${k}" aria-label="Sort by ${l}">${l}<i>${sk === k ? (dir > 0 ? '▲' : '▼') : '↕'}</i></button></th>`;
    $('#nlist').innerHTML = card(`<div class="pad row sb small muted"><span>${q ? `${fmt(L.length)} of ${fmt(cnt[tab])} match “${esc(q)}”` : `${fmt(L.length)} nodes`}</span>${csvBtn('redbelly-nodes-' + tab)}</div>` + (L.length ? `<div class="tw"><table class="t ntab"><thead><tr>${th('id', 'ID', '8%')}${th('host', 'Node', '34%')}${th('role', 'Role · queue', '15%')}${th('auth', 'Put forward', '11%', 'c')}${th('reg', 'Registered', '14%', 'c')}${th('gov', 'Governor / jail', '18%', 'c')}</tr></thead><tbody>${L.map(row).join('')}</tbody></table></div>`
      : '<div class="pad muted">No node matches.</div>'));
  };
  $('#nlist').addEventListener('click', (e) => { const b = e.target.closest('[data-sk]'); if (!b) return; const k = b.dataset.sk; dir = sk === k ? -dir : (k === 'auth' || k === 'gov' ? -1 : 1); sk = k; draw(); });
  ctx.main.querySelectorAll('[data-nt]').forEach((b) => b.onclick = () => { tab = b.dataset.nt; ctx.main.querySelectorAll('[data-nt]').forEach((x) => x.setAttribute('aria-selected', x === b)); draw(); });
  $('#nq').oninput = draw;
  $('#nf').onsubmit = (e) => {
    e.preventDefault();
    const v = $('#ni').value.trim().toLowerCase();
    const all = [...N, ...X], exact = /^0x[0-9a-f]{40}$/.test(v) ? v : all.find((n) => (n.host || '').toLowerCase() === v)?.address;
    if (exact) { location.hash = `#/${c.id}/node/${exact}`; return; }
    // not exact: show the matches in the list instead of guessing
    tab = 'all'; ctx.main.querySelectorAll('[data-nt]').forEach((x) => x.setAttribute('aria-selected', x.dataset.nt === 'all'));
    $('#nq').value = v; draw(); $('#nlist').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  // suggestions under the box, like the main search
  const box = document.createElement('div'); box.className = 'sugg nsugg'; box.hidden = true; $('#nf').appendChild(box);
  let hits = [], sel = 0;
  const show = () => {
    const v = $('#ni').value.trim().toLowerCase().replace(/^#/, '');
    if (!v) { box.hidden = true; return; }
    hits = [...N, ...X].filter((n) => (n.host || '').toLowerCase().includes(v) || String(n.id) === v || n.address.startsWith(v))
      .sort((a, b) => ((b.host || '').toLowerCase().startsWith(v) - (a.host || '').toLowerCase().startsWith(v)) || (a.id ?? 1e9) - (b.id ?? 1e9)).slice(0, 8);
    sel = 0;
    box.innerHTML = hits.length ? hits.map((n, i) => `<a class="sg${i === sel ? ' on' : ''}" data-i="${i}" href="#/${c.id}/node/${n.address}">${OURS[n.host] ? avatar(OURS[n.host], '', 'sm') : `<span class="ndot ${n.role}"></span>`}<span class="sg-t"><b>${esc(n.host)}</b>${OURS[n.host] ? ` <span class="you">${OURS[n.host]}</span>` : ''}</span><small>#${n.id} · ${n.role === 'governor' ? 'Governor' : n.role === 'jailed' ? 'Jailed' : 'Candidate'}</small></a>`).join('')
      : '<div class="sg-h">No registered node matches</div>';
    box.hidden = false;
  };
  const mark = () => box.querySelectorAll('.sg').forEach((a, i) => a.classList.toggle('on', i === sel));
  $('#ni').addEventListener('input', show);
  $('#ni').addEventListener('focus', show);
  $('#ni').addEventListener('keydown', (e) => {
    if (box.hidden || !hits.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % hits.length; mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + hits.length) % hits.length; mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); location.hash = `#/${c.id}/node/${hits[sel].address}`; }
    else if (e.key === 'Escape') box.hidden = true;
  });
  document.addEventListener('click', (e) => { if (!$('#nf')?.contains(e.target)) box.hidden = true; });
  draw();
}

export async function rbNode(ctx, a) {
  const c = ctx.chain;
  a = String(a).toLowerCase();
  ctx.main.innerHTML = card('<div class="pad muted">Reading the node from the registry, staking and withdraw contracts…</div>');
  let n;
  try { n = await idx(c, '/v1/node/' + a); }
  catch { ctx.main.innerHTML = card(`<div class="pad soon"><b>Not a registered node address</b><span class="muted m wrap">${esc(a)}</span><a class="btn" href="#/${c.id}/nodes">All nodes</a></div>`); return; }
  if (!ctx.current()) return;
  const tag = OURS[n.host], now = Date.now() / 1000;
  const bonus = BigInt(n.redbelly_bonus || '0'), stake = BigInt(n.stake || '0'), principal = BigInt(n.operator_principal || '0');
  const funded = bonus > 0n, rewards = funded && stake > bonus + principal ? stake - bonus - principal : null;
  const since = n.sponsored_since, cliff = since + 365 * 86400, full = since + 1825 * 86400;
  const vested = funded ? Math.max(0, Math.min(100, ((now - cliff) / (full - cliff)) * 100)) : 0;
  const ready = [
    ['Allowed to transact', n.allowed],
    ['Node identity key set', n.identity_set],
    ['BLS key set', n.bls_set],
    ['Put forward as a governor', n.authorized],
  ];
  const allReady = ready.every(([, ok]) => ok);
  const unlockIn = n.pending_unlock > now ? Math.ceil((n.pending_unlock - now) / 86400) : 0;
  ctx.main.innerHTML = `<section class="nhero"><div class="row">${tag ? avatar(tag, '', 'xl') : '<span class="nbadge">#' + n.id + '</span>'}<div>
      <span class="eyebrow">Node #${n.id}${tag ? ' · ' + esc(tag) : ''}</span><h1>${esc(n.host)}</h1>
      <p class="sub m wrap">${esc(n.address)}</p><div class="row">${chip(n)}${n.authorized ? '<span class="nchip ok">Put forward</span>' : ''}${n.exit ? '<span class="nchip bad">Exiting</span>' : ''}</div></div></div>
      <div class="row hbtns">${watchBtn(c.id, 'node/' + n.address, n.host, 'Node #' + n.id)}${alertBtn('rb', n.address)}<a class="btn" href="${DAPP}" target="_blank" rel="noopener">Open Node Operator dApp ↗</a></div></section>
    <div class="grid2 ngrid">
      ${card(`<div class="sect"><h2>Stake & rewards</h2></div><div class="pad">
        <div class="nbig"><b>${rb(n.stake)}</b><span>RBNT staked</span></div>
        ${rewards != null ? `<div class="nrew"><span>Rewards &amp; own deposits</span><b class="ok">+${rb(rewards.toString())} RBNT</b></div>` : ''}
        <div class="kvs">
          <div class="kv"><span>Withdrawable now</span><b>${rb(n.withdrawable)} RBNT</b></div>
          <div class="kv"><span>Queued withdrawal</span><b>${BigInt(n.pending_withdrawal || '0') > 0n ? `${rb(n.pending_withdrawal)} RBNT · ${unlockIn ? `claimable in ${unlockIn} d` : '<span class="ok">claimable now</span>'}` : 'None'}</b></div>
          ${BigInt(n.owed || '0') > 0n ? `<div class="kv"><span>Credited payment to collect</span><b class="ok">${rb(n.owed)} RBNT · use “Collect credited payment”</b></div>` : ''}
          <div class="kv"><span>Counted for rewards</span><b>${rb(n.min_stake, 0)} – ${rb(n.max_stake, 0)} RBNT</b></div>
          <div class="kv"><span>Withdraws to</span><b>${n.withdraw_address === '0x13358157f9405af7e0667f161b65485262796c1a' ? 'Redbelly withdraw contract' : `<span class="m">${sh(n.withdraw_address)}</span>`}</b></div>
        </div>
        <p class="small muted">Since 15 Dec 2026 rewards are added to the stake about every 5 minutes. Withdraw in the dApp; it can be claimed after the cool-off (7 days).</p></div>`)}
      ${funded ? card(`<div class="sect"><h2>Redbelly-funded stake</h2></div><div class="pad">
        <div class="kvs">
          <div class="kv"><span>Redbelly's stake</span><b>${rb(n.redbelly_bonus, 0)} RBNT</b></div>
          <div class="kv"><span>Sponsored since</span><b>${day(since)}</b></div>
          <div class="kv"><span>Cliff (vesting starts)</span><b>${now >= cliff ? '<span class="ok">Reached</span> · ' : ''}${day(cliff)}</b></div>
          <div class="kv"><span>Fully vested</span><b>${day(full)}</b></div>
        </div>
        <div class="vest"><div class="row sb small"><span>Vested by time</span><b>${vested.toFixed(1)}%</b></div>${bar(vested, '#2dd4bf')}</div>
        <div class="exitsplit"><div><small>To this node on exit</small><b class="ok">${rb(n.exit_to_node, 0)}</b></div><div><small>To treasury on exit</small><b>${rb(n.exit_to_treasury, 0)}</b></div></div>
        <p class="small muted">Nothing vests in the first year, then daily over four years. Days in jail do not count and move both dates later; the exit amounts above come straight from the withdraw contract.</p></div>`)
      : card(`<div class="sect"><h2>Funding</h2></div><div class="pad muted">This node is self-funded: everything above the minimum stake can be withdrawn.</div>`)}
    </div>
    <div class="grid2 ngrid">
      ${card(`<div class="sect row sb"><h2>Ready for early 2027</h2>${allReady ? '<span class="nchip ok">All set</span>' : '<span class="nchip warn">Action needed</span>'}</div><div class="pad">
        <ul class="ready">${ready.map(([l, ok]) => `<li class="${ok ? 'ok' : 'no'}"><i>${ok ? '✓' : '!'}</i>${l}</li>`).join('')}</ul><p class="small muted" style="margin-top:10px">Since Coogee a governor signs superblocks with its BLS key: the node's service also needs <code>--bls.privKeyFile</code> pointing to the key that matches the one registered here. Without it the node signs nothing. <a href="https://vicky-pulsican.gitbook.io/vicky_pulsican-docs/" target="_blank" rel="noopener">How to check ↗</a></p>
        <p class="small muted">From early 2027 only candidates that are put forward as governors are paid${n.pay_only_authorized ? ' (this rule is on now)' : ''}. Set the keys and put the node forward on the dApp's Governance page.</p></div>`)}
      ${card(`<div class="sect"><h2>Standing</h2></div><div class="pad"><div class="kvs">
        <div class="kv"><span>Role</span><b>${n.role === 'governor' ? 'Governor (in consensus)' : n.role === 'candidate' ? 'Candidate' : esc(n.role)}</b></div>
        <div class="kv"><span>Faulty downgrades</span><b class="${n.faulty_downgrades ? 'warnt' : ''}">${n.faulty_downgrades} of 5 before jail</b></div>
        <div class="kv"><span>Jailings</span><b class="${n.jailings ? 'bad' : ''}">${n.jailings} of 5 before tombstone</b></div>
        ${n.role === 'governor' ? `<div class="kv"><span>Governor since</span><b class="ok">${n.last_governor ? `${day(n.last_governor)} · ${span(n.last_governor)}` : 'now'}</b></div>` : `<div class="kv"><span>Last a governor</span><b>${n.last_governor ? `${day(n.last_governor)} (${span(n.last_governor)} ago)` : 'Never'}</b></div>`}
        ${n.queue ? `<div class="kv"><span>Candidate queue</span><b>#${n.queue} of ${n.queue_size} · ${n.queue <= (n.paid_candidate_limit || 400) ? '<span class="ok">inside the paid set</span>' : '<span class="warnt">outside the paid set</span>'}</b></div>` : ''}
        <div class="kv"><span>Seat rotation</span><b>random draw each reconfiguration round</b></div>
        <div class="kv"><span>Registered</span><b>${day(n.registered)}</b></div>
        <div class="kv"><span>Voting address</span><b class="m">${sh(n.signer)}</b></div>
      </div></div>`)}
    </div>`;
}


// ---- What nodes really earn, and what more stake would bring (measured: the stake grows by the rewards every few minutes)
const r2 = (x, d = 2) => x == null ? '—' : Number(x).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: x < 10 ? Math.min(d, 2) : 0 });
function estimate(E, role, stake) {
  const cap = Math.min(Math.max(stake, 100000), E.max_counted || 1e6);
  const pts = (r) => E.nodes.filter((n) => n.role === r && n.per_day > 0).map((n) => [Math.min(n.stake, E.max_counted || 1e6), n.per_day]);
  let P = pts(role), f = 1;
  if (P.length < 3) { P = pts(role === 'governor' ? 'candidate' : 'governor'); f = role === 'governor' ? 2 : 0.5; } // governors get twice a candidate's share
  if (!P.length) return null;
  const near = P.map(([s, v]) => [Math.abs(s - cap), v]).sort((a, b) => a[0] - b[0]).slice(0, 6);
  const w = near.map(([d]) => 1 / (d + 8000)), tot = w.reduce((a, b) => a + b, 0);
  return { day: near.reduce((a, [, v], i) => a + v * w[i], 0) / tot * f, n: P.length, capped: stake > (E.max_counted || 1e6) };
}
async function earn(ctx) {
  const c = ctx.chain, el = $('#nearn'); if (!el) return;
  let E; try { E = await idx(c, '/v1/nodes/earnings'); } catch { return; }
  if (!ctx.current() || !E) return;
  if ((E.hours || 0) < 6) {
    el.innerHTML = card(`<div class="sect"><h2>Stake &amp; earnings</h2></div><div class="pad muted">Measuring what every node really earns: the stake of all nodes is recorded every 30 minutes and its growth is the income. ${E.hours ? `Collecting for ${r2(E.hours, 1)} h` : 'Started'}: first numbers after about 6 hours, a fuller picture after 1–2 days.</div>`);
    return;
  }
  const base = E.baseline || {}, b0 = base.candidate_100k;
  const L = E.nodes.filter((n) => n.per_day != null).sort((a, b) => b.per_day - a.per_day);
  const extra = L.filter((n) => n.self_funded && n.stake > 110000);
  const row = (n) => { const tag = OURS[n.host];
    return `<tr${tag ? ' class="mine"' : ''}><td><a class="nhost" href="#/${c.id}/node/${n.address}"><span class="ndot ${n.role}"></span><span><b>${esc(n.host || sh(n.address))}${tag ? ` <span class="you">${esc(tag)}</span>` : ''}</b></span></a></td>
      <td>${chip(n)}</td><td class="r m">${r2(n.stake, 0)}</td><td class="r m">${n.stake > 100000 ? '+' + r2(n.stake - 100000, 0) : '—'}${n.self_funded ? '' : ' <small class="muted" title="Part of this stake was funded by Redbelly">RB</small>'}</td>
      <td class="r m"><b>${r2(n.per_day, 2)}</b></td><td class="r m">${b0 ? `<span class="${n.per_day >= b0 * 1.05 ? 'ok' : 'muted'}">${n.per_day >= b0 ? '+' : ''}${r2((n.per_day / b0 - 1) * 100, 0)}%</span>` : '—'}</td></tr>`; };
  el.innerHTML = card(`<div class="sect"><h2>Stake &amp; earnings</h2><span class="muted small">measured from the chain over the last ${r2(Math.min(E.hours, 168), 0)} h · RBNT per day</span></div>
    <div class="grid4 pad" style="padding-bottom:0">
      <div class="card stat"><span class="lbl">Candidate · 100k</span><span class="val">${r2(b0)}</span><span class="note">RBNT a day, the normal stake</span></div>
      <div class="card stat"><span class="lbl">Governor · 100k</span><span class="val">${r2(base.governor_100k)}</span><span class="note">RBNT a day ${base.governor_100k && b0 ? `· ${r2(base.governor_100k / b0, 1)}× a candidate` : ''}</span></div>
      <div class="card stat"><span class="lbl">Extra stake, own money</span><span class="val">${fmt(extra.length)}</span><span class="note">nodes above 110k, not Redbelly-funded</span></div>
      <div class="card stat"><span class="lbl">Counted up to</span><span class="val">${r2((E.max_counted || 1e6) / 1e6, 1)}M</span><span class="note">RBNT; stake above this earns nothing more</span></div></div>
    <div class="pad"><div class="calc"><b>What would I earn?</b>
      <div class="seg" id="crole"><button type="button" data-r="candidate" class="on">Candidate</button><button type="button" data-r="governor">Governor</button></div>
      <label class="small muted">Stake <input id="cst" type="range" min="100000" max="1200000" step="10000" value="400000"></label><b id="cstv" class="m"></b>
      <div id="cout" class="cout"></div></div></div>
    <div class="tw"><table class="t"><thead><tr><th>Node</th><th>Role</th><th class="r">Staked</th><th class="r">Above 100k</th><th class="r">Per day</th><th class="r">vs 100k candidate</th></tr></thead>
      <tbody>${L.slice(0, 15).map(row).join('')}</tbody></table></div>
    <p class="pad small muted" style="padding-top:8px">Income = growth of each node's stake (rewards are added every few minutes since 15 Dec 2026); deposits and withdrawals are left out. Top 15 shown. “RB” = part of the stake was funded by Redbelly.</p>`);
  let role = 'candidate';
  const calc = () => { const st = +$('#cst').value, e = estimate(E, role, st); $('#cstv').textContent = r2(st, 0) + ' RBNT';
    $('#cout').innerHTML = !e ? '<span class="muted">Not enough data yet.</span>' : `<span><b>${r2(e.day)}</b> RBNT / day</span><span><b>${r2(e.day * 30, 0)}</b> / month</span>${b0 ? `<span class="${e.day > b0 ? 'ok' : ''}"><b>${e.day >= b0 ? '+' : ''}${r2((e.day / b0 - 1) * 100, 0)}%</b> vs a 100k candidate</span>` : ''}<small class="muted">estimate from ${e.n} real nodes${e.capped ? ' · above 1M counts as 1M' : ''}</small>`; };
  $('#cst').oninput = calc;
  el.querySelectorAll('#crole button').forEach((b) => b.onclick = () => { role = b.dataset.r; el.querySelectorAll('#crole button').forEach((x) => x.classList.toggle('on', x === b)); calc(); });
  calc();
}
