import { api } from './net.js';
import { validators, params, block, blockTime, latestBlock } from './data.js';
import { openDelegate } from './delegate.js';
import { $, esc, fmt, short, pct, dur, card, stat, bar, kv, errBox, avatar, fillAvatars, b64hex } from './util.js';

const upColor = (u) => u === null ? 'var(--dim)' : u >= 0.995 ? 'var(--ok)' : u >= 0.97 ? 'var(--warn)' : 'var(--bad)';
const statusChip = (v) => v.jailed ? '<span class="chip bad">Jailed</span>' : v.status === 'BOND_STATUS_BONDED' ? '<span class="chip">Active</span>' : v.status === 'BOND_STATUS_UNBONDING' ? '<span class="chip warn">Unbonding</span>' : '<span class="chip grey">Inactive</span>';
const safeUrl = (u) => { try { const x = new URL(/^https?:\/\//.test(u) ? u : 'https://' + u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null; } catch { return null; } };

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
    $('#vtable').innerHTML = card(`<div class="tw"><table class="t wide"><thead><tr>
      <th scope="col" style="width:5%">#</th><th scope="col" style="width:27%">Validator</th><th scope="col" style="width:17%">Voting power</th>
      ${tab === 'active' ? '<th scope="col" style="width:13%">Cumulative</th>' : '<th scope="col" style="width:13%">Status</th>'}
      <th scope="col" style="width:10%" class="r">Commission</th><th scope="col" style="width:18%">Uptime</th><th scope="col" style="width:10%" class="r"></th></tr></thead><tbody>
      ${rows.map((v, i) => `<tr class="${ours(v) ? 'mine' : ''}${warn(v) ? ' over' : ''}">
        <td class="muted">${v.rank || i + 1}</td>
        <td><a class="who" href="#/${c.id}/validator/${v.op}">${avatar(v.moniker, v.identity)}<span class="stack"><b>${esc(ours(v) && c.ourName ? c.ourName : v.moniker)}</b>${ours(v) ? '<small class="ok">Our validator</small>' : ''}</span></a></td>
        <td><span class="stack"><span>${short(v.tokens)} ${c.symbol}</span>${warn(v) ? `<small class="warn">⚠ ${pct(v.share)}</small>` : `<small class="muted">${tab === 'active' ? pct(v.share) : '&nbsp;'}</small>`}</span></td>
        <td>${tab === 'active' ? `<span class="stack"><small class="muted">${pct(v.cum, 1)}</small>${bar(v.cum * 100, 'var(--line)')}</span>` : statusChip(v)}</td>
        <td class="r">${pct(v.rate, v.rate * 100 % 1 ? 1 : 0)}</td>
        <td><span class="upt">${bar(v.uptime === null ? 0 : v.uptime * 100, upColor(v.uptime))}<small style="color:${upColor(v.uptime)}">${v.uptime === null ? '—' : pct(v.uptime)}</small></span></td>
        <td class="r"><a class="btn sm ${ours(v) ? 'pri' : ''}" href="#/${c.id}/validator/${v.op}">View</a></td></tr>${warn(v) ? `<tr class="overnote"><td colspan="7">⚠ <b>This validator has more than ${capPct} of total stake.</b> For a more decentralized network, consider <a href="#" data-below>validators below ${capPct}</a>.</td></tr>` : ''}`).join('') || '<tr><td colspan="7" class="muted">No validator matches.</td></tr>'}
      </tbody></table></div>`);
    fillAvatars($('#vtable'));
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
      <div class="grow"><div class="row"><h1>${esc(v.op === c.ourValoper && c.ourName ? c.ourName : v.moniker)}</h1>${statusChip(v)}${v.op === c.ourValoper ? '<span class="chip">Our validator</span>' : ''}</div>
        <span class="m muted wrap">${esc(v.op)}</span>
        <span class="muted">${web ? `<a href="${esc(web)}" target="_blank" rel="noopener nofollow">${esc(new URL(web).host)}</a>` : ''}${web && v.details ? ' · ' : ''}${esc(v.details || '')}</span></div>
      <div class="row"><button type="button" class="btn" id="copy-op">Copy address</button>${c.keplr && v.status === 'BOND_STATUS_BONDED' && !v.jailed ? '<button type="button" class="btn pri" id="deleg">Delegate with Keplr</button>' : ''}</div>
    </section>
    ${v.overCap ? `<div class="capwarn">⚠ <span><b>${esc(v.moniker)} has ${pct(v.share)} of total stake</b>, more than ${pct(data.cap, data.cap * 100 % 1 ? 1 : 0)}. For a more decentralized network, consider <a href="#/${c.id}/validators">validators with less stake</a>.</span></div>` : ''}
    <div class="grid4">
      ${stat('Voting power', `${short(v.tokens)} ${c.symbol}`, v.rank ? `${pct(v.share)} · rank ${v.rank} of ${data.active.length}` : 'not in the active set')}
      ${stat('Commission', pct(v.rate, v.rate * 100 % 1 ? 1 : 0), `max ${pct(v.maxRate, 0)} · max change ${pct(v.maxChange, 0)}/day`)}
      ${stat('Uptime (window)', v.uptime === null ? '—' : pct(v.uptime), v.missed === null ? 'no signing info' : `${fmt(v.missed)} missed of ${fmt(window)}`)}
      ${stat('Delegators', '<span id="dcount"><span class="sk"></span></span>', '<span id="selfb">&nbsp;</span>')}
    </div>
    <div class="grid2">
      ${card(`<div class="pad col"><div class="row sb"><h2>Validator health</h2><span id="hchip"></span></div>
        <div class="grid-mini">
          <div class="mini"><small>Missed in window</small><b>${v.missed === null ? '—' : fmt(v.missed)} <span class="muted">/ ${fmt(allowed)} allowed</span></b></div>
          <div class="mini"><small>Time left before jail</small><b id="tleft">…</b><small>if it stopped signing now</small></div>
        </div>
        <div><div class="row sb small muted"><span>Last 50 blocks</span><span><span class="ok">■</span> signed &nbsp;<span class="bad">■</span> missed</span></div>
        <div class="blocksgrid" id="bgrid" role="img" aria-label="Signatures over the last 50 blocks">${'<span class="cell wait"></span>'.repeat(50)}</div></div></div>`)}
      ${card(`<div class="pad"><h2>Slashing parameters</h2><p class="sub small">Read live from the chain.</p>
        ${kv('Signed blocks window', window ? fmt(window) : '—')}${kv('Min signed per window', s.min_signed_per_window ? pct(minSigned, 0) : '—')}
        ${kv('Downtime jail', s.downtime_jail_duration ? Math.round(parseInt(s.downtime_jail_duration) / 60) + ' min' : '—')}
        ${kv('Downtime slash', s.slash_fraction_downtime ? pct(+s.slash_fraction_downtime) : '—')}${kv('Double-sign slash', s.slash_fraction_double_sign ? pct(+s.slash_fraction_double_sign, 0) + ' + tombstone' : '—')}
        ${v.signing?.jailed_until && new Date(v.signing.jailed_until) > new Date() ? kv('Jailed until', new Date(v.signing.jailed_until).toUTCString()) : ''}
        ${v.signing?.tombstoned ? kv('Tombstoned', '<span class="bad">yes</span>') : ''}</div>`)}
    </div>`;
  fillAvatars(ctx.main);
  const dl = $('#deleg'); if (dl) dl.onclick = () => openDelegate(c, v);
  $('#copy-op').onclick = (e) => { navigator.clipboard?.writeText(v.op).then(() => { e.target.textContent = 'Copied'; setTimeout(() => (e.target.textContent = 'Copy address'), 1500); }); };
  const ratio = v.missed === null || !allowed ? 0 : v.missed / allowed;
  $('#hchip').innerHTML = v.jailed ? '<span class="chip bad">Jailed</span>' : v.status !== 'BOND_STATUS_BONDED' ? '<span class="chip grey">Not active</span>' : ratio > 0.5 ? '<span class="chip warn">At risk</span>' : ratio > 0.1 ? '<span class="chip warn">Watch</span>' : '<span class="chip">Healthy</span>';
  blockTime(c).then((bt) => { if (ctx.current()) $('#tleft').textContent = v.missed === null || v.jailed ? '—' : '≈ ' + dur((allowed - v.missed) * bt); }).catch(() => ($('#tleft').textContent = '—'));
  api(c, `/cosmos/staking/v1beta1/validators/${v.op}/delegations?pagination.limit=1&pagination.count_total=true`)
    .then((j) => { if (ctx.current()) $('#dcount').textContent = j.pagination?.total ? fmt(j.pagination.total) : '—'; }).catch(() => ($('#dcount').textContent = '—'));
  if (v.account) api(c, `/cosmos/staking/v1beta1/validators/${v.op}/delegations/${v.account}`)
    .then((j) => { if (ctx.current()) $('#selfb').textContent = `self-bond ${short(+j.delegation_response.balance.amount / 10 ** c.decimals)} ${c.symbol}`; }).catch(() => {});
  // last 50 blocks: a block's last_commit holds the signatures for the block before it
  if (v.hex) {
    const top = +(await latestBlock(c)).header.height;
    const hs = Array.from({ length: 50 }, (_, i) => top - 50 + i);
    const cells = $('#bgrid').children;
    for (let i = 0; i < hs.length; i += 10) {
      if (!ctx.current()) return;
      await Promise.all(hs.slice(i, i + 10).map(async (h, j) => {
        try {
          const b = await block(c, h + 1);
          const signed = (b.last_commit?.signatures || []).some((x) => x.validator_address && b64hex(x.validator_address) === v.hex && x.block_id_flag !== 'BLOCK_ID_FLAG_ABSENT');
          const el = cells[i + j]; el.className = 'cell ' + (signed ? 'ok' : 'miss'); el.title = `Block ${fmt(h)}: ${signed ? 'signed' : 'missed'}`;
        } catch { cells[i + j].className = 'cell'; }
      }));
    }
  }
}
