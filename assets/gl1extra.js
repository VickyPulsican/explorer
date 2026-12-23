// GenesisL1 extras on the overview: holders, staked share, wL1 on Base (DexScreener) and
// traffic on our public endpoints (gl1-stats.json written on each RPC node by scripts/gl1stats.py).
import { params } from './data.js';
import { $, esc, fmt, short, card, icon } from './util.js';

const bytes = (b) => b >= 1e9 ? fmt(b / 1e9, 2) + ' GB' : b >= 1e6 ? fmt(b / 1e6, 1) + ' MB' : b >= 1e3 ? fmt(b / 1e3, 0) + ' KB' : fmt(b) + ' B';
const j = (u, ms = 8000) => { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms); return fetch(u, { signal: ctl.signal }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).finally(() => clearTimeout(t)); };
const IC = { users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', swap: 'M7 7h13l-3-3M17 17H4l3 3', srv: 'M4 5h16v5H4zM4 14h16v5H4zM8 7.5h.01M8 16.5h.01' };

const spark = (h, col) => {
  const m = Math.max(1, ...h), w = 100, pts = h.map((v, i) => `${(i / (h.length - 1)) * w},${30 - (v / m) * 28}`).join(' ');
  return `<svg class="gspark" viewBox="0 0 ${w} 30" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,30 ${pts} ${w},30" fill="${col}" fill-opacity=".14"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
};

export async function gl1Extras(c, el) {
  if (!el) return;
  el.innerHTML = `<section class="gx">
    <div class="gx-row" id="gx-top">${['Holders', 'Staked', 'wL1 on Base'].map((l) => `<div class="gx-c"><span class="gx-l">${l}</span><b><span class="sk"></span></b></div>`).join('')}</div>
    <div id="gx-rpc"></div></section>`;
  const [p, dex, ...stats] = await Promise.all([
    params(c).catch(() => null),
    c.dex ? j(`https://api.dexscreener.com/latest/dex/pairs/${c.dex.chain}/${c.dex.pair}`).then((x) => x.pair || x.pairs?.[0]).catch(() => null) : null,
    ...(c.statsUrls || []).map((u) => j(u).catch(() => null)),
  ]);
  if (!el.isConnected) return;
  const h = stats.find((s) => s?.holders)?.holders;
  const pct = p?.bonded && p?.supply ? (p.bonded / p.supply) * 100 : null;
  const chg = dex ? Number(dex.priceChange?.h24 || 0) : 0;
  $('#gx-top').innerHTML = `
    <div class="gx-c"><span class="gx-ic" style="--c:#38bdf8">${icon(IC.users, 16)}</span><span class="gx-l">L1 holders</span>
      <b>${h ? fmt(h.at_least_1) : '—'}</b><small>${h ? `wallets with 1+ ${esc(c.symbol)} in wallet or staked · ${fmt(h.at_least_1000)} hold 1,000+${h.stakers ? ` · ${fmt(h.stakers)} stakers` : ''}` : 'counted from our node every 6 hours'}</small></div>
    <div class="gx-c"><span class="gx-ic" style="--c:#2dd4bf">${icon(IC.lock, 16)}</span><span class="gx-l">Total ${esc(c.symbol)} staked</span>
      <b>${p?.bonded ? short(p.bonded) : '—'}${pct ? ` <em>${pct.toFixed(1)}%</em>` : ''}</b><small>${p?.supply ? `of ${short(p.supply)} ${esc(c.symbol)} supply` : '&nbsp;'}</small>
      ${pct ? `<div class="gx-bar"><span style="width:${pct.toFixed(1)}%"></span></div>` : ''}</div>
    <div class="gx-c"><span class="gx-ic" style="--c:#a78bfa">${icon(IC.swap, 16)}</span><span class="gx-l">${esc(c.dex?.label || 'DEX price')}</span>
      ${dex ? `<b>$${Number(dex.priceUsd).toFixed(4)} <em class="${chg >= 0 ? 'ok' : 'bad'}">${chg >= 0 ? '▲' : '▼'} ${Math.abs(chg).toFixed(2)}%</em></b>
      <small>liquidity $${short(dex.liquidity?.usd || 0)} · 24h volume $${short(dex.volume?.h24 || 0)} · ${dex.txns?.h24?.buys ?? 0} buys / ${dex.txns?.h24?.sells ?? 0} sells</small>
      <div class="gx-links"><a href="${esc(dex.url)}" target="_blank" rel="noopener">DexScreener ↗</a><a href="https://app.uniswap.org/explore/pools/base/${esc(c.dex.pair)}" target="_blank" rel="noopener">Uniswap pool ↗</a></div>` : '<b>—</b><small>DexScreener did not answer</small>'}</div>`;
  const ok = stats.filter((s) => s?.traffic?.total);
  if (!ok.length) { $('#gx-rpc').innerHTML = ''; return; }
  const sum = ok.reduce((a, s) => ({ r: a.r + s.traffic.total.requests, b: a.b + s.traffic.total.bytes }), { r: 0, b: 0 });
  $('#gx-rpc').innerHTML = card(`<div class="sect row sb"><div><h2>Our public endpoints · last 24 h</h2><span class="muted small">GL1Infra RPC, REST, EVM and WebSocket endpoints, read from the servers' own access logs</span></div>
      <div class="gx-sum"><b>${fmt(sum.r)}</b> requests · <b>${bytes(sum.b)}</b> served</div></div>
    <div class="pad gx-nodes">${ok.map((s, i) => { const t = s.traffic, col = i ? '#a78bfa' : '#2dd4bf', sv = Object.entries(t.services).filter(([, v]) => v.requests);
      const mx = Math.max(1, ...sv.map(([, v]) => v.requests));
      return `<div class="gx-node" style="--c:${col}"><div class="row sb"><span class="gx-nn">${icon(IC.srv, 15)} ${esc(s.node)}</span><span class="muted small">updated ${Math.max(0, Math.round((Date.now() / 1000 - s.updated) / 60))} min ago</span></div>
        <div class="gx-k"><div><b>${fmt(t.total.requests)}</b><small>requests</small></div><div><b>${fmt(t.total.unique_ips)}</b><small>unique clients</small></div><div><b>${bytes(t.total.bytes)}</b><small>data served</small></div></div>
        ${spark(t.hourly, col)}<div class="row sb small muted"><span>−24 h</span><span>now</span></div>
        <div class="gx-svc">${sv.map(([k, v]) => `<div><span>${k.toUpperCase()}</span><i><u style="width:${(v.requests / mx) * 100}%"></u></i><b>${fmt(v.requests)}</b></div>`).join('')}</div></div>`; }).join('')}</div>`);
}
