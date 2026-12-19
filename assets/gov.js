import { api } from './net.js';
import { params } from './data.js';
import { swap } from './bech32.js';
import { $, esc, fmt, card, kv, errBox, dur } from './util.js';

const STATUS = { PROPOSAL_STATUS_VOTING_PERIOD: ['Voting', 'blue'], PROPOSAL_STATUS_PASSED: ['Passed', ''], PROPOSAL_STATUS_REJECTED: ['Rejected', 'bad'], PROPOSAL_STATUS_FAILED: ['Failed', 'bad'], PROPOSAL_STATUS_DEPOSIT_PERIOD: ['Deposit', 'warn'] };
const chipFor = (s) => { const [t, k] = STATUS[s] || [s.replace('PROPOSAL_STATUS_', ''), 'grey']; return `<span class="chip ${k}">${esc(t)}</span>`; };
export const OPT = { VOTE_OPTION_YES: 'Yes', VOTE_OPTION_NO: 'No', VOTE_OPTION_ABSTAIN: 'Abstain', VOTE_OPTION_NO_WITH_VETO: 'No with veto' };

// works with gov v1 (SDK 0.46+) and falls back to v1beta1
export async function proposals(c) {
  try { const j = await api(c, '/cosmos/gov/v1/proposals?pagination.limit=30&pagination.reverse=true'); return j.proposals.map((p) => norm(p, 'v1')); }
  catch { const j = await api(c, '/cosmos/gov/v1beta1/proposals?pagination.limit=30&pagination.reverse=true'); return j.proposals.map((p) => norm(p, 'v1beta1')); }
}
function norm(p, v) {
  const t = p.final_tally_result || {};
  return {
    v, id: p.id || p.proposal_id, status: p.status,
    title: p.title || p.content?.title || p.messages?.[0]?.content?.title || (p.messages?.[0]?.['@type'] || '').split('.').pop() || 'Proposal',
    summary: p.summary || p.content?.description || p.messages?.[0]?.content?.description || '',
    messages: p.messages || (p.content ? [p.content] : []),
    start: p.voting_start_time, end: p.voting_end_time, submit: p.submit_time,
    tally: { yes: +(t.yes_count ?? t.yes ?? 0), no: +(t.no_count ?? t.no ?? 0), abstain: +(t.abstain_count ?? t.abstain ?? 0), veto: +(t.no_with_veto_count ?? t.no_with_veto ?? 0) },
  };
}
async function liveTally(c, p) {
  try { const j = await api(c, `/cosmos/gov/${p.v}/proposals/${p.id}/tally`); return norm({ final_tally_result: j.tally }, p.v).tally; } catch { return p.tally; }
}
async function ourVote(c, p) {
  if (!c.ourValoper) return null;
  try { const j = await api(c, `/cosmos/gov/${p.v}/proposals/${p.id}/votes/${swap(c.ourValoper, c.prefix)}`); const o = j.vote.options?.[0]?.option || j.vote.option; return OPT[o] || o; } catch { return null; }
}
const tallyBar = (t) => {
  const sum = t.yes + t.no + t.abstain + t.veto || 1, pc = (x) => (x / sum * 100);
  return `<div class="tally" role="img" aria-label="Yes ${pc(t.yes).toFixed(1)}%, No ${pc(t.no).toFixed(1)}%, Abstain ${pc(t.abstain).toFixed(1)}%, Veto ${pc(t.veto).toFixed(1)}%"><span style="width:${pc(t.yes)}%;background:var(--ok)"></span><span style="width:${pc(t.no)}%;background:var(--bad)"></span><span style="width:${pc(t.abstain)}%;background:var(--dim)"></span><span style="width:${pc(t.veto)}%;background:var(--warn)"></span></div>
    <div class="legend"><span><b class="ok">●</b> Yes ${pc(t.yes).toFixed(1)}%</span><span><b class="bad">●</b> No ${pc(t.no).toFixed(1)}%</span><span><b class="muted">●</b> Abstain ${pc(t.abstain).toFixed(1)}%</span><span><b class="warn">●</b> Veto ${pc(t.veto).toFixed(1)}%</span></div>`;
};
const when = (t) => { const d = new Date(t); return `${d.toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} PKT · ${d.toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} UTC`; };
const left = (t) => { const s = (new Date(t) - Date.now()) / 1000; return s > 0 ? dur(s) + ' left' : 'ended'; };

export async function viewGov(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Governance</h1><p class="sub">Proposals of ${esc(c.chainId)}, newest first. Times in PKT and UTC.</p></div></div><div id="glist" class="col">${card('<div class="pad muted">Loading proposals…</div>')}</div>`;
  let list;
  try { list = await proposals(c); } catch (e) { $('#glist').innerHTML = errBox(e); return; }
  if (!ctx.current()) return;
  if (!list.length) { $('#glist').innerHTML = card('<div class="pad muted">No proposals yet.</div>'); return; }
  const active = list.filter((p) => p.status === 'PROPOSAL_STATUS_VOTING_PERIOD');
  const past = list.filter((p) => p.status !== 'PROPOSAL_STATUS_VOTING_PERIOD');
  const live = await Promise.all(active.map(async (p) => ({ p, t: await liveTally(c, p), mine: await ourVote(c, p) })));
  if (!ctx.current()) return;
  const pastVotes = await Promise.all(past.slice(0, 10).map((p) => ourVote(c, p)));
  $('#glist').innerHTML = live.map(({ p, t, mine }) => `<a class="card prop live-prop" href="#/${c.id}/proposal/${p.id}">
      <div class="row sb"><div class="row">${chipFor(p.status)}${mine ? `<span class="chip">Vicky_Pulsican voted ${esc(mine)}</span>` : c.ourValoper ? '<span class="chip warn">Vicky_Pulsican has not voted</span>' : ''}</div><b class="cd" data-end="${esc(p.end)}">${left(p.end)}</b></div>
      <h2>#${esc(p.id)} · ${esc(p.title)}</h2><p class="sub small">Voting ends ${when(p.end)}</p>${tallyBar(t)}</a>`).join('') +
    card(`<div class="sect"><h2>Past proposals</h2></div><div class="tw"><table class="t wide"><thead><tr><th scope="col" style="width:7%">ID</th><th scope="col" style="width:41%">Title</th><th scope="col" style="width:12%">Result</th><th scope="col" style="width:14%">Our vote</th><th scope="col" style="width:26%" class="r">Voting ended</th></tr></thead><tbody>
      ${past.map((p, i) => `<tr><td><a href="#/${c.id}/proposal/${p.id}">#${esc(p.id)}</a></td><td><a class="who" href="#/${c.id}/proposal/${p.id}">${esc(p.title)}</a></td><td>${chipFor(p.status)}</td><td>${i < 10 && pastVotes[i] ? esc(pastVotes[i]) : '<span class="muted">—</span>'}</td><td class="r muted">${p.end && !p.end.startsWith('0001') ? new Date(p.end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">None.</td></tr>'}
      </tbody></table></div>`);
  ctx.every(1000, async () => document.querySelectorAll('.cd[data-end]').forEach((el) => (el.textContent = left(el.dataset.end))));
}

export async function viewProposal(ctx, id) {
  const c = ctx.chain;
  ctx.main.innerHTML = card('<div class="pad muted">Loading proposal…</div>');
  let p;
  try {
    try { p = norm((await api(c, `/cosmos/gov/v1/proposals/${id}`)).proposal, 'v1'); }
    catch { p = norm((await api(c, `/cosmos/gov/v1beta1/proposals/${id}`)).proposal, 'v1beta1'); }
  } catch (e) { ctx.main.innerHTML = card(`<div class="pad soon"><b>Proposal #${esc(id)} not found</b><a class="btn" href="#/${c.id}/governance">All proposals</a></div>`); return; }
  if (!ctx.current()) return;
  document.title = `Proposal #${p.id} · ${c.name} · Vicky_Pulsican Explorer`;
  const voting = p.status === 'PROPOSAL_STATUS_VOTING_PERIOD';
  const [t, mine, tp] = await Promise.all([voting ? liveTally(c, p) : p.tally, ourVote(c, p), api(c, `/cosmos/gov/${p.v}/params/tallying`).catch(() => null)]);
  const pr = await params(c).catch(() => ({}));
  const tparams = tp?.params || tp?.tally_params || {};
  const voted = t.yes + t.no + t.abstain + t.veto;
  const bondedUnits = pr.bonded ? pr.bonded * 10 ** c.decimals : null;
  ctx.main.innerHTML = `<div class="head"><div><div class="row">${chipFor(p.status)}${mine ? `<span class="chip">Vicky_Pulsican voted ${esc(mine)}</span>` : ''}</div><h1>#${esc(p.id)} · ${esc(p.title)}</h1></div>${voting ? `<b class="cd big-cd" data-end="${esc(p.end)}">${left(p.end)}</b>` : ''}</div>
    <div class="grid2">
      ${card(`<div class="pad col"><h2>${voting ? 'Current tally' : 'Final tally'}</h2>${tallyBar(t)}
        ${bondedUnits ? kv('Turnout', `${(voted / bondedUnits * 100).toFixed(1)}%${tparams.quorum ? ` · quorum ${(parseFloat(tparams.quorum) * 100).toFixed(1)}% ${voted / bondedUnits >= parseFloat(tparams.quorum) ? '<span class="ok">reached</span>' : '<span class="warn">not reached</span>'}` : ''}`) : ''}
        ${tparams.threshold ? kv('Pass threshold', `${(parseFloat(tparams.threshold) * 100).toFixed(0)}% Yes`) : ''}${tparams.veto_threshold ? kv('Veto threshold', `${(parseFloat(tparams.veto_threshold) * 100).toFixed(1)}%`) : ''}</div>`)}
      ${card(`<div class="pad">${kv('Submitted', p.submit ? when(p.submit) : '—')}${kv('Voting started', p.start && !p.start.startsWith('0001') ? when(p.start) : '—')}${kv('Voting ends', p.end && !p.end.startsWith('0001') ? when(p.end) : '—')}${kv('Messages', p.messages.map((m) => esc((m['@type'] || '').split('.').pop())).join(', ') || '—')}</div>`)}
    </div>
    ${p.summary ? card(`<div class="pad"><h2>Description</h2><div class="desc">${esc(p.summary)}</div></div>`) : ''}
    ${p.messages.length ? card(`<div class="pad"><h2>Messages</h2><pre class="m jsonbox">${esc(JSON.stringify(p.messages, null, 2))}</pre></div>`) : ''}`;
  if (voting) ctx.every(1000, async () => document.querySelectorAll('.cd[data-end]').forEach((el) => (el.textContent = left(el.dataset.end))));
}
