// Uptime: every active validator with its signatures over the last N blocks, updated live.
import { validators, latestBlock, block, blockTime } from './data.js';
import { $, esc, fmt, card, errBox, avatar, fillAvatars, b64hex, icon } from './util.js';

const N = 50;

export async function viewUptime(ctx) {
  const c = ctx.chain;
  const IC = { a: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z', g: 'M20 6 9 17l-5-5', r: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z' };
  const ticks = Array.from({ length: 11 }, (_, i) => { const a = Math.PI * (1 - i / 10), r1 = 92, r2 = i % 5 ? 97 : 100; return `<line class="tk" x1="${100 + r1 * Math.cos(a)}" y1="${104 - r1 * Math.sin(a)}" x2="${100 + r2 * Math.cos(a)}" y2="${104 - r2 * Math.sin(a)}"/>`; }).join('');
  ctx.main.innerHTML = `<div class="head"><div><h1>Uptime</h1><p class="sub">Live signatures of every active validator over the last ${N} blocks.</p></div></div>
    <section class="uhero">
      <div class="ug"><svg viewBox="0 0 200 112" aria-hidden="true"><defs><linearGradient id="ugg" x1="0" x2="1"><stop offset="0" stop-color="#0d9488"/><stop offset=".6" stop-color="#2dd4bf"/><stop offset="1" stop-color="#a7fff1"/></linearGradient></defs>
        ${ticks}<path class="trk" d="M22 104 A78 78 0 0 1 178 104" pathLength="100"/><path class="val" id="ugv" d="M22 104 A78 78 0 0 1 178 104" pathLength="100" stroke-dasharray="0 100"/></svg>
        <div class="ugt"><b id="ugp">—</b><small>Network signing</small></div></div>
      <div class="usky"><div class="hdr"><span class="live"><i></i>Live <b id="ulive">—</b></span><span>Network participation per block</span></div>
        <div class="sigstrip" id="usky">${'<span class="sb wait"></span>'.repeat(N)}</div>
        <div class="ft"><span id="uold"></span><span id="unew"></span></div></div>
      <div class="ust">${[['a', 'Active validators'], ['g', 'Signed every block'], ['r', 'Missed at least one']].map(([k, l]) => `<div class="ustat"><span class="ic ${k}">${icon(IC[k], 16)}</span><div><b>—</b><small>${l}</small></div></div>`).join('')}</div>
    </section>
    <div class="utools"><div class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-uf="all">All</button><button type="button" role="tab" aria-selected="false" data-uf="miss">Missing blocks</button></div>
      <div class="row"><div class="tabs" role="tablist" aria-label="Layout"><button type="button" role="tab" data-uv="list">List</button><button type="button" role="tab" data-uv="grid">All on one screen</button></div><label class="filter"><span class="sr">Filter validators</span><input id="uf" type="search" placeholder="Filter by name" autocomplete="off"></label>
      <span class="siglegend small muted"><i class="s"></i>signed <i class="p"></i>proposed <i class="m"></i>missed</span></div></div>
    <div id="ugrid" class="ulist">${card('<div class="pad muted">Loading validators…</div>')}</div>`;
  let data;
  try { data = await validators(c); } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); return; }
  if (!ctx.current()) return;
  const vals = data.active.filter((v) => v.hex);
  // per validator: array of N states ('', 's', 'p', 'm'), oldest first
  const st = new Map(vals.map((v) => [v.hex, Array(N).fill('')]));
  const heights = [];
  const totalTok = vals.reduce((t, v) => t + Number(v.tokens || 0), 0);
  const maxTok = Math.max(...vals.map((v) => Number(v.tokens || 0)), 1);
  const share = (v) => totalTok ? (Number(v.tokens || 0) / totalTok) * 100 : 0;
  $('#ugrid').innerHTML = vals.map((v) => `<a class="urow${v.op === c.ourValoper ? ' mine' : ''}" href="#/${c.id}/validator/${v.op}" data-h="${v.hex}" data-name="${esc(v.moniker.toLowerCase())}">
      <span class="urk">${String(v.rank).padStart(2, '0')}</span>
      <span class="uav">${avatar(v.moniker, v.identity, 'sm')}</span>
      <span class="un"><b>${esc(v.moniker)}</b><small><i class="upw"><i style="width:${((Number(v.tokens || 0) / maxTok) * 100).toFixed(1)}%"></i></i>${share(v).toFixed(2)}% power</small></span>
      <span class="sigstrip">${'<span class="sb wait"></span>'.repeat(N)}</span>
      <span class="upct"><b>…</b><small class="ul">loading</small></span></a>`).join('');
  fillAvatars($('#ugrid'));
  let only = 'all';
  const applyFilter = () => { const q = $('#uf').value.trim().toLowerCase(); $('#ugrid').querySelectorAll('.urow').forEach((el) => { el.hidden = (q && !el.dataset.name.includes(q)) || (only === 'miss' && el.dataset.miss !== '1'); }); };
  $('#uf').oninput = applyFilter;
  ctx.main.querySelectorAll('[data-uf]').forEach((b) => b.onclick = () => { only = b.dataset.uf; ctx.main.querySelectorAll('[data-uf]').forEach((x) => x.setAttribute('aria-selected', x === b)); applyFilter(); });
  const setView = (v) => { $('#ugrid').classList.toggle('ucompact', v === 'grid'); ctx.main.querySelectorAll('[data-uv]').forEach((x) => x.setAttribute('aria-selected', x.dataset.uv === v)); try { localStorage.setItem('vp-uview', v); } catch {} };
  let view = 'list'; try { view = localStorage.getItem('vp-uview') || 'list'; } catch {}
  setView(view);
  ctx.main.querySelectorAll('[data-uv]').forEach((b) => b.onclick = () => setView(b.dataset.uv));
  const sky = $('#usky').children;
  const draw = () => {
    let perfect = 0, missAny = 0, sig = 0, tot = 0;
    const col = Array.from({ length: N }, () => [0, 0]);
    for (const el of $('#ugrid').children) {
      const a = st.get(el.dataset.h); if (!a) continue;
      const bars = el.querySelector('.sigstrip').children;
      a.forEach((x, i) => { const k = 'sb ' + (x || 'wait'); if (bars[i].className !== k) bars[i].className = k; if (x) { col[i][1]++; if (x !== 'm') col[i][0]++; } });
      const seen = a.filter(Boolean).length, miss = a.filter((x) => x === 'm').length;
      if (!seen) continue;
      const pctv = ((seen - miss) / seen) * 100;
      sig += seen - miss; tot += seen;
      miss ? missAny++ : perfect++;
      el.dataset.miss = miss ? '1' : '0';
      const av = el.querySelector('.uav');
      av.style.setProperty('--p', pctv.toFixed(1));
      av.style.setProperty('--c', miss === 0 ? '#2dd4bf' : pctv >= 90 ? '#fbbf24' : '#f43f5e');
      el.querySelector('.upct b').textContent = (pctv === 100 ? '100' : pctv.toFixed(1)) + '%';
      const ul = el.querySelector('.ul'); ul.textContent = miss ? `${miss} missed` : 'all signed'; ul.className = 'ul' + (miss ? ' bad' : '');
    }
    col.forEach(([ok, n], i) => {
      if (!n) { sky[i].className = 'sb wait'; sky[i].style.height = ''; return; }
      const f = ok / n;
      const k = 'sb ' + (f === 1 ? 's' : f >= 0.9 ? 'p' : 'm'); if (sky[i].className !== k) sky[i].className = k;
      sky[i].style.height = (35 + 65 * Math.max(0, (f - 0.6) / 0.4)).toFixed(0) + '%';
      sky[i].title = `${fmt(heights[i] ?? 0)} · ${ok}/${n} signed`;
    });
    const b = ctx.main.querySelectorAll('.ust b');
    b[0].textContent = fmt(vals.length);
    if (tot) {
      const r = (sig / tot) * 100;
      b[1].textContent = fmt(perfect); b[2].textContent = fmt(missAny);
      $('#ugp').textContent = r.toFixed(2) + '%';
      $('#ugv').setAttribute('stroke-dasharray', `${r.toFixed(2)} 100`);
    }
    if (heights.length) { $('#ulive').textContent = '#' + fmt(heights[heights.length - 1]); $('#uold').textContent = '#' + fmt(heights[0]); $('#unew').textContent = 'newest'; }
    if (only === 'miss') applyFilter();
  };
  // each block is needed twice (as h and as h+1): fetch it once
  const bc = new Map();
  const blk = (h) => { if (!bc.has(h)) { bc.set(h, block(c, h).catch((e) => { bc.delete(h); throw e; })); if (bc.size > 80) bc.delete(bc.keys().next().value); } return bc.get(h); };
  // signatures for height h are in block h+1's last_commit
  const read = async (h) => {
    const [b, cur] = await Promise.all([blk(h + 1), blk(h)]);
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
  for (let i = 0; i < hs.length; i += 17) {
    if (!ctx.current()) return;
    const rs = await Promise.all(hs.slice(i, i + 17).map((h) => read(h).catch(() => ({ h, signed: null }))));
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
