// Uptime: every active validator with its signatures over the last N blocks, updated live.
import { validators, latestBlock, block, blockTime } from './data.js';
import { $, esc, fmt, card, errBox, avatar, fillAvatars, b64hex } from './util.js';

const N = 50;

export async function viewUptime(ctx) {
  const c = ctx.chain;
  ctx.main.innerHTML = `<div class="head"><div><h1>Uptime</h1><p class="sub">Signatures of every active validator over the last ${N} blocks, updated live. The number is missed blocks in the slashing window.</p></div>
    <div class="row upt-tools"><label class="filter"><span class="sr">Filter validators</span><input id="uf" type="search" placeholder="Filter by name" autocomplete="off"></label>
    <span class="siglegend"><i class="s"></i>signed <i class="p"></i>proposed <i class="m"></i>missed</span></div></div>
    <div id="uhead" class="sub small"></div>
    <div id="ugrid" class="ugrid">${card('<div class="pad muted">Loading validators…</div>')}</div>`;
  let data;
  try { data = await validators(c); } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); return; }
  if (!ctx.current()) return;
  const vals = data.active.filter((v) => v.hex);
  // per validator: array of N states ('', 's', 'p', 'm'), oldest first
  const st = new Map(vals.map((v) => [v.hex, Array(N).fill('')]));
  const heights = [];
  $('#ugrid').innerHTML = vals.map((v) => `<a class="ucell${v.op === c.ourValoper ? ' mine' : ''}" href="#/${c.id}/validator/${v.op}" data-h="${v.hex}" data-name="${esc(v.moniker.toLowerCase())}">
      <span class="uh">${avatar(v.moniker, v.identity, 'sm')}<b>${v.rank}. ${esc(v.moniker)}</b><i class="${v.missed > 0 ? 'bad' : 'ok'}">${v.missed === null ? '—' : fmt(v.missed)}</i></span>
      <span class="sigstrip ustrip">${'<span class="sb wait"></span>'.repeat(N)}</span></a>`).join('');
  fillAvatars($('#ugrid'));
  $('#uf').oninput = () => { const q = $('#uf').value.trim().toLowerCase(); $('#ugrid').querySelectorAll('.ucell').forEach((el) => { el.hidden = q && !el.dataset.name.includes(q); }); };

  const draw = () => {
    for (const el of $('#ugrid').children) {
      const a = st.get(el.dataset.h); if (!a) continue;
      const bars = el.querySelector('.sigstrip').children;
      a.forEach((x, i) => { bars[i].className = 'sb ' + (x || 'wait'); });
    }
    if (heights.length) $('#uhead').textContent = `Blocks ${fmt(heights[0])} – ${fmt(heights[heights.length - 1])} · ${vals.length} active validators`;
  };
  // signatures for height h are in block h+1's last_commit
  const read = async (h) => {
    const [b, cur] = await Promise.all([block(c, h + 1), block(c, h)]);
    const signed = new Set((b.last_commit?.signatures || []).filter((x) => x.validator_address && x.block_id_flag !== 'BLOCK_ID_FLAG_ABSENT').map((x) => b64hex(x.validator_address)));
    const prop = cur.header?.proposer_address ? b64hex(cur.header.proposer_address) : '';
    return { h, signed, prop };
  };
  const push = (r) => {
    heights.push(r.h); if (heights.length > N) heights.shift();
    for (const [hex, a] of st) { a.push(!r.signed.has(hex) ? 'm' : hex === r.prop ? 'p' : 's'); if (a.length > N) a.shift(); }
  };

  let top;
  try { top = +(await latestBlock(c)).header.height - 1; } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); return; }
  const hs = Array.from({ length: N }, (_, i) => top - N + 1 + i);
  for (let i = 0; i < hs.length; i += 10) {
    if (!ctx.current()) return;
    const rs = await Promise.all(hs.slice(i, i + 10).map((h) => read(h).catch(() => ({ h, signed: null }))));
    rs.forEach((r) => { if (r.signed) push(r); else { heights.push(r.h); for (const a of st.values()) { a.push(''); if (a.length > N) a.shift(); } } });
    draw();
  }
  // live: follow new blocks
  let last = top, bt = 6;
  try { bt = await blockTime(c); } catch {}
  const tick = async () => {
    if (!ctx.current()) return;
    try {
      const now = +(await latestBlock(c)).header.height - 1;
      for (let h = last + 1; h <= now && h <= last + 5; h++) { const r = await read(h).catch(() => null); if (r) push(r); }
      if (now > last) { last = Math.min(now, last + 5); draw(); }
    } catch {}
    setTimeout(tick, Math.max(3000, bt * 1000));
  };
  setTimeout(tick, Math.max(3000, bt * 1000));
}
