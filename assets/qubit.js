// Qubit (post-quantum L1, not Cosmos). Data from our recorder API (indexer/qubit_recorder.py),
// which saves every block with the time it was first seen and its proposer: the node itself keeps neither.
import { idx } from './net.js';
import { $, esc, fmt, ago, card, kv, stat, bar, errBox, avatar, fillAvatars, pct } from './util.js';
import { units } from './evm.js';
import { linksRow } from './overview-extra.js';
import { watchBtn, qrBtn } from './tools.js';

const IC = { h: 'M21 16V8l-9-5-9 5v8l9 5 9-5zM3.3 7 12 12l8.7-5M12 22V12', t: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  v: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zM9 12l2 2 4-4', x: 'M7 7h13l-3-3M17 17H4l3 3', s: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 9h6M12 9v7' };
const sh = (a) => a ? `${a.slice(0, 8)}…${a.slice(-6)}` : '—';
const when = (b) => b.seen_at ? new Date(b.seen_at) : b.est_at ? new Date(b.est_at) : null;
const age = (b) => { const t = when(b); return !t ? '<span class="muted">—</span>' : b.seen_at ? ago(t) : `<span class="muted" title="estimated: this block was recorded before we started timing">~${ago(t)}</span>`; };
const full = (b) => { const t = when(b); if (!t) return '<span class="muted">not recorded</span>'; const f = (tz) => t.toLocaleString('en-GB', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }); return `${b.seen_at ? '' : '~ '}${f('Asia/Karachi')} PKT<br><span class="muted">${f('UTC')} UTC · ${b.seen_at ? 'first seen by our node' : 'estimated'}</span>`; };
const qbt = (c, v, d = 4) => v == null ? '<span class="muted">—</span>' : `${units(v, 18, d)} <span class="muted small">${esc(c.symbol)}</span>`;
const blk = (c, n) => `<a class="m" href="#/${c.id}/block/${n}">${fmt(n)}</a>`;
const txl = (c, h) => `<a class="m" href="#/${c.id}/tx/${h}" title="${esc(h)}">${h.slice(0, 10)}…</a>`;
const acc = (c, a, me, name) => !a ? '<span class="muted">—</span>' : a === me ? `<span class="m">${sh(a)}</span>`
  : name ? `<a class="who" href="#/${c.id}/account/${a}" title="${esc(a)}">${avatar(name)}${esc(name)}</a>` : `<a class="m" href="#/${c.id}/account/${a}" title="${esc(a)}">${sh(a)}</a>`;
const prop = (c, b) => b.proposer ? acc(c, b.proposer, null, b.proposer_name || null) + (b.proposer_name ? '' : ` <span class="muted small m">${esc(b.proposer_id || '')}</span>`) : '<span class="muted small" title="The node only remembers proposers for the last two epochs">not recorded</span>';
const KIND = { transfer: 'Transfer', bond: 'Bond', unbond: 'Unbond', unjail: 'Unjail', stake: 'Stake', propose_upgrade: 'Propose upgrade', upgrade_ready: 'Upgrade ready', withdraw_readiness: 'Withdraw readiness' };
const kindName = (t) => KIND[t] || String(t || '').replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
const kind = (t) => `<span class="chip ${t === 'transfer' ? '' : 'warn'}">${esc(kindName(t))}</span>`;
const upInfo = (u) => !u ? '' : u.proposal ? `proposal <span class="m small">${esc(String(u.proposal).slice(0, 16))}…</span>` : `v${esc(u.version ?? '?')} from block ${u.first != null ? fmt(u.first) : '?'}${u.release ? ` · release <span class="m small">${esc(String(u.release).slice(0, 12))}…</span>` : ''}`;
const vname = (v) => v.name || v.id;

const bHead = `<thead><tr><th scope="col" style="width:16%">Block</th><th scope="col" style="width:40%">Proposer</th><th scope="col" style="width:10%" class="r">Txs</th><th scope="col" style="width:12%" class="r">Signatures</th><th scope="col" style="width:22%" class="r">Age</th></tr></thead>`;
const bRow = (c, b) => `<tr><td>${blk(c, b.height)}</td><td>${prop(c, b)}</td><td class="r">${b.txs ? fmt(b.txs) : '<span class="muted">0</span>'}</td><td class="r muted">${b.signatures ?? '—'}</td><td class="r muted">${age(b)}</td></tr>`;
const tHead = `<thead><tr><th scope="col" style="width:16%">Transaction</th><th scope="col" style="width:12%">Type</th><th scope="col" style="width:20%">From</th><th scope="col" style="width:20%">To</th><th scope="col" style="width:18%" class="r">Amount</th><th scope="col" style="width:14%" class="r">Block</th></tr></thead>`;
const tRow = (c, t, me) => `<tr><td>${txl(c, t.hash)}</td><td>${kind(t.type)}</td><td>${acc(c, t.from, me)}</td><td>${acc(c, t.to, me)}</td><td class="r m">${t.amount ? qbt(c, t.amount, 2) : '<span class="muted">—</span>'}</td><td class="r">${blk(c, t.height)}<br><span class="muted small">${age(t)}</span></td></tr>`;
const note = (s) => card(`<div class="pad small"><b>About this data.</b> <span class="muted">Qubit blocks carry no clock time and the node forgets proposers after two epochs, so our recorder saves both as blocks arrive. History starts at block ${fmt(s.recorded_from)}, the oldest block our node still had; times before block ${fmt(s.timed_from || s.recorded_from)} are estimated (marked ~).</span></div>`);

export async function qbBlockTime(c) { const s = await idx(c, '/v1/status'); return s.avg_block_s || 5.3; }

export async function qbOverview(ctx, badge) {
  const c = ctx.chain;
  ctx.main.innerHTML = `
    <section class="hero"><div class="hero-l">${badge}<div class="hero-t"><div class="socs">${linksRow(c)}</div><span class="eyebrow">Testnet · Post-quantum L1</span><h1>${esc(c.name)}</h1><p class="sub">${esc(c.about || '')}</p></div></div>
      <div class="hero-r"><span class="livebadge"><span class="dot live"></span>Live</span><span class="hero-h" id="hh"><span class="sk"></span></span><span class="small muted">finalized block</span></div></section>
    <div class="grid4" id="stats">${['Finalized block', 'Epoch', 'Validators', 'Total supply'].map((l) => stat(l, '<span class="sk"></span>', '&nbsp;')).join('')}</div>
    <div class="grid2">
      ${card(`<div class="sect row sb"><h2>Latest blocks</h2><a class="small" href="#/${c.id}/blocks">All blocks →</a></div><div class="tw"><table class="t">${bHead}<tbody id="qb"><tr><td colspan="5" class="muted">Loading…</td></tr></tbody></table></div>`)}
      ${card(`<div class="sect row sb"><h2>Validators</h2><a class="small" href="#/${c.id}/validators">All validators →</a></div><div id="qv"><div class="pad muted">Loading…</div></div>`)}
    </div>
    ${card(`<div class="sect row sb"><h2>Latest transactions</h2><a class="small" href="#/${c.id}/txs">All transactions →</a></div><div class="tw"><table class="t">${tHead}<tbody id="qt"><tr><td colspan="6" class="muted">Loading…</td></tr></tbody></table></div>`)}
    <div id="qu"></div><div id="qn"></div>`;
  const load = async () => {
    const [s, b, v, t] = await Promise.all([idx(c, '/v1/status'), idx(c, '/v1/blocks?limit=10'), idx(c, '/v1/validators'), idx(c, '/v1/txs?limit=8')]);
    if (!ctx.current()) return;
    const ep = Math.floor(s.height / s.epoch_blocks), left = s.next_epoch_height - s.height;
    $('#hh').textContent = '#' + fmt(s.height);
    $('#stats').innerHTML = [
      stat('Finalized block', fmt(s.height), s.avg_block_s ? `every ${s.avg_block_s.toFixed(1)} s` : 'about every 5 s', '', IC.h),
      stat('Epoch', fmt(ep), `${fmt(left)} blocks to the next`, bar(100 * (s.epoch_blocks - left) / s.epoch_blocks), IC.t),
      stat('Validators', `${fmt(s.validators_active)}<span class="muted small"> active</span>`, `${fmt(s.validators_total)} with bonded stake`, '', IC.v),
      stat('Total supply', `${units(s.total_supply, 18, 0)}`, `${esc(c.symbol)} · min bond ${units(s.min_bond, 18, 0)}`, '', IC.s),
    ].join('');
    $('#qb').innerHTML = b.blocks.map((x) => bRow(c, x)).join('');
    $('#qv').innerHTML = valTable(c, v.validators.slice(0, 8), true);
    $('#qt').innerHTML = t.txs.length ? t.txs.map((x) => tRow(c, x)).join('') : '<tr><td colspan="6" class="muted">No transactions recorded yet.</td></tr>';
    $('#qn').innerHTML = note(s);
    const u = await idx(c, '/v1/upgrades').catch(() => null);
    if (u && ctx.current()) $('#qu').innerHTML = upgradeCard(c, s, u);
    fillAvatars(ctx.main);
  };
  try { await load(); } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); }
  ctx.every(6000, load);
}

function upgradeCard(c, s, u) {
  const props = u.proposals || [];
  const next = u.next_version, cur = s.protocol_version;
  const act = u.v3_activation && s.height < u.v3_activation ? `Switch to v3 at block ${fmt(u.v3_activation)} · ${fmt(u.v3_activation - s.height)} blocks to go` : '';
  if (!props.length && !act && !u.upgrade_required) return '';
  const need = BigInt(u.required_power || 0);
  const rows = props.map((p) => { const r = BigInt(p.ready_power || 0); const share = need ? Number(r * 1000n / need) / 10 : 0;
    return `<tr><td class="m small">${esc(String(p.id).slice(0, 12))}…</td><td>v${esc(p.version)}</td><td class="r">${p.first != null ? fmt(p.first) : '—'}</td><td class="r">${fmt((p.ready_validators || []).length)}</td><td class="r">${share.toFixed(1)}%${bar(Math.min(100, share))}</td></tr>`; }).join('');
  return card(`<div class="sect row sb"><h2><a href="#/${c.id}/upgrades">Network upgrade →</a></h2><span class="chip">protocol v${esc(cur ?? '?')}${next && next !== cur ? ` → v${esc(next)}` : ''}</span></div><div class="pad small">${act ? `<p>${act}. Validators running the new release switch on their own.</p>` : ''}${u.upgrade_required ? '<p class="warn"><b>Our node needs a newer release for the next version.</b></p>' : ''}</div>
    ${rows ? `<div class="tw"><table class="t"><thead><tr><th scope="col">Proposal</th><th scope="col">Version</th><th scope="col" class="r">From block</th><th scope="col" class="r">Ready validators</th><th scope="col" class="r">Ready stake of needed</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}`);
}

function valTable(c, vs, compact) {
  const total = vs.reduce((s, v) => s + (v.status === 'active' ? Number(BigInt(v.voting_power || 0) / 10n ** 14n) : 0), 0) || 1;
  const rows = vs.map((v, i) => {
    const share = v.status === 'active' ? Number(BigInt(v.voting_power || 0) / 10n ** 14n) / total : 0;
    const st = v.status === 'active' ? '<span class="chip">active</span>' : `<span class="chip warn">${esc(v.status)}</span>`;
    const who = `<a class="who" href="#/${c.id}/account/${v.address}" title="${esc(v.address)}">${avatar(vname(v))}${esc(vname(v))}</a>`;
    return compact
      ? `<tr><td class="muted">${i + 1}</td><td>${who}</td><td class="r">${qbt(c, v.bonded, 0)}</td><td class="r">${fmt(v.blocks_1h)}</td><td class="r">${st}</td></tr>`
      : `<tr><td class="muted">${i + 1}</td><td>${who}${v.name ? `<br><span class="muted small m">${esc(v.id)}</span>` : ''}</td><td class="r">${qbt(c, v.bonded, 0)}${share ? `<br><span class="muted small">${pct(share, 1)} of power</span>` : ''}</td>
        <td class="r">${fmt(v.blocks_1h)}</td><td class="r">${fmt(v.blocks_24h)}</td><td class="r ${v.missed_blocks ? 'warn' : 'muted'}">${fmt(v.missed_blocks || 0)}</td><td class="r muted">${v.last_block ? blk(c, v.last_block) : '—'}</td><td class="r">${st}</td></tr>`;
  }).join('');
  return compact
    ? `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:6%">#</th><th scope="col" style="width:44%">Validator</th><th scope="col" style="width:22%" class="r">Bonded</th><th scope="col" style="width:14%" class="r">Blocks, 1 h</th><th scope="col" style="width:14%" class="r">Status</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:4%">#</th><th scope="col" style="width:26%">Validator</th><th scope="col" style="width:16%" class="r">Bonded</th><th scope="col" style="width:10%" class="r">Blocks, 1 h</th><th scope="col" style="width:10%" class="r">Blocks, 24 h</th><th scope="col" style="width:10%" class="r">Missed (epoch)</th><th scope="col" style="width:12%" class="r">Last block</th><th scope="col" style="width:12%" class="r">Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export async function qbValidators(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Validators</h1><p class="sub">Everyone with bonded stake. Blocks are counted from our recorder; "missed" is the current epoch, from the node.</p></div></div><div id="qv">${card('<div class="pad muted">Loading…</div>')}</div>`;
  const load = async () => { const v = await idx(c, '/v1/validators'); if (ctx.current()) { $('#qv').innerHTML = card(valTable(c, v.validators, false)); fillAvatars(ctx.main); } };
  try { await load(); } catch (e) { $('#qv').innerHTML = errBox(e); }
  ctx.every(15000, load);
}

async function paged(ctx, title, sub, head, path, key, row, cols) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>${title}</h1><p class="sub">${sub}</p></div></div>${card(`<div class="tw"><table class="t">${head}<tbody id="pl"><tr><td colspan="${cols}" class="muted">Loading…</td></tr></tbody></table></div><div class="pad row sb"><button type="button" class="btn sm" id="pnew" hidden>← Newest</button><button type="button" class="btn sm" id="pmore">Older →</button></div>`)}`;
  let before = null;
  const load = async () => {
    const j = await idx(c, `${path}${path.includes('?') ? '&' : '?'}limit=25${before ? `&before=${before}` : ''}`);
    if (!ctx.current()) return;
    const xs = j[key] || [];
    $('#pl').innerHTML = xs.length ? xs.map((x) => row(c, x)).join('') : `<tr><td colspan="${cols}" class="muted">Nothing recorded here.</td></tr>`;
    $('#pmore').disabled = xs.length < 25; $('#pnew').hidden = !before;
    $('#pmore').onclick = () => { before = xs[xs.length - 1].height; load(); window.scrollTo(0, 0); };
    fillAvatars(ctx.main);
  };
  $('#pnew').onclick = () => { before = null; load(); };
  try { await load(); } catch (e) { $('#pl').innerHTML = `<tr><td colspan="${cols}">${errBox(e)}</td></tr>`; }
  ctx.every(8000, () => before ? Promise.resolve() : load());
}
export const qbBlocks = (ctx) => paged(ctx, 'Blocks', 'Every finalized block, newest first. A Qubit block is final at once: there are no reorganisations.', bHead, '/v1/blocks', 'blocks', bRow, 5);
export const qbTxs = (ctx) => paged(ctx, 'Transactions', 'Transfers, bonds, unbonds and unjails, newest first.', tHead, '/v1/txs', 'txs', (c, t) => tRow(c, t), 6);

export async function qbBlock(ctx, h) {
  const c = ctx.chain;
  ctx.main.innerHTML = card('<div class="pad muted">Loading…</div>');
  try {
    const b = await idx(c, `/v1/blocks/${+h}`);
    ctx.main.innerHTML = `<div class="head"><div><h1>Block #${fmt(b.height)}</h1></div><span class="row"><a class="btn sm" href="#/${c.id}/block/${b.height - 1}">← ${fmt(b.height - 1)}</a><a class="btn sm" href="#/${c.id}/block/${b.height + 1}">${fmt(b.height + 1)} →</a></span></div>
      ${card(`<div class="pad">${kv('Height', fmt(b.height))}${kv('Time', full(b), 'Blocks carry no clock time; this is when our node first saw it')}${kv('Proposer', prop(c, b))}${kv('Signatures', b.signatures ?? '—', 'Validator signatures that finalized this block')}${kv('Transactions', fmt(b.transactions.length))}${kv('Hash', `<span class="m small">${esc(b.hash)}</span>`)}${kv('Parent', `<a class="m small" href="#/${c.id}/block/${b.height - 1}">${esc(b.parent_hash || '')}</a>`)}${kv('State root', `<span class="m small">${esc(b.state_root || '')}</span>`)}</div>`)}
      ${b.transactions.length ? card(`<div class="sect"><h2>Transactions</h2></div><div class="tw"><table class="t">${tHead}<tbody>${b.transactions.map((t) => tRow(c, { ...t, seen_at: b.seen_at, est_at: b.est_at })).join('')}</tbody></table></div>`) : ''}`;
    fillAvatars(ctx.main);
  } catch (e) { ctx.main.innerHTML = /404|not recorded/.test(e.message) ? card(`<div class="pad">Block #${esc(h)} is not recorded: it is either not made yet or older than the start of our history.</div>`) : errBox(e); }
}

export async function qbTx(ctx, hash) {
  const c = ctx.chain;
  ctx.main.innerHTML = card('<div class="pad muted">Loading…</div>');
  try {
    const t = await idx(c, `/v1/txs/${encodeURIComponent(String(hash).replace(/^0x/i, '').toLowerCase())}`);
    ctx.main.innerHTML = `<div class="head"><div><h1>Transaction</h1><p class="sub m small">${esc(t.hash)}</p></div></div>
      ${card(`<div class="pad">${kv('Type', kind(t.type))}${kv('Block', blk(c, t.height))}${kv('Time', full(t))}${kv('From', acc(c, t.from))}${kv('To', acc(c, t.to))}${t.upgrade ? kv('Upgrade', upInfo(t.upgrade)) : ''}${kv('Amount', t.amount ? qbt(c, t.amount, 6) : '—')}${kv('Nonce', fmt(t.nonce ?? 0))}${kv('Max fee', qbt(c, t.fee_cap, 6))}${kv('Tip', qbt(c, t.tip, 6))}</div>`)}`;
    fillAvatars(ctx.main);
  } catch (e) { ctx.main.innerHTML = /404|not found/.test(e.message) ? card('<div class="pad">No recorded transaction has this hash.</div>') : errBox(e); }
}

export async function qbAccount(ctx, a) {
  const c = ctx.chain;
  ctx.main.innerHTML = card('<div class="pad muted">Loading…</div>');
  try {
    const j = await idx(c, `/v1/accounts/${encodeURIComponent(a)}`);
    const label = j.name || (j.validator_id ? 'Validator ' + j.validator_id : 'Account');
    ctx.main.innerHTML = `<div class="head"><div><h1>${j.name ? avatar(j.name) + ' ' : ''}${esc(label)}</h1><p class="sub m small">${esc(a)}</p></div><span class="row">${watchBtn(c.id, a, label, 'account')}${qrBtn(a)}</span></div>
      <div class="grid4">${stat('Balance', qbt(c, j.balance, 4), 'available now')}${stat('Nonce', fmt(j.nonce ?? 0), 'transactions sent')}${j.validator_id ? stat('Validator id', `<span class="m">${esc(j.validator_id)}</span>`, `<a href="#/${c.id}/validators">see the validator list</a>`) : ''}</div>
      ${card(`<div class="sect"><h2>Recorded transactions</h2></div><div class="tw"><table class="t">${tHead}<tbody>${j.txs.length ? j.txs.map((t) => tRow(c, t, a)).join('') : '<tr><td colspan="6" class="muted">No transactions in our recorded history.</td></tr>'}</tbody></table></div>`)}`;
    fillAvatars(ctx.main);
  } catch (e) { ctx.main.innerHTML = /404/.test(e.message) ? card('<div class="pad">That does not look like a Qubit address.</div>') : errBox(e); }
}

export async function qbUpgrades(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Upgrade board</h1><p class="sub">Protocol upgrades on Qubit: the scheduled switch, proposals made on chain and how much validator stake is ready for each.</p></div></div>
    <div class="grid4" id="us">${['Protocol', 'Next switch', 'Blocks to go', 'Our node'].map((l) => stat(l, '<span class="sk"></span>', '&nbsp;')).join('')}</div><div id="ub"></div>`;
  const load = async () => {
    const [s, u, v] = await Promise.all([idx(c, '/v1/status'), idx(c, '/v1/upgrades'), idx(c, '/v1/validators').catch(() => ({ validators: [] }))]);
    if (!ctx.current()) return;
    const by = Object.fromEntries((v.validators || []).map((x) => [x.address, x]));
    const sw = u.v3_activation && s.height < u.v3_activation ? u.v3_activation : (u.scheduled && u.scheduled.first) || null;
    const left = sw ? sw - s.height : null, secs = left != null ? left * (s.avg_block_s || 5.3) : null;
    const eta = secs != null ? new Date(Date.now() + secs * 1000).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' PKT' : '';
    $('#us').innerHTML = [
      stat('Protocol', `v${esc(s.protocol_version ?? '?')}`, u.next_version && u.next_version !== s.protocol_version ? `next: v${esc(u.next_version)}` : 'current version', '', IC.s),
      stat('Next switch', sw ? `#${fmt(sw)}` : '<span class="muted">none</span>', sw ? (u.v3_activation === sw ? 'v3 activation, fixed in the release' : 'scheduled by proposal') : 'no upgrade scheduled', '', IC.h),
      stat('Blocks to go', left != null ? fmt(left) : '—', eta ? `about ${eta}` : '&nbsp;', '', IC.t),
      stat('Our node', u.upgrade_required ? '<span class="bad">update needed</span>' : '<span class="ok">ready</span>', u.upgrade_required ? 'runs a release that cannot follow the next version' : 'runs a release that follows the next version', '', IC.v),
    ].join('');
    const need = BigInt(u.required_power || 0), total = BigInt(u.total_power || 0);
    const props = u.proposals || [];
    const rows = props.map((p) => {
      const r = BigInt(p.ready_power || 0), share = need ? Number(r * 1000n / need) / 10 : 0;
      const who = (p.ready_validators || []).map((a) => { const x = by[a]; return x ? `<a class="who" href="#/${c.id}/account/${a}">${avatar(vname(x))}${esc(vname(x))}</a>` : `<a class="m small" href="#/${c.id}/account/${a}">${sh(a)}</a>`; }).join(' ') || '<span class="muted">none yet</span>';
      const tgt = u.proposal_target && u.proposal_target === p.id ? ' <span class="chip">target</span>' : '';
      return `<tr><td class="m small" title="${esc(p.id)}">${esc(String(p.id).slice(0, 12))}…${tgt}</td><td>v${esc(p.version)}</td><td class="r">${p.first != null ? fmt(p.first) : '—'}</td><td>${p.proposer ? acc(c, p.proposer, null, by[p.proposer] && by[p.proposer].name) : '—'}</td><td>${who}</td><td class="r">${share.toFixed(1)}%${bar(Math.min(100, share))}</td></tr>`;
    }).join('');
    $('#ub').innerHTML = card(`<div class="sect row sb"><h2>Proposals</h2><span class="muted small">An upgrade is scheduled once ready stake reaches ${need ? `${units(u.required_power, 18, 0)} ${esc(c.symbol)}` : 'the threshold'}${total ? ` of ${units(u.total_power, 18, 0)} ${esc(c.symbol)} active` : ''}</span></div>
      ${rows ? `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:14%">Proposal</th><th scope="col" style="width:8%">Version</th><th scope="col" style="width:12%" class="r">From block</th><th scope="col" style="width:18%">Proposed by</th><th scope="col" style="width:30%">Ready validators</th><th scope="col" style="width:18%" class="r">Ready stake of needed</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<div class="pad muted">No proposals yet. ${s.protocol_version < 3 ? 'On-chain proposals and validator readiness start with protocol v3.' : 'Validators propose an upgrade with a propose_upgrade transaction.'}</div>`}`)
      + card(`<div class="pad small muted">Read live from our node through our recorder. Upgrade transactions (Propose upgrade, Upgrade ready, Withdraw readiness) also show on the <a href="#/${c.id}/txs">Transactions</a> page.</div>`);
    fillAvatars(ctx.main);
  };
  try { await load(); } catch (e) { $('#ub').innerHTML = /404/.test(e.message) ? card('<div class="pad">Upgrade data is not available from our node yet.</div>') : errBox(e); }
  ctx.every(15000, load);
}
