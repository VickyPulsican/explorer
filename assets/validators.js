import { watchBtn, csvBtn, alertBtn } from './tools.js';
import { api } from './net.js';
import { validators, params, block, blockTime, latestBlock, selfBond } from './data.js';
import { openDelegate } from './delegate.js';
import { searchTxs, txBadge, eventAttrs, kindSummary } from './txkinds.js';
import { txRows } from './tx.js';
import { market } from './overview-extra.js';
import { proposals, OPT } from './gov.js';
import { $, esc, fmt, ago, short, pct, dur, card, stat, bar, kv, errBox, avatar, fillAvatars, b64hex } from './util.js';

const upColor = (u) => u === null ? 'var(--dim)' : u >= 0.995 ? 'var(--ok)' : u >= 0.97 ? 'var(--warn)' : 'var(--bad)';
const statusChip = (v) => v.jailed ? '<span class="chip bad">Jailed</span>' : v.status === 'BOND_STATUS_BONDED' ? '<span class="chip">Active</span>' : v.status === 'BOND_STATUS_UNBONDING' ? '<span class="chip warn">Unbonding</span>' : '<span class="chip grey">Inactive</span>';
const safeUrl = (u) => { try { const x = new URL(/^https?:\/\//.test(u) ? u : 'https://' + u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null; } catch { return null; } };

const ownCache = new Map();
const ownTxt = (c, v, own) => { if (own === null) return ''; const r = v.tokens ? own / v.tokens : 0; return `own ${short(own)} (${r > 0 && r < 0.001 ? '<0.1%' : pct(r, 1)})`; };
async function loadOwn(c, rows) {
  const todo = rows.filter((v) => !ownCache.has(v.op)).slice(0, 150);
  let i = 0;
  const worker = async () => { while (i < todo.length) { const v = todo[i++]; const own = await selfBond(c, v).catch(() => null); ownCache.set(v.op, own); const el = document.querySelector(`[data-own="${v.op}"]`); if (el) el.textContent = ownTxt(c, v, own); } };
  await Promise.all(Array.from({ length: 6 }, worker));
}

export async function viewValidators(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Validators</h1><p class="sub">Voting power, commission and signing over the slashing window.</p></div>
    <div class="tabs" role="tablist" aria-label="Validator set"><button type="button" role="tab" aria-selected="true" data-tab="active">Active</button><button type="button" role="tab" aria-selected="false" data-tab="inactive">Inactive</button></div></div>
    <div class="grid4" id="vstats">${['Bonded tokens', 'Active set', 'Signing window', 'Unbonding time'].map((l) => stat(l, '<span class="sk"></span>', '&nbsp;')).join('')}</div>
    <div class="row vtools"><label class="filter"><span class="sr">Filter validators</span><input id="vf" type="search" placeholder="Filter by name or address" autocomplete="off"></label>
    <label class="capt" id="capt" hidden><input type="checkbox" id="vcap"> <span></span></label></div>
    <div id="vtable">${card('<div class="pad muted">Loading validators…</div>')}</div>`;
  let data, p, tab = 'active';
  try { [data, p] = await Promise.all([validators(c), params(c)]); } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); return; }
  if (!ctx.current()) return;
  const s = p.slashing, st = p.staking;
  $('#vstats').innerHTML = [
    stat('Bonded tokens', `${short(p.bonded ?? data.total)} ${c.symbol}`, p.supply ? pct((p.bonded ?? data.total) / p.supply, 1) + ' of supply' : '&nbsp;'),
    stat('Active set', `${data.active.length}${st?.max_validators ? ' / ' + st.max_validators : ''}`, `${data.inactive.length} inactive or jailed`),
    stat('Signing window', s ? fmt(s.signed_blocks_window) + ' blocks' : '—', s ? `jail below ${pct(+s.min_signed_per_window, 0)} signed` : '&nbsp;'),
    stat('Unbonding time', st ? Math.round(parseInt(st.unbonding_time) / 86400) + ' days' : '—', 'chain parameter'),
  ].join('');
  const capPct = pct(data.cap, data.cap * 100 % 1 ? 1 : 0);
  const nOver = data.active.filter((v) => v.overCap).length;
  if (nOver) { $('#capt').hidden = false; $('#capt span').textContent = `Only validators below ${capPct} of stake`; }
  $('[data-tab="inactive"]').textContent = `Inactive (${data.inactive.length})`;
  $('[data-tab="active"]').textContent = `Active (${data.active.length})`;
  const draw = () => {
    const q = $('#vf').value.trim().toLowerCase();
    const below = $('#vcap').checked && tab === 'active';
    const rows = (tab === 'active' ? data.active : data.inactive).filter((v) => (!q || v.moniker.toLowerCase().includes(q) || v.op.includes(q)) && (!below || !v.overCap));
    const warn = (v) => tab === 'active' && v.overCap;
    const ours = (v) => v.op === c.ourValoper;
    $('#vtable').innerHTML = card(`<div class="pad row sb small muted"><span>${fmt(rows.length)} validators</span>${csvBtn(c.id + '-validators-' + tab)}</div><div class="tw"><table class="t wide"><thead><tr>
      <th scope="col" style="width:5%">#</th><th scope="col" style="width:27%">Validator</th><th scope="col" style="width:17%">Voting power</th>
      ${tab === 'active' ? '<th scope="col" style="width:13%">Cumulative</th>' : '<th scope="col" style="width:13%">Status</th>'}
      <th scope="col" style="width:10%" class="r">Commission</th><th scope="col" style="width:18%">Uptime</th><th scope="col" style="width:10%" class="r"></th></tr></thead><tbody>
      ${rows.map((v, i) => `<tr class="${ours(v) ? 'mine' : ''}${warn(v) ? ' over' : ''}">
        <td class="muted">${v.rank || i + 1}</td>
        <td><a class="who" href="#/${c.id}/validator/${v.op}">${avatar(v.moniker, v.identity)}<span class="stack"><b>${esc(v.moniker)}</b>${ours(v) ? '<small class="ok">Our validator</small>' : ''}</span></a></td>
        <td><span class="stack"><span>${short(v.tokens)} ${c.symbol}</span>${warn(v) ? `<small class="warn">⚠ ${pct(v.share)}</small>` : `<small class="muted">${tab === 'active' ? pct(v.share) : ''}</small>`}<small class="own-s muted" data-own="${v.op}">${ownCache.has(v.op) ? ownTxt(c, v, ownCache.get(v.op)) : ''}</small></span></td>
        <td>${tab === 'active' ? `<span class="stack"><small class="muted">${pct(v.cum, 1)}</small>${bar(v.cum * 100, 'var(--line)')}</span>` : statusChip(v)}</td>
        <td class="r">${pct(v.rate, v.rate * 100 % 1 ? 1 : 0)}</td>
        <td><span class="upt">${bar(v.uptime === null ? 0 : v.uptime * 100, upColor(v.uptime))}<small style="color:${upColor(v.uptime)}">${v.uptime === null ? '—' : pct(v.uptime)}</small></span></td>
        <td class="r"><a class="btn sm ${ours(v) ? 'pri' : ''}" href="#/${c.id}/validator/${v.op}">View</a></td></tr>${warn(v) ? `<tr class="overnote"><td colspan="7">⚠ <b>This validator has more than ${capPct} of total stake.</b> For a more decentralized network, consider <a href="#" data-below>validators below ${capPct}</a>.</td></tr>` : ''}`).join('') || '<tr><td colspan="7" class="muted">No validator matches.</td></tr>'}
      </tbody></table></div>`);
    fillAvatars($('#vtable'));
    loadOwn(c, rows);
    $('#vtable').querySelectorAll('[data-below]').forEach((a) => a.onclick = (e) => { e.preventDefault(); $('#vcap').checked = true; draw(); });
  };
  $('#vcap').onchange = () => draw();
  ctx.main.querySelectorAll('[role=tab]').forEach((b) => b.onclick = () => {
    tab = b.dataset.tab; ctx.main.querySelectorAll('[role=tab]').forEach((x) => x.setAttribute('aria-selected', x === b)); draw();
  });
  $('#vf').oninput = draw;
  draw();
}

export async function viewValidator(ctx, op) {
  const c = ctx.chain;
  ctx.main.innerHTML = card('<div class="pad muted">Loading validator…</div>');
  let data, p;
  try { [data, p] = await Promise.all([validators(c), params(c)]); } catch (e) { ctx.main.innerHTML = errBox(e); return; }
  if (!ctx.current()) return;
  const v = data.all.find((x) => x.op === op);
  if (!v) { ctx.main.innerHTML = card(`<div class="pad soon"><b>Validator not found</b><span class="muted m">${esc(op)}</span><a class="btn" href="#/${c.id}/validators">All validators</a></div>`); return; }
  document.title = `${v.moniker} · ${c.name} · Vicky_Pulsican Explorer`;
  const s = p.slashing || {};
  const window = +(s.signed_blocks_window || 0), minSigned = parseFloat(s.min_signed_per_window || 0);
  const allowed = Math.floor(window * (1 - minSigned));
  const web = v.website && safeUrl(v.website);
  ctx.main.innerHTML = `
    <section class="card vhead">${avatar(v.moniker, v.identity, 'xl')}
      <div class="grow"><div class="row"><h1>${esc(v.moniker)}</h1>${statusChip(v)}${v.op === c.ourValoper ? '<span class="chip">Our validator</span>' : ''}</div>
        <span class="m muted wrap">${esc(v.op)}</span>
        <span class="muted">${web ? `<a href="${esc(web)}" target="_blank" rel="noopener nofollow">${esc(new URL(web).host)}</a>` : ''}${web && v.details ? ' · ' : ''}${esc(v.details || '')}</span></div>
      <div class="row"><button type="button" class="btn" id="copy-op">Copy address</button>${watchBtn(c.id, 'validator/' + v.op, v.moniker, 'Validator')}${c.id === 'genesisl1' ? alertBtn('gl1', v.op) : ''}${c.keplr && v.status === 'BOND_STATUS_BONDED' && !v.jailed ? '<button type="button" class="btn pri" id="deleg">Delegate with Keplr</button>' : ''}</div>
    </section>
    ${v.overCap ? `<div class="capwarn">⚠ <span><b>${esc(v.moniker)} has ${pct(v.share)} of total stake</b>, more than ${pct(data.cap, data.cap * 100 % 1 ? 1 : 0)}. For a more decentralized network, consider <a href="#/${c.id}/validators">validators with less stake</a>.</span></div>` : ''}
    <div class="grid4">
      ${stat('Voting power', `${short(v.tokens)} ${c.symbol}`, v.rank ? `${pct(v.share)} · rank ${v.rank} of ${data.active.length}` : 'not in the active set')}
      ${stat('Commission', pct(v.rate, v.rate * 100 % 1 ? 1 : 0), `max ${pct(v.maxRate, 0)} · max change ${pct(v.maxChange, 0)}/day`)}
      ${stat('Uptime (window)', v.uptime === null ? '—' : pct(v.uptime), v.missed === null ? 'no signing info' : `${fmt(v.missed)} missed of ${fmt(window)}`)}
      ${stat('Delegators', '<span id="dcount"><span class="sk"></span></span>', '<span id="selfb">&nbsp;</span>')}
    </div>
    ${card(`<div class="pad col stakesplit"><div class="row sb"><h2>Stake breakdown</h2><span class="muted small">total ${short(v.tokens)} ${esc(c.symbol)}</span></div>
      <div class="ssbar" id="ssbar"><span class="own" style="flex:0"></span><span class="oth" style="flex:1"></span></div>
      <div class="sslegend"><span class="own"><i></i>Own stake (self-bond) <b id="ssown"><span class="sk"></span></b></span><span class="oth"><i></i>Delegated by others <b id="ssoth"><span class="sk"></span></b></span></div></div>`)}
    <div class="grid2">
      <div class="col gcol">${card(`<div class="pad col"><div class="row sb"><h2>Validator health</h2><span id="hchip"></span></div>
        <div class="grid-mini">
          <div class="mini"><small>Missed in window</small><b>${v.missed === null ? '—' : fmt(v.missed)} <span class="muted">/ ${fmt(allowed)} allowed</span></b></div>
          <div class="mini"><small>Time left before jail</small><b id="tleft">…</b><small>if it stopped signing now</small></div>
        </div>
        <div><div class="row sb small muted"><span>Signing timeline · last 60 blocks</span><span class="siglegend"><i class="s"></i>signed <i class="p"></i>proposed <i class="m"></i>missed</span></div>
        <div class="sigstrip" id="bgrid" role="img" aria-label="Signatures over the last 60 blocks">${'<span class="sb wait"></span>'.repeat(60)}</div>
        <div class="row sb small muted sigfoot"><span id="sigold">older</span><span id="sigsum"></span><span>newest</span></div></div></div>`)}
      ${card(`<div class="pad col calcbox"><div class="row sb"><h2>Staking calculator</h2><span class="chip" id="aprchip">APR …</span></div>
        <div class="calcrow"><label class="calcin"><span class="sr">Amount</span><input id="calcamt" class="inp" type="number" min="0" step="any" inputmode="decimal" value="1000"><em>${esc(c.symbol)}</em></label>
        <div class="calc" id="calcout"></div></div>
        ${calcAction(c, v)}</div>`)}</div>
      <div class="col gcol">
      ${card(`<div class="pad col"><h2>Economics &amp; rewards</h2>
        <div class="econ">
          ${kv('Commission rate', pct(v.rate, v.rate * 100 % 1 ? 2 : 0))}
          ${kv('Max commission', pct(v.maxRate, 0))}
          ${kv('Max daily change', pct(v.maxChange, v.maxChange * 100 % 1 ? 2 : 0))}
          ${kv('Commission updated', v.rateUpdated && !v.rateUpdated.startsWith('1970') ? new Date(v.rateUpdated).toUTCString().replace(' GMT', ' UTC') : '—')}
          ${kv('Min self-delegation', minSelfText(c, v.minSelf))}
        </div>
        <div class="rew">
          <div class="rewbox"><small>Validator commission</small><b id="rcomm"><span class="sk"></span></b><i id="rcommu"></i><span class="muted small">earned, not yet withdrawn</span></div>
          <div class="rewbox"><small>Outstanding rewards</small><b id="rout"><span class="sk"></span></b><i id="routu"></i><span class="muted small">all delegators, not yet withdrawn</span></div>
        </div>
        <p class="small muted slashline">Jail after ${allowed ? fmt(allowed) : '—'} missed of ${window ? fmt(window) : '—'} blocks · jail ${s.downtime_jail_duration ? Math.round(parseInt(s.downtime_jail_duration) / 60) + ' min' : '—'} · downtime slash ${s.slash_fraction_downtime ? pct(+s.slash_fraction_downtime) : '—'} · double-sign ${s.slash_fraction_double_sign ? pct(+s.slash_fraction_double_sign, 0) + ' + tombstone' : '—'}</p>
        ${v.signing?.jailed_until && new Date(v.signing.jailed_until) > new Date() ? kv('Jailed until', new Date(v.signing.jailed_until).toUTCString()) : ''}
        ${v.signing?.tombstoned ? kv('Tombstoned', '<span class="bad">yes</span>') : ''}</div>`)}
</div>
    </div>
    <div id="vtxsum"></div>
    ${card(`<div class="pad col"><div class="row sb"><h2>Transactions</h2>
      <div class="tabs" role="tablist" aria-label="Validator transactions"><button type="button" role="tab" aria-selected="true" data-vt="del">Delegations</button><button type="button" role="tab" aria-selected="false" data-vt="unb">Unbonding</button><button type="button" role="tab" aria-selected="false" data-vt="acc">Validator account</button></div></div>
      <div class="tw"><table class="t wide"><thead id="vth"></thead><tbody id="vtx"><tr><td class="muted">Loading…</td></tr></tbody></table></div>
      <p class="sub small" id="vtnote"></p></div>`)}`;
  fillAvatars(ctx.main);
  const dl = $('#deleg'); if (dl) dl.onclick = () => openDelegate(c, v);
  $('#copy-op').onclick = (e) => { navigator.clipboard?.writeText(v.op).then(() => { e.target.textContent = 'Copied'; setTimeout(() => (e.target.textContent = 'Copy address'), 1500); }); };
  const ratio = v.missed === null || !allowed ? 0 : v.missed / allowed;
  $('#hchip').innerHTML = v.jailed ? '<span class="chip bad">Jailed</span>' : v.status !== 'BOND_STATUS_BONDED' ? '<span class="chip grey">Not active</span>' : ratio > 0.5 ? '<span class="chip warn">At risk</span>' : ratio > 0.1 ? '<span class="chip warn">Watch</span>' : '<span class="chip">Healthy</span>';
  blockTime(c).then((bt) => { if (ctx.current()) $('#tleft').textContent = v.missed === null || v.jailed ? '—' : '≈ ' + dur((allowed - v.missed) * bt); }).catch(() => ($('#tleft').textContent = '—'));
  api(c, `/cosmos/staking/v1beta1/validators/${v.op}/delegations?pagination.limit=1&pagination.count_total=true`)
    .then((j) => { if (ctx.current()) $('#dcount').textContent = j.pagination?.total ? fmt(j.pagination.total) : '—'; }).catch(() => ($('#dcount').textContent = '—'));
  selfBond(c, v).then((own) => {
    if (!ctx.current() || own === null) return;
    const oth = Math.max(0, v.tokens - own), tot = v.tokens || 1;
    $('#selfb').textContent = `self-bond ${short(own)} ${c.symbol}`;
    $('#ssbar').innerHTML = `<span class="own" style="flex:${own}" title="Own stake ${pct(own / tot)}"></span><span class="oth" style="flex:${oth}" title="Delegated by others ${pct(oth / tot)}"></span>`;
    $('#ssown').innerHTML = `${short(own)} ${esc(c.symbol)} <small>${pct(own / tot)}</small>`;
    $('#ssoth').innerHTML = `${short(oth)} ${esc(c.symbol)} <small>${pct(oth / tot)}</small>`;
  }).catch(() => {});
  validatorTxs(ctx, c, v);
  rewards(ctx, c, v);
  calculator(ctx, c, v);
  const d2 = $('#deleg2'); if (d2) d2.onclick = () => openDelegate(c, v);
  const cp2 = $('#copy-op2'); if (cp2) cp2.onclick = () => navigator.clipboard?.writeText(v.op).then(() => { cp2.textContent = 'Copied'; setTimeout(() => (cp2.textContent = 'Copy validator address'), 1500); });
  // signing timeline: a block's last_commit holds the signatures for the block before it
  if (v.hex) {
    const N = 60, top = +(await latestBlock(c)).header.height;
    const hs = Array.from({ length: N }, (_, i) => top - N + i);
    const cells = $('#bgrid').children; let nS = 0, nM = 0, nP = 0;
    $('#sigold').textContent = '#' + fmt(hs[0]);
    for (let i = 0; i < hs.length; i += 12) {
      if (!ctx.current()) return;
      await Promise.all(hs.slice(i, i + 12).map(async (h, j) => {
        const el = cells[i + j];
        try {
          const [b, cur] = await Promise.all([block(c, h + 1), block(c, h)]);
          const signed = (b.last_commit?.signatures || []).some((x) => x.validator_address && b64hex(x.validator_address) === v.hex && x.block_id_flag !== 'BLOCK_ID_FLAG_ABSENT');
          const prop = cur.header?.proposer_address && b64hex(cur.header.proposer_address) === v.hex;
          el.className = 'sb ' + (!signed ? 'm' : prop ? 'p' : 's'); signed ? (prop ? nP++ : nS++) : nM++;
          el.title = `Block ${fmt(h)}: ${signed ? (prop ? 'proposed and signed' : 'signed') : 'missed'}`;
        } catch { el.className = 'sb'; }
      }));
      $('#sigsum').innerHTML = `<b>${nS + nP}</b> signed${nP ? ` · <b>${nP}</b> proposed` : ''} · <b class="${nM ? 'bad' : ''}">${nM}</b> missed`;
    }
  }
}

const calcAction = (c, v) => {
  const active = v.status === 'BOND_STATUS_BONDED' && !v.jailed;
  if (c.keplr && active) return '<button type="button" class="btn pri calcdel" id="deleg2">Delegate with Keplr</button>';
  if (c.stakeUrl && active) { const u = c.stakeUrl.replace('{op}', v.op); let host = ''; try { host = new URL(u).host.replace(/^www\./, ''); } catch {} return `<a class="btn pri calcdel" href="${esc(u)}" target="_blank" rel="noopener">Delegate on ${esc(host)} ↗</a>`; }
  return '<button type="button" class="btn calcdel" id="copy-op2">Copy validator address</button>';
};
const minSelfText = (c, raw) => { const n = Number(raw || 0) / 10 ** c.decimals; return n >= 0.0001 ? `${fmt(n, n < 1 ? 4 : 2)} ${esc(c.symbol)}` : `${fmt(raw)} ${esc(c.denom)}`; };
const decSum = (c, arr) => (arr || []).filter((x) => x.denom === c.denom).reduce((a, x) => a + parseFloat(x.amount) / 10 ** c.decimals, 0);
async function rewards(ctx, c, v) {
  const set = (id, html) => { const el = $('#' + id); if (el && ctx.current()) el.innerHTML = html; };
  const [cm, out, px] = await Promise.all([
    api(c, `/cosmos/distribution/v1beta1/validators/${v.op}/commission`).then((j) => decSum(c, j.commission?.commission)).catch(() => null),
    api(c, `/cosmos/distribution/v1beta1/validators/${v.op}/outstanding_rewards`).then((j) => decSum(c, j.rewards?.rewards)).catch(() => null),
    c.coingecko ? market(c.coingecko).then((m) => m.current_price).catch(() => null) : null,
  ]);
  const amt = (n) => n === null ? '—' : `${n >= 1000 ? short(n) : fmt(n, n < 1 ? 6 : 4)} ${esc(c.symbol)}`;
  const usd = (n) => n === null || !px ? '' : '≈ $' + fmt(n * px, 2);
  set('rcomm', amt(cm)); set('rcommu', usd(cm)); set('rout', amt(out)); set('routu', usd(out));
}

// --- governance: how this validator voted on recent proposals ---
const OPTNUM = { 1: 'VOTE_OPTION_YES', 2: 'VOTE_OPTION_ABSTAIN', 3: 'VOTE_OPTION_NO', 4: 'VOTE_OPTION_NO_WITH_VETO' };
const optOf = (raw) => {
  if (!raw) return null;
  const m = String(raw).match(/VOTE_OPTION_[A-Z_]+/); if (m) return m[0];
  try { const j = JSON.parse(raw); const o = Array.isArray(j) ? j[0]?.option : j.option; return OPTNUM[o] || null; } catch {}
  const n = String(raw).match(/option[":\s]*(\d)/); return n ? OPTNUM[n[1]] : null;
};
const OPTCLS = { VOTE_OPTION_YES: 'yes', VOTE_OPTION_NO: 'no', VOTE_OPTION_NO_WITH_VETO: 'veto', VOTE_OPTION_ABSTAIN: 'abs' };
async function govParticipation(ctx, c, v) {
  const set = (id, h) => { const el = $('#' + id); if (el && ctx.current()) el.innerHTML = h; };
  if (!v.account) { set('gvlist', '<span class="muted small">No account address for this validator.</span>'); set('gvsum', '—'); return; }
  let ps;
  try { ps = (await proposals(c)).filter((p) => p.status !== 'PROPOSAL_STATUS_DEPOSIT_PERIOD').slice(0, 10); } catch { set('gvlist', '<span class="muted small">Proposals could not be loaded.</span>'); set('gvsum', '—'); return; }
  if (!ps.length) { set('gvlist', '<span class="muted small">No proposals on this chain yet.</span>'); set('gvsum', '—'); return; }
  const votes = new Map(); let indexed = true;
  const acts = ['/cosmos.gov.v1beta1.MsgVote', '/cosmos.gov.v1.MsgVote', '/cosmos.gov.v1beta1.MsgVoteWeighted', '/cosmos.gov.v1.MsgVoteWeighted'];
  const rs = await Promise.all(acts.map((a) => searchTxs(c, `message.sender='${v.account}' AND message.action='${a}'`, 50).catch(() => null)));
  if (rs.every((r) => r === null)) indexed = false;
  rs.filter(Boolean).forEach((r) => r.list.forEach((t) => {
    if (t.code !== 0) return;
    eventAttrs(t.result, 'proposal_vote').forEach((e) => { const o = optOf(e.option); if (e.proposal_id && o && !votes.has(String(e.proposal_id))) votes.set(String(e.proposal_id), { o, h: t.h, hash: t.hash }); });
  }));
  // proposals still voting: ask the gov module directly (votes are kept until the end)
  await Promise.all(ps.filter((p) => p.status === 'PROPOSAL_STATUS_VOTING_PERIOD' && !votes.has(String(p.id))).map(async (p) => {
    try { const j = await api(c, `/cosmos/gov/${p.v}/proposals/${p.id}/votes/${v.account}`); const o = j.vote.options?.[0]?.option || j.vote.option; if (o) votes.set(String(p.id), { o: OPTNUM[o] || o }); } catch {}
  }));
  const ended = ps.filter((p) => p.status !== 'PROPOSAL_STATUS_VOTING_PERIOD');
  const voted = ps.filter((p) => votes.has(String(p.id))).length;
  const votedEnded = ended.filter((p) => votes.has(String(p.id))).length;
  set('gvsum', `${voted} of ${ps.length} voted`);
  const chip = $('#gvsum'); if (chip) chip.className = 'chip ' + (ended.length && votedEnded / ended.length >= 0.8 ? '' : ended.length && votedEnded / ended.length >= 0.5 ? 'warn' : 'bad');
  set('gvlist', ps.map((p) => {
    const x = votes.get(String(p.id)), live = p.status === 'PROPOSAL_STATUS_VOTING_PERIOD';
    const badge = x ? `<span class="vote ${OPTCLS[x.o] || ''}">${esc(OPT[x.o] || x.o)}</span>` : live ? '<span class="vote wait">Not yet</span>' : '<span class="vote none">Did not vote</span>';
    return `<a class="gvrow" href="${x?.hash ? `#/${c.id}/tx/${x.hash}` : `#/${c.id}/proposal/${p.id}`}"><span class="gvid">#${esc(p.id)}</span><span class="gvt">${esc(p.title)}</span>${badge}</a>`;
  }).join(''));
  set('gvnote', indexed ? 'Votes read from the chain\'s transaction index; open proposals from the governance module.' : 'The endpoint in use has no transaction index, so only votes on open proposals are shown.');
}

// --- staking calculator: chain APR × (1 − commission) ---
async function calculator(ctx, c, v) {
  const get = (p) => api(c, p).catch(() => null);
  const [pr, ap, mi, dist, px] = await Promise.all([params(c).catch(() => ({})), get('/cosmos/mint/v1beta1/annual_provisions'), get('/cosmos/mint/v1beta1/inflation'), get('/cosmos/distribution/v1beta1/params'), c.coingecko ? market(c.coingecko).then((m) => m.current_price).catch(() => null) : null]);
  if (!ctx.current()) return;
  const tax = parseFloat(dist?.params?.community_tax || 0);
  let provisions = ap ? parseFloat(ap.annual_provisions) / 10 ** c.decimals : null;
  if (!provisions && mi && pr.supply) provisions = parseFloat(mi.inflation) * pr.supply;
  const chainApr = provisions && pr.bonded ? provisions * (1 - tax) / pr.bonded : null;
  const apr = chainApr === null ? null : chainApr * (1 - v.rate);
  const chip = $('#aprchip'); if (chip) chip.textContent = apr === null ? 'APR n/a' : `APR ${pct(apr, 2)}`;
  const out = () => {
    const a = parseFloat($('#calcamt').value) || 0, el = $('#calcout'); if (!el) return;
    if (apr === null) { el.innerHTML = '<span class="muted small">APR cannot be estimated on this chain.</span>'; return; }
    const y = a * apr, row = (l, n) => `<div><small>${l}</small><b>${n >= 1000 ? short(n) : fmt(n, n < 1 ? 4 : 2)}</b>${px ? `<i>$${fmt(n * px, 2)}</i>` : ''}</div>`;
    el.innerHTML = row('Day', y / 365) + row('Month', y / 12) + row('Year', y);
  };
  $('#calcamt').oninput = out; out();
}

// --- transactions for one validator: delegations / unbondings to it, and its own account ---
const coinStr = (c, s) => { const m = String(s || '').match(/^(\d+)(.+)$/); if (!m) return '—'; return m[2] === c.denom ? `${short(Number(m[1]) / 10 ** c.decimals)} ${esc(c.symbol)}` : `${fmt(m[1])} ${esc(m[2].slice(0, 10))}`; };
function validatorTxs(ctx, c, v) {
  const cache = {};
  const heads = {
    del: '<tr><th scope="col" style="width:16%">Type</th><th scope="col" style="width:30%">Delegator</th><th scope="col" style="width:16%" class="r">Amount</th><th scope="col" style="width:14%">Hash</th><th scope="col" style="width:11%" class="r">Height</th><th scope="col" style="width:13%" class="r">Time</th></tr>',
    acc: '<tr><th scope="col" style="width:18%">Type</th><th scope="col" style="width:20%">Hash</th><th scope="col" style="width:11%">Status</th><th scope="col" style="width:14%" class="r">Fee</th><th scope="col" style="width:9%" class="r">Gas</th><th scope="col" style="width:13%" class="r">Height</th><th scope="col" style="width:15%" class="r">Time</th></tr>',
  };
  const q = { del: `delegate.validator='${v.op}'`, unb: `unbond.validator='${v.op}'`, acc: v.account ? `message.sender='${v.account}'` : null };
  const ev = { del: 'delegate', unb: 'unbond' };
  const show = async (tab) => {
    $('#vth').innerHTML = tab === 'acc' ? heads.acc : heads.del;
    $('#vtx').innerHTML = '<tr><td colspan="7"><span class="sk" style="width:100%;height:18px"></span></td></tr>';
    $('#vtnote').textContent = '';
    if (!q[tab]) { $('#vtx').innerHTML = '<tr><td colspan="7" class="muted">No account address for this validator.</td></tr>'; return; }
    try {
      const r = cache[tab] ||= await searchTxs(c, q[tab], 25);
      if (!ctx.current() || ctx.main.querySelector('[data-vt][aria-selected="true"]')?.dataset.vt !== tab) return;
      if (!r.list.length) { $('#vtx').innerHTML = `<tr><td colspan="7" class="muted">No ${tab === 'acc' ? 'transactions from this account' : tab === 'del' ? 'delegations' : 'unbondings'} found in the transaction index.</td></tr>`; return; }
      $('#vtx').innerHTML = tab === 'acc' ? txRows(c, r.list) : r.list.map((t) => {
        const e = eventAttrs(t.result, ev[tab]).find((x) => x.validator === v.op) || eventAttrs(t.result, ev[tab])[0] || {};
        const who = e.delegator || eventAttrs(t.result, 'message').map((x) => x.sender).find((x) => x && x.startsWith(c.prefix + '1')) || '';
        return `<tr><td>${txBadge(t.types)}</td>
          <td>${who ? `<a class="m" href="#/${c.id}/account/${esc(who)}">${esc(who.slice(0, c.prefix.length + 8))}…${esc(who.slice(-6))}</a>` : '<span class="muted">—</span>'}</td>
          <td class="r"><b class="${tab === 'unb' ? 'bad' : 'ok'}">${tab === 'unb' ? '−' : '+'}${coinStr(c, e.amount)}</b></td>
          <td><a class="m" href="#/${c.id}/tx/${t.hash}">${t.hash.slice(0, 8)}…</a></td>
          <td class="r"><a class="m" href="#/${c.id}/block/${t.h}">${fmt(t.h)}</a></td><td class="r muted"${t.time ? ` data-t="${t.time}"` : ''}>${t.time ? ago(t.time) : '—'}</td></tr>`;
      }).join('');
      $('#vtnote').textContent = `${fmt(r.total)} in total · showing the latest ${r.list.length}.`;
    } catch {
      if (ctx.current()) $('#vtx').innerHTML = '<tr><td colspan="7" class="muted">The endpoint in use has no transaction index for this search. Try another endpoint on the Endpoints page.</td></tr>';
    }
  };
  ctx.main.querySelectorAll('[data-vt]').forEach((b) => b.onclick = () => {
    ctx.main.querySelectorAll('[data-vt]').forEach((x) => x.setAttribute('aria-selected', x === b)); show(b.dataset.vt);
  });
  show('del');
  if (q.acc) searchTxs(c, q.acc, 25).then((r) => { cache.acc ||= r; if (ctx.current() && r.list.length) $('#vtxsum').innerHTML = kindSummary(r.list, 'Validator account activity'); }).catch(() => {});
}
