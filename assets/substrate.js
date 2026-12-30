// Substrate chains (first: Humanode). Data from our own indexer API (indexer/substrate_indexer.py),
// which reads a private node. The node is pruned, so history starts where the indexer started.
import { watchBtn, qrBtn, csvBtn, alertBtn } from './tools.js';
import { dailyChart } from './achart.js';
import { idx } from './net.js';
import { $, esc, fmt, ago, card, kv, stat, bar, errBox, avatar } from './util.js';
import { units, histGain } from './evm.js';
import { linksRow, marketCard } from './overview-extra.js';

const IC = { h: 'M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7 12 12l8.7-5M12 22V12', t: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  v: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zM9 12l2 2 4-4', e: 'M4 4h16v16H4zM4 10h16M10 4v16' };
const ts = (s) => new Date(s * 1000);
const when = (s) => { const d = ts(s), f = (tz) => d.toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }); return `${f('Asia/Karachi')} PKT<br><span class="muted">${f('UTC')} UTC</span>`; };
const sh = (a) => a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—';
const acc = (c, a, me) => !a ? '<span class="muted">—</span>' : a === me ? `<span class="m">${sh(a)}</span>` : nameOf(c, a) ? named(c, a) : `<a class="m" href="#/${c.id}/account/${a}" title="${esc(a)}">${sh(a)}</a>`;
const named = (c, a) => { const n = nameOf(c, a); return n ? `<a class="who" href="#/${c.id}/account/${a}" title="${esc(a)}${nameSrc(c, a) ? ' · ' + nameSrc(c, a) : ''}">${avatar(n)}${esc(n)}</a>` : `<a class="m" href="#/${c.id}/account/${a}" title="${esc(a)}">${sh(a)}</a>`; };
const blk = (c, n) => `<a class="m" href="#/${c.id}/block/${n}">${fmt(n)}</a>`;
const xl = (c, x) => `<a class="m" href="#/${c.id}/tx/${x.n}-${x.i}">${fmt(x.n)}-${x.i}</a>`;
const ok = (s) => s === 0 ? '<span class="chip warn">failed</span>' : s === 1 ? '<span class="ok small">●</span>' : '';
const amt = (c, v) => `${units(v, c.decimals, 4)} <span class="muted small">${esc(c.symbol)}</span>`;
const status = (c) => idx(c, '/v1/status');
// names validators set for themselves on-chain (system.remark "vp-explorer:name=<Name>"); our own names win
let namesAt = 0;
async function loadNames(c) {
  if (Date.now() - namesAt < 60000) return;
  try { const j = await idx(c, '/v1/names'); c.claimed = j.names || {}; c.telem = j.telemetry || {}; c.nameTag = j.tag; namesAt = Date.now(); } catch {}
}
const nameOf = (c, a) => c.names?.[a] || c.claimed?.[a] || c.telem?.[a] || null;
const nameSrc = (c, a) => c.names?.[a] ? '' : c.claimed?.[a] ? 'name set on-chain by this address' : c.telem?.[a] ? 'node name from the network telemetry' : '';
// search: validators by name (ours, on-chain claimed, telemetry) or address start
export async function subFind(c, q) {
  await loadNames(c);
  const low = q.toLowerCase();
  let vs = [];
  try { vs = (await (c._valsP ||= idx(c, '/v1/validators').finally(() => setTimeout(() => (c._valsP = null), 60000)))).validators || []; } catch {}
  const pool = new Map(vs.map((v) => [v.address, true]));
  for (const m of [c.names, c.claimed, c.telem]) for (const a of Object.keys(m || {})) if (!pool.has(a)) pool.set(a, false);
  return [...pool].map(([a, inSet]) => ({ a, n: nameOf(c, a), inSet }))
    .filter((x) => (x.n || '').toLowerCase().includes(low) || x.a.toLowerCase().startsWith(low))
    .sort((x, y) => ((y.n || '').toLowerCase().startsWith(low) - (x.n || '').toLowerCase().startsWith(low)) || (y.inSet - x.inSet));
}
const sinceNote = (c, s) => !s?.indexed_from || s.history_done ? '' : card(`<div class="pad small"><b>History is being filled.</b> <span class="muted">Everything from block ${fmt(s.indexed_from)} to now is indexed (${Math.min(100, (100 * (s.tip - s.indexed_from) / Math.max(s.tip, 1))).toFixed(1)}% of the chain). Older blocks are read from Humanode's archive node and appear here on their own.</span>${histGain({ history_progress: s.history_progress })}</div>`);
const left = (ms) => { if (!ms) return null; const s = (ms - Date.now()) / 1000; if (s <= 0) return 'expired'; const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600); return d ? `${d} d ${h} h` : `${h} h ${Math.floor(s % 3600 / 60)} m`; };

function valTable(c, vs, tip) {
  const rows = vs.map((v, i) => {
    const exp = left(v.bioauth_expires), soon = v.bioauth_expires && v.bioauth_expires - Date.now() < 86400000;
    const behind = v.last_block ? tip - v.last_block : null;
    const st = v.disabled ? '<span class="chip warn">disabled</span>' : behind !== null && behind > 900 ? '<span class="chip warn">no blocks lately</span>' : '<span class="chip">active</span>';
    return `<tr><td class="muted">${i + 1}</td><td>${named(c, v.address)}</td><td class="r">${fmt(v.blocks_1h || 0)}</td>
      <td class="r muted">${v.last_block ? blk(c, v.last_block) : '—'}</td>
      <td class="r">${exp ? `<span class="${soon ? 'warn' : ''}">${exp}</span>` : '<span class="muted small">fixed set</span>'}</td><td class="r">${st}</td></tr>`;
  }).join('');
  return `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:5%">#</th><th scope="col" style="width:35%">Validator</th><th scope="col" style="width:14%" class="r">Blocks, last hour</th><th scope="col" style="width:14%" class="r">Last block</th><th scope="col" style="width:16%" class="r">Bioauth left</th><th scope="col" style="width:16%" class="r">Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

const xRow = (c, x, me) => `<tr><td>${ok(x.ok)} ${xl(c, x)}</td><td><span class="chip">${esc(x.module)}.${esc(x.call)}</span></td><td>${acc(c, x.signer, me)}</td><td class="r muted">${x.fee ? amt(c, x.fee) : '—'}</td><td class="r muted">${ago(ts(x.ts))}</td></tr>`;
const xHead = `<thead><tr><th scope="col" style="width:18%">Extrinsic</th><th scope="col" style="width:30%">Call</th><th scope="col" style="width:20%">Signer</th><th scope="col" style="width:18%" class="r">Fee</th><th scope="col" style="width:14%" class="r">Age</th></tr></thead>`;
const tRow = (c, t, me) => `<tr><td>${blk(c, t.n)}</td><td>${acc(c, t.frm, me)}</td><td>${acc(c, t.too, me)}</td><td class="r m">${amt(c, t.amount)}</td><td class="r muted">${ago(ts(t.ts))}</td></tr>`;
const tHead = `<thead><tr><th scope="col" style="width:16%">Block</th><th scope="col" style="width:24%">From</th><th scope="col" style="width:24%">To</th><th scope="col" style="width:22%" class="r">Amount</th><th scope="col" style="width:14%" class="r">Age</th></tr></thead>`;

export async function subOverview(ctx, badge) {
  const c = ctx.chain;
  await loadNames(c);
  ctx.main.innerHTML = `
    <section class="hero"><div class="hero-l">${badge}<div class="hero-t"><div class="socs">${linksRow(c)}</div><span class="eyebrow">${c.network === 'mainnet' ? 'Mainnet' : 'Testnet'} · Substrate</span><h1>${esc(c.name)}</h1><p class="sub">${esc(c.about || '')}</p></div></div>
      <div class="hero-r"><span class="livebadge"><span class="dot live"></span>Live</span><span class="hero-h" id="hh"><span class="sk"></span></span><span class="small muted">finalized block</span></div></section>
    ${c.coingecko ? '<div id="market"><div class="card pad muted">Loading market price…</div></div>' : ''}
    <div class="grid4" id="stats">${['Finalized block', 'Session / epoch', 'Validators', 'Total supply'].map((l) => stat(l, '<span class="sk"></span>', '&nbsp;')).join('')}</div>
    <div class="grid2">
      ${card(`<div class="sect row sb"><h2>Latest blocks</h2><a class="small" href="#/${c.id}/blocks">All blocks →</a></div><div class="tw"><table class="t"><thead><tr><th scope="col" style="width:22%">Block</th><th scope="col" style="width:40%">Author</th><th scope="col" style="width:14%" class="r">Signed</th><th scope="col" style="width:24%" class="r">Age</th></tr></thead><tbody id="sb"><tr><td colspan="4" class="muted">Loading…</td></tr></tbody></table></div>`)}
      ${card(`<div class="sect row sb"><h2>Latest transfers</h2><a class="small" href="#/${c.id}/txs">All activity →</a></div><div class="tw"><table class="t">${tHead}<tbody id="st"><tr><td colspan="5" class="muted">Loading…</td></tr></tbody></table></div>`)}
    </div>
    ${card(`<div class="sect row sb"><h2>Validator risk monitor</h2><a class="small" href="#/${c.id}/validators">All validators →</a></div><div id="sv"><div class="pad muted">Loading…</div></div>`)}
    <div id="humans"></div>
    <div id="since"></div>`;
  if (c.coingecko) marketCard(c, $('#market'));
  idx(c, '/v1/daily?limit=90').then((j) => {
    const d = (j.days || []).slice().sort((x, y) => (x.day < y.day ? -1 : 1));
    if (d.length < 2 || !ctx.current()) return;
    dailyChart($('#humans'), d, [['humans', 'Verified humans', '#2dd4bf', 'level'], ['transfers', 'Transfers', '#60a5fa', 'flow'], ['signed', 'Signed extrinsics', '#a78bfa', 'flow'], ['blocks', 'Blocks', '#fbbf24', 'flow']],
      { title: 'Network activity', sub: `last ${d.length} days, UTC · verified humans = validators with an active bioauth`, id: 'hm' });
  }).catch(() => {});
  async function tick(first) {
    try {
      const [s, b, t, v] = await Promise.all([status(c), idx(c, '/v1/blocks?limit=8'), idx(c, '/v1/transfers?limit=8'), first ? idx(c, '/v1/validators') : Promise.resolve(null)]);
      if (!ctx.current()) return;
      $('#hh').textContent = '#' + fmt(s.tip);
      $('#stats').innerHTML = [
        stat('Finalized block', fmt(s.tip), s.block_time ? `+1 every ~${s.block_time.toFixed(1)} s` : '&nbsp;', '', IC.h),
        stat('Session / epoch', `${fmt(s.session ?? 0)}`, `epoch ${fmt(s.epoch ?? 0)}`, '', IC.t),
        stat('Validators', fmt(s.validators), `${fmt(s.bioauthed ?? 0)} with active bioauth`, s.validators ? bar((s.bioauthed / s.validators) * 100) : '', IC.v),
        stat('Total supply', s.issuance ? units(s.issuance, c.decimals, 0) : '—', esc(c.symbol), '', IC.e),
      ].join('');
      $('#sb').innerHTML = b.blocks.map((x) => `<tr><td>${blk(c, x.n)}</td><td>${x.author ? named(c, x.author) : '—'}</td><td class="r">${x.signed}</td><td class="r muted">${ago(ts(x.ts))}</td></tr>`).join('');
      $('#st').innerHTML = t.transfers.length ? t.transfers.map((x) => tRow(c, x)).join('') : '<tr><td colspan="5" class="muted">No transfers since the indexer started.</td></tr>';
      if (v) { const risky = [...v.validators].sort((a, b) => (a.bioauth_expires || 9e15) - (b.bioauth_expires || 9e15)).slice(0, 8); $('#sv').innerHTML = valTable(c, risky, s.tip) + '<p class="pad small muted">Sorted by bioauth time left. A validator whose bioauth expires leaves the set until it scans again.</p>'; }
      if (first) $('#since').innerHTML = sinceNote(c, s);
    } catch (e) { if (first) ctx.main.insertAdjacentHTML('beforeend', errBox(e)); }
  }
  await tick(true);
  ctx.every(8000, () => tick(false));
}


/* ---------- bioauth checker + calendar reminder ---------- */
const icsDate = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function bioIcs(c, name, a, exp) {
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vicky_Pulsican Explorer//bioauth//EN', 'BEGIN:VEVENT', `UID:bioauth-${a}-${exp}@explorer.vickypulsican.com`,
    `DTSTAMP:${icsDate(Date.now())}`, `DTSTART:${icsDate(exp - 3600000)}`, `DTEND:${icsDate(exp)}`, `SUMMARY:${c.name} bioauth expires: ${name}`,
    `DESCRIPTION:Scan your face again in the ${c.name} app before this time or the validator leaves the set.\\nhttps://explorer.vickypulsican.com/#/${c.id}/account/${a}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Bioauth expires in 1 day', 'TRIGGER:-P1D', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Bioauth expires in 2 hours', 'TRIGGER:-PT1H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(body);
}
const gcal = (c, name, exp) => `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`${c.name} bioauth expires: ${name}`)}&dates=${icsDate(exp - 3600000)}/${icsDate(exp)}&details=${encodeURIComponent(`Scan again in the ${c.name} app before this time.`)}`;
export const bioRemind = (c, name, a, exp) => !exp ? '' : `<a class="btn sm" download="bioauth-${esc(String(name).replace(/[^\w.-]+/g, '_'))}.ics" href="${bioIcs(c, name, a, exp)}">📅 Add reminder</a><a class="btn sm" href="${gcal(c, name, exp)}" target="_blank" rel="noopener">Google Calendar ↗</a>`;

function bioCard(c, vs) {
  return card(`<div class="sect row sb"><div><h2>Bioauth checker</h2><span class="muted small">how long until a validator has to scan again</span></div></div>
    <div class="pad"><form class="bform" id="bf"><input id="bi" type="search" autocomplete="off" spellcheck="false" placeholder="Validator address or name" aria-label="Validator address or name"><button class="btn pri" type="submit">Check</button></form><div id="br" class="bres" aria-live="polite"></div></div>`, 'biocard');
}
function bioWire(c, vs) {
  const f = $('#bf'); if (!f) return;
  f.onsubmit = (e) => {
    e.preventDefault();
    const q = $('#bi').value.trim(), lq = q.toLowerCase(), out = $('#br');
    if (!q) return;
    const hits = vs.filter((v) => v.address === q || (nameOf(c, v.address) || '').toLowerCase().includes(lq) || v.address.toLowerCase().startsWith(lq));
    if (!hits.length) { out.innerHTML = `<div class="bnone"><b>Not in the current validator set.</b> <span class="muted">If this is your validator, its bioauth has probably expired or it is not bonded yet. Scan again in the ${esc(c.name)} app, then check here once the next session starts.</span></div>`; return; }
    out.innerHTML = hits.slice(0, 5).map((v) => {
      const exp = v.bioauth_expires, nm = nameOf(c, v.address) || sh(v.address), msLeft = exp ? exp - Date.now() : null;
      const lvl = msLeft == null ? 'ok' : msLeft < 86400000 ? 'bad' : msLeft < 3 * 86400000 ? 'warn' : 'ok';
      const p = msLeft == null ? 100 : Math.max(2, Math.min(100, (msLeft / (7 * 86400000)) * 100));
      return `<div class="bio ${lvl}"><div class="row sb"><span>${named(c, v.address)}</span><b>${exp ? left(exp) : 'fixed set'}</b></div>
        <div class="bbar"><span style="width:${p}%"></span></div>
        <div class="row sb small"><span class="muted">${exp ? `expires ${when(exp / 1000).replace('<br>', ' · ')}` : 'part of the fixed set, no bioauth needed'}</span><span class="row hbtns">${bioRemind(c, nm, v.address, exp)}</span></div></div>`;
    }).join('');
  };
}

export async function subValidators(ctx) {
  const c = ctx.chain;
  await loadNames(c);
  ctx.main.innerHTML = `<div class="head"><div><h1>Validators</h1><p class="sub">The current ${esc(c.name)} validator set, its bioauth time left and blocks made in the last hour.</p></div></div><div id="vl">${card('<div class="pad muted">Loading…</div>')}</div>`;
  try {
    const [v, s] = await Promise.all([idx(c, '/v1/validators'), status(c)]);
    $('#vl').innerHTML = bioCard(c) + card(`<div class="pad row sb small muted"><span>${fmt(v.validators.length)} validators</span>${csvBtn(c.id + '-validators')}</div>` + valTable(c, v.validators, s.tip)) + `<p class="sub">Session ${fmt(v.session)} · epoch ${fmt(v.epoch)} · read ${ago(ts(v.at))}. "Fixed set" validators are part of the network's fixed validator set and need no bioauth.</p>`;
    bioWire(c, v.validators);
    $('#vl').insertAdjacentHTML('beforeend', `<div id="vx"></div>`);
    vExtras(ctx, v.validators);
  } catch (e) { $('#vl').innerHTML = errBox(e); }
}

/* ---------- validators page: bioauth leaderboard + set history ---------- */
function vExtras(ctx, vs) {
  const c = ctx.chain, el = $('#vx');
  el.innerHTML = card(`<div class="sect row sb"><h2>More about the set</h2><div class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-vx="lb">Bioauth leaderboard</button><button type="button" role="tab" aria-selected="false" data-vx="sh">Set history</button></div></div><div id="vxb" class="pad"></div>`);
  let all = false;
  const lb = () => {
    const L0 = vs.filter((v) => v.bioauth_expires).sort((a, b) => a.bioauth_expires - b.bioauth_expires), L = all ? L0 : L0.slice(0, 25);
    const max = Math.max(...L.map((v) => v.bioauth_expires - Date.now()), 1);
    $('#vxb').innerHTML = !L.length ? '<p class="muted">No bioauth data right now.</p>' : `<p class="small muted">Whose bioauth runs out first. Red: under a day, amber: under three days.</p>
      <div class="lbd">${L.map((v, i) => { const ms = v.bioauth_expires - Date.now(), lvl = ms < 86400000 ? 'bad' : ms < 3 * 86400000 ? 'warn' : 'ok';
        return `<div class="lbr ${lvl}"><span class="lbn">${i + 1}</span><span class="lbw">${named(c, v.address)}</span><span class="lbb"><i style="width:${Math.max(2, (ms / max) * 100)}%"></i></span><b>${left(v.bioauth_expires)}</b></div>`; }).join('')}</div>
      ${L0.length > 25 ? `<div class="row" style="justify-content:center;margin-top:12px"><button type="button" class="btn sm" id="lball">${all ? 'Show the first 25' : `Show all ${fmt(L0.length)}`}</button></div>` : ''}`;
    const b = $('#lball'); if (b) b.onclick = () => { all = !all; lb(); };
  };
  const sh2 = async () => {
    $('#vxb').innerHTML = '<p class="muted">Loading…</p>';
    let j; try { j = await idx(c, '/v1/sethistory?limit=42'); } catch (e) { $('#vxb').innerHTML = errBox(e); return; }
    const E = (j.events || []).filter((e) => e.joined.length || e.left.length);
    const sizes = (j.events || []).slice().reverse();
    const mx = Math.max(...sizes.map((e) => e.size), 1), mn = Math.min(...sizes.map((e) => e.size), mx);
    $('#vxb').innerHTML = `<p class="small muted">Who joined or left the validator set, epoch by epoch (~4 h each), last ${fmt(j.sessions || 0)} epochs.</p>
      ${sizes.length ? `<div class="shsz">${sizes.map((e) => `<span title="epoch ${fmt(e.sess)} · ${e.size} validators" style="height:${20 + ((e.size - mn) / Math.max(1, mx - mn)) * 80}%"></span>`).join('')}</div><div class="row sb small muted"><span>set size ${fmt(mn)}–${fmt(mx)}</span><span>now ${fmt(sizes[sizes.length - 1].size)}</span></div>` : ''}
      ${E.length ? `<div class="shl">${E.map((e) => `<div class="shr"><div class="shh"><b>Epoch ${fmt(e.sess)}</b><span class="muted small">${e.ts ? when(e.ts).replace('<br>', ' · ') : ''} · ${e.size} in set</span></div>
        <div class="shc">${e.joined.map((a) => `<span class="shj">＋ ${named(c, a)}</span>`).join('')}${e.left.map((a) => `<span class="shx">－ ${named(c, a)}</span>`).join('')}</div></div>`).join('')}</div>` : '<p class="muted">No changes to the set in this window.</p>'}`;
  };
  el.querySelectorAll('[data-vx]').forEach((b) => b.onclick = () => { el.querySelectorAll('[data-vx]').forEach((x) => x.setAttribute('aria-selected', x === b)); (b.dataset.vx === 'lb' ? lb : sh2)(); });
  lb();
}

/* ---------- rewards per cycle (data: crxanode community tracker) ---------- */
export async function subRewards(ctx) {
  const c = ctx.chain;
  await loadNames(c);
  ctx.main.innerHTML = `<div class="head"><div><h1>Rewards</h1><p class="sub">Each weekly cycle has 42 epochs. A validator that passes enough epochs is eligible and gets an equal share; payouts are sent by a multisig after the cycle ends.</p></div></div>
    <div id="rwc"></div><div id="rw">${card('<div class="pad muted">Loading…</div>')}</div>
    <p class="sub">Cycle data from the community tracker <a href="https://validator.crxanode.com/" target="_blank" rel="noopener">crxanode ↗</a>, read through our API. Estimates are theirs until a cycle is paid.</p>`;
  const show = async (n) => {
    let d; try { d = await idx(c, n == null ? '/v1/rewards' : `/v1/rewards?cycle=${n}`); } catch (e) { $('#rw').innerHTML = errBox(e); return; }
    if (!ctx.current()) return;
    const cy = (d.cycles || []).filter((x) => x.n != null).sort((a, b) => b.n - a.n), me = cy.find((x) => x.n === d.cycle) || {};
    $('#rwc').innerHTML = `<div class="rwchips">${cy.slice(0, 10).map((x) => `<button type="button" class="rwchip ${x.n === d.cycle ? 'on' : ''} ${x.ongoing ? 'live' : x.paid ? 'paid' : x.pending ? 'pend' : ''}" data-cy="${x.n}">#${x.n}<small>${x.ongoing ? 'running' : x.paid ? 'paid' : x.pending ? 'multisig' : 'unpaid'}</small></button>`).join('')}</div>`;
    $('#rwc').querySelectorAll('[data-cy]').forEach((b) => b.onclick = () => show(+b.dataset.cy));
    const V = d.validators || [], el = V.filter((v) => v.eligible), px = d.price_usd;
    const amt = (v) => v.reward ?? v.estimate ?? null, rs = el.map(amt).filter((x) => x != null).sort((a, b) => a - b);
    const per = me.per_validator ?? (rs.length ? rs[Math.floor(rs.length / 2)] : null), total = rs.reduce((t, x) => t + x, 0);
    const st = me.ongoing ? ['live', 'Running', 'epochs still being counted'] : me.paid ? ['ok', 'Paid', 'rewards sent'] : me.pending ? ['warn', `Multisig ${me.approvals ?? '?'}/${me.threshold ?? '?'}`, 'payout waiting for signatures'] : ['bad', 'Not paid yet', 'cycle finished, payout not started'];
    const usd = (x) => px && x != null ? `≈ $${(x * px).toFixed(x * px < 100 ? 2 : 0)}` : '&nbsp;';
    const f1 = (x) => x == null ? '—' : fmt(Math.round(x * 10) / 10);
    const rows = V.slice().sort((a, b) => (b.eligible - a.eligible) || ((amt(b) || 0) - (amt(a) || 0)) || ((b.pass || 0) - (a.pass || 0)));
    $('#rw').innerHTML = `<div class="grid4 rwk">
        ${stat(`Cycle #${d.cycle}`, `${st[1]}`, `${st[2]}`).replace('card stat', 'card stat rwst ${st[0]}')}
        ${stat(`Per eligible validator`, `${f1(per)} <em>${esc(c.symbol)}</em>`, `${usd(per)}`)}
        ${stat(`Eligible`, `${fmt(el.length)} <em>of ${fmt(V.length)}</em>`, `passed enough of the 42 epochs`)}
        ${stat(`${me.paid ? 'Total paid' : 'Total (estimate)'}`, `${f1(total)} <em>${esc(c.symbol)}</em>`, `${usd(total)}`)}</div>
      ${card(`<div class="pad row sb small muted"><input id="rwf" class="ufind" type="search" placeholder="Filter by name or address" aria-label="Filter validators"><span class="row hbtns">${fmt(V.length)} validators ${csvBtn(`${c.id}-rewards-cycle-${d.cycle}`)}</span></div>
      <div class="tw"><table class="t"><thead><tr><th scope="col" style="width:5%">#</th><th scope="col" style="width:33%">Validator</th><th scope="col" style="width:26%">Epochs passed</th><th scope="col" style="width:12%" class="r">Eligible</th><th scope="col" style="width:24%" class="r">${me.paid ? 'Reward' : 'Reward (estimate)'}</th></tr></thead><tbody>
      ${rows.map((v, i) => `<tr><td class="muted">${i + 1}</td><td>${named(c, v.address)}</td><td><div class="rwp"><i><u style="width:${((v.pass || 0) / 42) * 100}%"></u></i><span>${v.pass ?? '—'}/42</span></div></td>
        <td class="r">${v.eligible ? '<span class="ok">✓</span>' : '<span class="bad">✗</span>'}</td><td class="r m">${amt(v) != null && v.eligible ? `${f1(amt(v))} <span class="muted small">${esc(c.symbol)}</span>` : '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody></table></div>`)}`;
    $('#rwf').oninput = (e) => { const q = e.target.value.trim().toLowerCase(); $('#rw').querySelectorAll('tbody tr').forEach((tr) => { const a = tr.querySelector('a'); tr.hidden = !!q && !((tr.cells[1].textContent + ' ' + (a?.title || '')).toLowerCase().includes(q)); }); };
  };
  await show(null);
}

/* ---------- top accounts + supply ---------- */
export async function subAccounts(ctx) {
  const c = ctx.chain;
  await loadNames(c);
  ctx.main.innerHTML = `<div class="head"><div><h1>Top accounts</h1><p class="sub">The largest ${esc(c.name)} balances and how the supply is split. Rebuilt from chain state every few hours.</p></div></div><div id="ta">${card('<div class="pad muted">Loading…</div>')}</div>`;
  let d; try { d = await idx(c, '/v1/rich?limit=100'); } catch (e) { $('#ta').innerHTML = errBox(e); return; }
  if (!ctx.current()) return;
  const N = (x) => Number(BigInt(x || 0) / 10n ** BigInt(Math.max(0, c.decimals - 4))) / 1e4;
  const iss = N(d.issuance), tr = N(d.transferable), rs = N(d.reserved), fz = N(d.frozen), sh0 = (x) => iss ? (x / iss) * 100 : 0;
  const big = (x) => x >= 1e9 ? (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? (x / 1e6).toFixed(2) + 'M' : fmt(Math.round(x));
  const top10 = d.top.slice(0, 10).reduce((t, a) => t + N(a.total), 0);
  $('#ta').innerHTML = `<div class="grid4">
      ${stat(`Total supply`, `${big(iss)} <em>${esc(c.symbol)}</em>`, `Balances.TotalIssuance`)}
      ${stat(`Transferable`, `${big(tr)}`, `${sh0(tr).toFixed(1)}% of supply`)}
      ${stat(`Locked`, `${big(rs + fz)}`, `${sh0(rs + fz).toFixed(1)}% · reserved + frozen`)}
      ${stat(`Holders`, `${fmt(d.holders)}`, `top 10 hold ${sh0(top10).toFixed(1)}%`)}</div>
    ${card(`<div class="pad"><div class="splitbar big"><span style="flex:${tr};--c:#2dd4bf" title="Transferable"></span><span style="flex:${fz};--c:#60a5fa" title="Frozen"></span><span style="flex:${rs};--c:#a78bfa" title="Reserved"></span></div>
      <div class="row small muted tasplit"><span><i style="--c:#2dd4bf"></i>Transferable ${sh0(tr).toFixed(1)}%</span><span><i style="--c:#60a5fa"></i>Frozen (locks, vesting) ${sh0(fz).toFixed(1)}%</span><span><i style="--c:#a78bfa"></i>Reserved (bonds, deposits) ${sh0(rs).toFixed(1)}%</span><span>updated ${ago(ts(d.at))}</span></div></div>`)}
    ${card(`<div class="pad row sb small muted"><span>Top ${d.top.length} accounts</span>${csvBtn(c.id + '-top-accounts')}</div><div class="tw"><table class="t"><thead><tr><th scope="col" style="width:6%">#</th><th scope="col" style="width:34%">Account</th><th scope="col" style="width:20%" class="r">Balance</th><th scope="col" style="width:14%" class="r">Share</th><th scope="col" style="width:26%" class="r">Transferable / locked</th></tr></thead><tbody>
      ${d.top.map((a, i) => { const t = N(a.total), lk = N(a.reserved) + N(a.frozen), p = sh0(t);
        return `<tr><td class="muted">${i + 1}</td><td>${named(c, a.address)}</td><td class="r m">${fmt(Math.round(t))} <span class="muted small">${esc(c.symbol)}</span></td>
        <td class="r"><div class="tashare"><i style="width:${Math.min(100, (p / sh0(N(d.top[0].total))) * 100)}%"></i><span>${p < 0.01 ? '<0.01' : p.toFixed(2)}%</span></div></td>
        <td class="r small"><span class="ok">${fmt(Math.round(t - lk))}</span> <span class="muted">/</span> <span class="muted">${fmt(Math.round(lk))}</span></td></tr>`; }).join('')}</tbody></table></div>`)}`;
}


export async function subBlocks(ctx) {
  const c = ctx.chain;
  await loadNames(c);
  let only = false, low = null;
  ctx.main.innerHTML = `<div class="head"><div><h1>Blocks</h1><p class="sub">Finalized ${esc(c.name)} blocks, newest first.</p></div>
    <div class="row"><div class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-f="0">All</button><button type="button" role="tab" aria-selected="false" data-f="1">With signed extrinsics</button></div></div></div>
    ${card(`<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:18%">Block</th><th scope="col" style="width:34%">Author</th><th scope="col" style="width:12%" class="r">Extrinsics</th><th scope="col" style="width:12%" class="r">Events</th><th scope="col" style="width:10%" class="r">Signed</th><th scope="col" style="width:14%" class="r">Age</th></tr></thead><tbody id="bl"></tbody></table></div><div class="pad center"><button type="button" class="btn" id="more">Load older</button></div>`)}`;
  const row = (x) => `<tr><td>${blk(c, x.n)}</td><td>${x.author ? named(c, x.author) : '—'}</td><td class="r">${x.xc}</td><td class="r muted">${x.ec}</td><td class="r">${x.signed}</td><td class="r muted">${ago(ts(x.ts))}</td></tr>`;
  async function load(reset) {
    const j = await idx(c, `/v1/blocks?limit=25${only ? '&nonempty=1' : ''}${!reset && low ? '&before=' + low : ''}`);
    const h = j.blocks.map(row).join('');
    if (reset) $('#bl').innerHTML = h || '<tr><td colspan="6" class="muted">Nothing yet.</td></tr>'; else $('#bl').insertAdjacentHTML('beforeend', h);
    if (j.blocks.length) low = j.blocks[j.blocks.length - 1].n;
    $('#more').hidden = j.blocks.length < 25;
  }
  ctx.main.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { only = b.dataset.f === '1'; low = null; ctx.main.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-selected', x === b)); load(true).catch(() => {}); });
  $('#more').onclick = async (e) => { e.target.disabled = true; await load(false).catch(() => {}); e.target.disabled = false; };
  try { await load(true); } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); }
}

export async function subBlock(ctx, n) {
  const c = ctx.chain;
  await loadNames(c);
  ctx.main.innerHTML = card('<div class="pad muted">Loading block…</div>');
  let j;
  try { j = await idx(c, `/v1/block/${encodeURIComponent(n)}`); }
  catch { const s = await status(c).catch(() => null); ctx.main.innerHTML = card(`<div class="pad soon"><b>Block ${esc(n)} is not in our index</b><span class="muted">${s && +n < s.indexed_from ? `Our history starts at block ${fmt(s.indexed_from)}.` : s && +n > s.tip ? `The chain is at ${fmt(s.tip)}.` : ''}</span><a class="btn" href="#/${c.id}/blocks">All blocks</a></div>`); return; }
  if (!ctx.current()) return;
  const b = j.block;
  document.title = `Block ${fmt(b.n)} · ${c.name} · Vicky_Pulsican Explorer`;
  ctx.main.innerHTML = `<div class="head"><div><h1>Block <span class="m h1m">#${fmt(b.n)}</span></h1><p class="sub">${esc(c.name)}</p></div>
    <div class="row"><a class="btn" href="#/${c.id}/block/${b.n - 1}">← ${fmt(b.n - 1)}</a><a class="btn" href="#/${c.id}/block/${b.n + 1}">${fmt(b.n + 1)} →</a></div></div>
    ${card(`<div class="pad">${kv('Block', fmt(b.n))}${kv('Hash', `<span class="m wrap">${esc(b.hash)}</span>`)}${kv('Time', when(b.ts))}${kv('Author', b.author ? named(c, b.author) : '—')}${kv('Extrinsics', `${fmt(b.xc)} <span class="muted">(${fmt(b.signed)} signed)</span>`)}${kv('Events', fmt(b.ec))}</div>`)}
    ${card(`<div class="sect"><h2>Signed extrinsics (${j.extrinsics.length})</h2></div>${j.extrinsics.length ? `<div class="tw"><table class="t">${xHead}<tbody>${j.extrinsics.map((x) => xRow(c, x)).join('')}</tbody></table></div>` : '<div class="pad muted">Only the inherent ones (timestamp and the like).</div>'}`)}
    ${j.transfers.length ? card(`<div class="sect"><h2>Transfers (${j.transfers.length})</h2></div><div class="tw"><table class="t">${tHead}<tbody>${j.transfers.map((t) => tRow(c, t)).join('')}</tbody></table></div>`) : ''}`;
}

export async function subActivity(ctx) {
  const c = ctx.chain;
  await loadNames(c);
  ctx.main.innerHTML = `<div class="head"><div><h1>Activity</h1><p class="sub">Signed extrinsics and ${esc(c.symbol)} transfers, newest first.</p></div>
    <div class="row"><div class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-k="x">Extrinsics</button><button type="button" role="tab" aria-selected="false" data-k="t">Transfers</button></div></div></div><div id="al"></div>`;
  async function show(k) {
    let cur = null;
    $('#al').innerHTML = card(`<div class="tw"><table class="t">${k === 'x' ? xHead : tHead}<tbody id="ab"></tbody></table></div><div class="pad center"><button type="button" class="btn" id="more">Load older</button></div>`);
    async function load() {
      const j = await idx(c, k === 'x' ? `/v1/extrinsics?limit=25${cur ? '&before=' + cur : ''}` : `/v1/transfers?limit=25${cur ? '&before=' + cur : ''}`);
      const list = k === 'x' ? j.extrinsics : j.transfers;
      $('#ab').insertAdjacentHTML('beforeend', list.length ? list.map((x) => k === 'x' ? xRow(c, x) : tRow(c, x)).join('') : (cur ? '' : '<tr><td colspan="5" class="muted">Nothing since the indexer started.</td></tr>'));
      if (list.length) { const l = list[list.length - 1]; cur = `${l.n}:${k === 'x' ? l.i : l.ei}`; }
      $('#more').hidden = list.length < 25;
    }
    $('#more').onclick = async (e) => { e.target.disabled = true; await load().catch(() => {}); e.target.disabled = false; };
    await load();
  }
  ctx.main.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { ctx.main.querySelectorAll('[data-k]').forEach((x) => x.setAttribute('aria-selected', x === b)); show(b.dataset.k).catch(() => {}); });
  try { await show('x'); } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); }
}

export async function subExtrinsic(ctx, key) {
  const c = ctx.chain;
  await loadNames(c);
  ctx.main.innerHTML = card('<div class="pad muted">Loading…</div>');
  let j;
  try { j = await idx(c, `/v1/extrinsic/${encodeURIComponent(key)}`); }
  catch { ctx.main.innerHTML = card(`<div class="pad soon"><b>Extrinsic not in our index</b><span class="muted m wrap">${esc(key)}</span><a class="btn" href="#/${c.id}/txs">All activity</a></div>`); return; }
  const x = j.extrinsic;
  let args = []; try { args = JSON.parse(x.args || '[]'); } catch {}
  ctx.main.innerHTML = `<div class="head"><div><h1>Extrinsic <span class="m h1m">${fmt(x.n)}-${x.i}</span></h1><p class="sub m wrap">${esc(x.hash || '')}</p></div></div>
    ${card(`<div class="pad">${kv('Status', x.ok === 1 ? '<span class="chip">✓ Success</span>' : x.ok === 0 ? '<span class="chip warn">✕ Failed</span>' : '—')}${kv('Block', blk(c, x.n))}${kv('Time', when(x.ts))}
      ${kv('Call', `<span class="chip">${esc(x.module)}.${esc(x.call)}</span>`)}${kv('Signer', `<a class="m wrap" href="#/${c.id}/account/${x.signer}">${esc(x.signer)}</a>`)}${kv('Fee', x.fee ? amt(c, x.fee) : '—')}
      ${args.map((a) => kv(esc(a.name || 'arg'), `<span class="m wrap">${esc(typeof a.value === 'object' ? JSON.stringify(a.value) : a.value)}</span>`)).join('')}</div>`)}
    ${j.transfers.length ? card(`<div class="sect"><h2>Transfers</h2></div><div class="tw"><table class="t">${tHead}<tbody>${j.transfers.map((t) => tRow(c, t)).join('')}</tbody></table></div>`) : ''}`;
}

export async function subAccount(ctx, a) {
  const c = ctx.chain;
  await loadNames(c);
  ctx.main.innerHTML = card('<div class="pad muted">Loading account…</div>');
  let j;
  try { j = await idx(c, `/v1/account/${encodeURIComponent(a)}`); }
  catch (e) { ctx.main.innerHTML = card(`<div class="pad err">Could not load this account (${esc(e.message || e)}).</div>`); return; }
  if (!ctx.current()) return;
  const v = j.validator, exp = v && left(v.bioauth_expires);
  const nm = nameOf(c, a);
  ctx.main.innerHTML = `<div class="head"><div><h1>${nm ? esc(nm) : v ? 'Validator' : 'Account'}</h1><p class="sub m wrap">${esc(a)}</p><div class="row hbtns">${copyBtn(a)}${qrBtn(a)}${watchBtn(c.id, 'account/' + a, nm || sh(a), v ? 'Validator' : 'Account')}${v ? bioRemind(c, nm || sh(a), a, v.bioauth_expires) + alertBtn('hm', a) : ''}</div>${nm && nameSrc(c, a) ? `<p class="small muted">${esc(nameSrc(c, a)[0].toUpperCase() + nameSrc(c, a).slice(1))}.</p>` : ''}</div>
    ${v && c.id === 'humanode' ? `<a class="btn" href="https://validator.crxanode.com/validator/${encodeURIComponent(a)}" target="_blank" rel="noopener">Cycle & reward history ↗</a>` : ''}</div>
    <div class="grid4">${stat('Free balance', j.free ? units(j.free, c.decimals, 4) : '—', esc(c.symbol))}${stat('Reserved / frozen', j.reserved ? `${units(j.reserved, c.decimals, 2)} / ${units(j.frozen || '0', c.decimals, 2)}` : '—', esc(c.symbol))}
      ${stat('Role', v ? 'Validator' : 'Account', v ? (exp ? `bioauth ${exp} left` : 'fixed set') : `nonce ${fmt(j.nonce || 0)}`)}${stat('Blocks authored', fmt(j.blocks_authored), j.last_block ? `last ${fmt(j.last_block)}` : 'since indexing started')}</div>
    ${addrCard(c, a, j.evm)}
    ${card(`<div class="sect"><h2>Signed extrinsics</h2></div>${j.extrinsics.length ? `<div class="tw"><table class="t">${xHead}<tbody>${j.extrinsics.map((x) => xRow(c, x, a)).join('')}</tbody></table></div>` : '<div class="pad muted">None since the indexer started.</div>'}`)}
    ${card(`<div class="sect"><h2>Transfers</h2></div>${j.transfers.length ? `<div class="tw"><table class="t">${tHead}<tbody>${j.transfers.map((t) => tRow(c, t, a)).join('')}</tbody></table></div>` : '<div class="pad muted">None since the indexer started.</div>'}`)}
    <p class="sub">History from block ${fmt(j.indexed_from)}.</p>`;
}

export const subBlockTime = (c) => status(c).then((s) => s.block_time);

/* ---------- uptime: blocks made per epoch, per validator ---------- */
export async function subUptime(ctx) {
  const c = ctx.chain;
  await loadNames(c);
  ctx.main.innerHTML = `<div class="head"><div><h1>Uptime</h1><p class="sub">Blocks each ${esc(c.name)} validator made in every epoch (~4 h) of the last week. A validator that is online makes blocks; one that is in the set but makes none was offline.</p></div>
    <div class="row"><div class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-e="42">7 days</button><button type="button" role="tab" aria-selected="false" data-e="18">3 days</button><button type="button" role="tab" aria-selected="false" data-e="6">24 h</button></div><input id="uqf" class="ufind" type="search" autocomplete="off" spellcheck="false" placeholder="Filter by name or address" aria-label="Filter validators"></div></div>
    <div id="up">${card('<div class="pad muted">Loading…</div>')}</div>
    <div class="row small muted sxlegend"><span><i class="sx ok"></i>expected share or more</span><span><i class="sx low"></i>under half</span><span><i class="sx bad"></i>in the set, no blocks</span><span><i class="sx out"></i>not in the set</span><span><i class="sx run"></i>epoch running</span></div>`;
  async function show(n) {
    let j;
    try { j = await idx(c, `/v1/uptime?limit=${n}`); } catch (e) { $('#up').innerHTML = errBox(e); return; }
    if (!j.epochs.length) { $('#up').innerHTML = card('<div class="pad muted">Not enough indexed blocks yet.</div>'); return; }
    const eps = j.epochs;
    const cls = (v, e) => {
      if (v === null) return 'out';
      const exp = e.set_size ? e.blocks / e.set_size : 0;
      if (!e.complete) return v > 0 ? 'ok run' : 'run';
      return v === 0 ? 'bad' : v < exp / 2 ? 'low' : 'ok';
    };
    const score = (r) => { let s = 0, t = 0; r.cells.forEach((v, i) => { if (v !== null && eps[i].complete) { t++; if (v > 0) s++; } }); return t ? s / t : null; };
    const rows = j.validators.filter((r) => r.cells.some((v) => v !== null)).map((r) => ({ ...r, sc: score(r) }))
      .sort((a, b) => (a.sc ?? 2) - (b.sc ?? 2));
    const head = eps.map((e) => `<span class="sxh" title="epoch ${fmt(e.sess)} · blocks ${fmt(e.first)}–${fmt(e.last)} · ${new Date(e.start * 1000).toLocaleString('en-GB')}"></span>`).join('');
    $('#up').innerHTML = card(`<div class="tw"><table class="t sxt"><thead><tr><th scope="col" style="width:26%">Validator</th><th scope="col" style="width:10%" class="r">Online</th><th scope="col">Epochs, oldest → newest</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${named(c, r.address)}${r.current ? '' : ' <span class="chip ghost">left</span>'}</td><td class="r">${r.sc === null ? '—' : `<span class="${r.sc < 0.9 ? 'warn' : 'ok'}">${(r.sc * 100).toFixed(0)}%</span>`}</td>
        <td><div class="sxr">${r.cells.map((v, i) => `<span class="sx ${cls(v, eps[i])}" title="epoch ${fmt(eps[i].sess)}: ${v === null ? 'not in the set' : fmt(v) + ' blocks' + (eps[i].set_size ? ' (expected ~' + Math.round(eps[i].blocks / eps[i].set_size) + ')' : '')}"></span>`).join('')}</div></td></tr>`).join('')}
      </tbody></table></div>`) + `<p class="sub">Validators with the most offline epochs first. Epochs ${fmt(eps[0].sess)}–${fmt(eps[eps.length - 1].sess)}. Rewards and weekly cycles: <a href="https://validator.crxanode.com/" target="_blank" rel="noopener">crxanode ↗</a></p>`;
  }
  const filt = () => { const q = ($('#uqf')?.value || '').trim().toLowerCase(); ctx.main.querySelectorAll('#up tbody tr').forEach((tr) => { const a = tr.querySelector('a'); tr.hidden = !!q && !((tr.cells[0].textContent + ' ' + (a?.title || '')).toLowerCase().includes(q)); }); };
  $('#uqf').oninput = filt;
  ctx.main.querySelectorAll('[data-e]').forEach((b) => b.onclick = async () => { ctx.main.querySelectorAll('[data-e]').forEach((x) => x.setAttribute('aria-selected', x === b)); await show(+b.dataset.e); filt(); });
  await show(42);
}

/* ---------- native <-> EVM address (Humanode EvmAccountsMapping) ---------- */
const copyBtn = (v) => `<button type="button" class="btn sm cpy" data-copy="${esc(v)}">Copy</button>`;
document.addEventListener('click', (e) => { const b = e.target.closest('[data-copy]'); if (!b) return; navigator.clipboard?.writeText(b.dataset.copy); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy'), 1500); });
function addrCard(c, a, evm) {
  return `<section class="card addrx"><div class="sect row sb"><h2>Addresses</h2><span class="muted small">native and EVM side of this account</span></div><div class="pad axgrid">
    <div class="axrow"><span class="axk">Native (Substrate)</span><span class="m wrap">${esc(a)}</span>${copyBtn(a)}</div>
    <div class="axrow"><span class="axk">EVM</span>${evm ? `<span class="m wrap">${esc(evm.address)}</span>${copyBtn(evm.address)}` : '<span class="muted">No EVM address linked yet</span>'}</div>
    ${evm ? `<div class="axrow"><span class="axk">EVM balance</span><b>${evm.balance != null ? units(evm.balance, c.decimals, 4) + ' ' + esc(c.symbol) : '—'}</b></div>` : ''}
    <p class="small muted">${evm ? 'Linked on chain through the EVM accounts mapping. The native and EVM balances are separate ledgers.' : `On ${esc(c.name)} an EVM address is not derived from the native one; it is linked only when the owner claims it on chain.`}</p></div></section>`;
}
export async function subEvm(ctx, h) {
  const c = ctx.chain;
  h = String(h).toLowerCase();
  ctx.main.innerHTML = card('<div class="pad muted">Looking up the EVM address…</div>');
  let j; try { j = await idx(c, '/v1/evm/' + h); } catch (e) { ctx.main.innerHTML = card(`<div class="pad err">Could not look this address up (${esc(e.message || e)}).</div>`); return; }
  if (!ctx.current()) return;
  if (j.native) { location.replace(`#/${c.id}/account/${j.native}`); return; }
  ctx.main.innerHTML = `<div class="head"><div><h1>EVM address</h1><p class="sub m wrap">${esc(h)}</p><div class="row hbtns">${copyBtn(h)}${qrBtn(h)}</div></div></div>
    <div class="grid4">${stat('EVM balance', j.balance != null ? units(j.balance, c.decimals, 4) : '—', esc(c.symbol))}${stat('Linked native account', 'None', 'not claimed on chain')}</div>
    ${card(`<div class="pad small muted">This EVM address is not linked to a native ${esc(c.name)} account yet. Its balance lives on the EVM side only.</div>`)}`;
}
