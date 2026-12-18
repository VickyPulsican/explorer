import { api } from './net.js';
import { latestBlock, blockTime } from './data.js';
import { $, esc, fmt, card, kv, errBox, dur } from './util.js';

const fullTime = (d) => ({
  pkt: d.toLocaleString('en-GB', { timeZone: 'Asia/Karachi', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' PKT',
  utc: d.toLocaleString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' UTC',
});
// plan.info is often JSON: {"binaries":{"linux/amd64":"https://…?checksum=sha256:…"}}
function parseInfo(info) {
  if (!info) return {};
  try {
    const j = JSON.parse(info), url = j.binaries?.['linux/amd64'] || j.binaries?.['any'] || '';
    const [u, q] = url.split('?checksum=');
    return { url: u, sum: q?.replace(/^sha256:/, ''), raw: info };
  } catch { return { url: /^https?:\/\//.test(info) ? info : '', raw: info }; }
}

async function history(c) {
  let props = [];
  try { props = (await api(c, '/cosmos/gov/v1/proposals?proposal_status=PROPOSAL_STATUS_PASSED&pagination.limit=100&pagination.reverse=true')).proposals || []; } catch {
    try { props = (await api(c, '/cosmos/gov/v1beta1/proposals?proposal_status=PROPOSAL_STATUS_PASSED&pagination.limit=100&pagination.reverse=true')).proposals || []; } catch {}
  }
  const plans = [];
  for (const p of props) {
    const msgs = p.messages || (p.content ? [p.content] : []);
    for (const m of msgs) { const plan = m.plan || m.content?.plan; if (plan?.name) plans.push({ id: p.id || p.proposal_id, name: plan.name, height: +plan.height, end: p.voting_end_time }); }
  }
  await Promise.all(plans.map(async (x) => { try { const j = await api(c, `/cosmos/upgrade/v1beta1/applied_plan/${encodeURIComponent(x.name)}`); x.applied = +j.height || 0; } catch { x.applied = null; } }));
  return plans;
}

export async function viewUpgrades(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Upgrade board</h1><p class="sub">Every ${esc(c.name)} upgrade in one place: when it happens, what to install and how to check it. Times in PKT and UTC.</p></div></div>
    <div id="next">${card('<div class="pad muted">Checking for a scheduled upgrade…</div>')}</div><div id="hist"></div>`;
  let plan, top, bt, ver;
  try {
    [plan, top, bt, ver] = await Promise.all([
      api(c, '/cosmos/upgrade/v1beta1/current_plan').then((j) => j.plan),
      latestBlock(c).then((b) => +b.header.height),
      blockTime(c).catch(() => 6),
      api(c, '/cosmos/base/tendermint/v1beta1/node_info').then((j) => j.application_version?.version).catch(() => null),
    ]);
  } catch (e) { $('#next').innerHTML = errBox(e); return; }
  if (!ctx.current()) return;
  const bin = c.binary || 'appd', svc = c.service || bin;
  if (plan?.height) {
    const H = +plan.height, info = parseInfo(plan.info);
    const draw = () => {
      const left = Math.max(0, H - top), eta = new Date(Date.now() + left * bt * 1000), t = fullTime(eta), s = left * bt;
      const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = Math.floor(s % 60);
      $('#cdown').innerHTML = [[d, 'days'], [h, 'hours'], [m, 'min'], [sec, 'sec']].map(([v, l]) => `<div class="cdbox"><b>${String(v).padStart(2, '0')}</b><small>${l}</small></div>`).join('');
      $('#eta').innerHTML = `${kv('Estimated time (PKT)', t.pkt)}${kv('Estimated time (UTC)', t.utc)}${kv('Blocks left', `${fmt(left)} · at ${bt.toFixed(2)} s/block`)}${kv('Current height', fmt(top))}`;
    };
    $('#next').innerHTML = `<section class="card upg"><div class="row sb"><div class="col tight"><span class="chip warn">Upgrade scheduled</span><h2 class="upname">${esc(plan.name)}</h2>
        <p class="sub">Chain halts at height <b class="m">${fmt(H)}</b>. Install the new binary before then.</p></div><div class="cdown" id="cdown" aria-label="Estimated time left"></div></div>
      <div class="grid2"><div class="pad0" id="eta"></div><div class="pad0">${kv('Running now', ver ? esc(ver) : '—')}${info.url ? kv('Release', `<a class="wrap" href="${esc(info.url)}" target="_blank" rel="noopener nofollow">${esc(info.url.split('/').slice(-3).join('/'))}</a>`) : ''}${info.sum ? kv('SHA-256', `<span class="m wrap">${esc(info.sum)}</span>`) : ''}</div></div>
      <div><h3>Upgrade steps</h3><div class="code m"><div class="cm"># 1. download the new binary and check its checksum${info.sum ? '' : ' against the release notes'}</div><div>${info.url ? `wget -O ${bin}-new ${esc(info.url)}` : `# build or download ${esc(plan.name)} (see the release)`}</div><div>sha256sum ${bin}-new${info.sum ? `   <span class="cm"># must be ${esc(info.sum.slice(0, 16))}…</span>` : ''}</div>
        <div class="cm"># 2. when the node halts at ${fmt(H)}, swap the binary and start it</div><div>sudo systemctl stop ${svc} &amp;&amp; sudo install -m 755 ${bin}-new /usr/local/bin/${bin} &amp;&amp; sudo systemctl start ${svc}</div>
        <div class="cm"># 3. check the version and that blocks move again</div><div>${bin} version &amp;&amp; journalctl -u ${svc} -f -o cat</div></div>
        ${info.raw && !info.url ? `<p class="sub small">Plan info: <span class="wrap">${esc(info.raw)}</span></p>` : ''}
        <div class="row"><a class="btn" href="${esc(c.guide)}" target="_blank" rel="noopener">Full upgrade guide ↗</a></div></div></section>`;
    draw();
    let last = Date.now();
    ctx.every(1000, async () => { if (Date.now() - last > 6000) { last = Date.now(); top = +(await latestBlock(c)).header.height; } draw(); });
  } else {
    $('#next').innerHTML = card(`<div class="pad row sb"><div class="col tight"><span class="chip">No upgrade scheduled</span><p class="sub">The chain has no upgrade plan right now. A new one shows here with a countdown as soon as its proposal passes.</p></div><div class="col tight r">${kv('Running now', ver ? esc(ver) : '—')}${kv('Current height', fmt(top))}</div></div>`);
  }
  const hs = await history(c);
  if (!ctx.current()) return;
  $('#hist').innerHTML = card(`<div class="sect"><h2>Upgrade history</h2></div>${hs.length ? `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:26%">Upgrade</th><th scope="col" style="width:18%" class="r">Height</th><th scope="col" style="width:16%">Proposal</th><th scope="col" style="width:20%">Status</th><th scope="col" style="width:20%" class="r">Voting ended</th></tr></thead><tbody>
    ${hs.map((x) => `<tr><td><b>${esc(x.name)}</b></td><td class="r"><a class="m" href="#/${c.id}/block/${x.height}">${fmt(x.height)}</a></td><td><a href="#/${c.id}/proposal/${esc(x.id)}">#${esc(x.id)}</a></td><td>${x.applied ? '<span class="chip">Done</span>' : x.height > top ? '<span class="chip warn">Upcoming</span>' : '<span class="chip grey">Not confirmed</span>'}</td><td class="r muted">${x.end ? new Date(x.end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="pad muted">No upgrade proposals found on this chain.</div>'}`);
}
