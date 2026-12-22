// Overview extras: project links, market price, liveness risk, chain parameters, node info
import { api, rpc, health } from './net.js';
import { validators, params, blockTime } from './data.js';
import { $, esc, fmt, short, pct, dur, card, kv, avatar, fillAvatars } from './util.js';

const ICONS = {
  web: '<path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  x: '<path d="M4 4l16 16M20 4 4 20" stroke-width="2.2"/>',
  telegram: '<path d="M21 4 3 11l6 2 2 6 3-4 5 4 2-15zM9 13l9-7"/>',
  discord: '<path fill="currentColor" stroke="none" d="M19.3 5.3A17 17 0 0 0 15 4l-.5 1a15.7 15.7 0 0 0-5 0L9 4a17 17 0 0 0-4.3 1.3C2 9.4 1.3 13.3 1.6 17.2A17.2 17.2 0 0 0 6.9 20l1.1-1.8c-.6-.2-1.2-.5-1.8-.9l.4-.3a12.2 12.2 0 0 0 10.8 0l.4.3c-.6.4-1.2.7-1.8.9l1.1 1.8a17.1 17.1 0 0 0 5.3-2.8c.4-4.5-.7-8.4-3.1-11.9ZM8.5 14.8c-1 0-1.9-1-1.9-2.1s.8-2.1 1.9-2.1 1.9 1 1.9 2.1-.8 2.1-1.9 2.1Zm7 0c-1 0-1.9-1-1.9-2.1s.8-2.1 1.9-2.1 1.9 1 1.9 2.1-.8 2.1-1.9 2.1Z"/>',
  github: '<path d="M9 19c-4 1.4-4-2-6-2.5M15 21v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12 12 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>',
};
const LABEL = { web: 'Website', x: 'X (Twitter)', telegram: 'Telegram', discord: 'Discord', github: 'GitHub' };
export const linksRow = (c) => Object.entries(c.links || {}).map(([k, u]) => `<a class="soc" href="${esc(u)}" target="_blank" rel="noopener" aria-label="${c.name} ${LABEL[k] || k}" title="${LABEL[k] || k}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k] || ICONS.web}</svg></a>`).join('');

/* ---------- market (CoinGecko, cached 2 min per chain) ---------- */
const mcache = new Map();
export async function market(id) {
  const c = mcache.get(id); if (c && Date.now() - c.at < 120000) return c.j;
  const r = await fetch(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${id}&sparkline=true&price_change_percentage=24h,7d,30d`);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = (await r.json())[0]; mcache.set(id, { j, at: Date.now() }); return j;
}
const usd = (n) => n >= 1 ? '$' + fmt(n, 2) : '$' + Number(n).toPrecision(4);
const chg = (v, l) => v == null ? '' : `<span class="${v >= 0 ? 'ok' : 'bad'}">${v >= 0 ? '+' : ''}${v.toFixed(2)}%</span> <span class="muted">${l}</span>`;
function spark(pts) {
  if (!pts?.length) return '';
  const w = 520, h = 120, mn = Math.min(...pts), mx = Math.max(...pts), sx = w / (pts.length - 1), sy = (v) => h - 8 - ((v - mn) / (mx - mn || 1)) * (h - 16);
  const d = pts.map((v, i) => `${i ? 'L' : 'M'}${(i * sx).toFixed(1)} ${sy(v).toFixed(1)}`).join(' ');
  const up = pts[pts.length - 1] >= pts[0], col = up ? 'var(--ok)' : 'var(--bad)';
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Price over the last 7 days, ${up ? 'up' : 'down'}"><defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".28"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs><path d="${d} L${w} ${h} L0 ${h}Z" fill="url(#sg)"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}
export async function marketCard(c, el) {
  if (!c.coingecko) { el.remove(); return; }
  try {
    const m = await market(c.coingecko);
    el.innerHTML = `<section class="card market"><div class="mk-l"><span class="eyebrow">Market · ${esc(c.symbol)}</span><b class="mk-price">${usd(m.current_price)}</b>
      <div class="mk-chg">${chg(m.price_change_percentage_24h_in_currency, '24h')} ${chg(m.price_change_percentage_7d_in_currency, '7d')} ${chg(m.price_change_percentage_30d_in_currency, '30d')}</div>
      <div class="small muted">24h low <b>${usd(m.low_24h)}</b> · high <b>${usd(m.high_24h)}</b>${m.market_cap ? ` · market cap <b>$${short(m.market_cap)}</b>` : ''}</div></div>
      <div class="mk-r">${spark(m.sparkline_in_7d?.price)}<span class="small muted">7 days · <a href="https://www.coingecko.com/en/coins/${esc(c.coingecko)}" target="_blank" rel="noopener">CoinGecko</a></span></div></section>`;
  } catch { el.remove(); }
}

/* ---------- liveness risk: who is closest to being jailed ---------- */
export async function liveness(c, el) {
  try {
    const [{ active, window }, p, bt] = await Promise.all([validators(c), params(c), blockTime(c).catch(() => 6)]);
    const minSigned = parseFloat(p.slashing?.min_signed_per_window || 0), allowed = Math.floor(window * (1 - minSigned));
    const top = active.filter((v) => v.missed !== null).sort((a, b) => b.missed - a.missed).slice(0, 7);
    el.innerHTML = card(`<div class="sect row sb"><h2>Validators by missed blocks</h2><span class="small muted">window ${fmt(window)} · ${fmt(allowed)} allowed</span></div>
      <div class="lv">${top.map((v) => { const r = allowed ? v.missed / allowed : 0, col = r > .5 ? 'var(--bad)' : r > .1 ? 'var(--warn)' : 'var(--ok)';
        return `<a class="lv-row" href="#/${c.id}/validator/${v.op}">${avatar(v.moniker, v.identity)}<span class="lv-name"><b>${esc(v.moniker)}</b><small class="muted">≈ ${dur((allowed - v.missed) * bt)} if it stopped now</small></span>
        <span class="lv-m"><b style="color:${col}">${fmt(v.missed)} missed</b><span class="lvbar"><span style="width:${Math.max(1.5, r * 100)}%;background:${col}"></span></span></span></a>`; }).join('') || '<div class="pad muted">No signing data.</div>'}</div>`);
    fillAvatars(el);
  } catch { el.innerHTML = card('<div class="pad muted">Signing data not available from the endpoints in use.</div>'); }
}

/* ---------- chain parameters in themed cards ---------- */
const days = (s) => s ? (parseInt(s) / 86400 >= 1 ? (parseInt(s) / 86400).toFixed(parseInt(s) % 86400 ? 1 : 0) + ' days' : Math.round(parseInt(s) / 3600) + ' hours') : '—';
export async function paramsGrid(c, el) {
  const get = (path) => api(c, path).catch(() => null);
  const [p, mint, infl, pool, dist, gv, gvt] = await Promise.all([params(c).catch(() => ({})), get('/cosmos/mint/v1beta1/params'), get('/cosmos/mint/v1beta1/inflation'), get('/cosmos/distribution/v1beta1/community_pool'), get('/cosmos/distribution/v1beta1/params'), get('/cosmos/gov/v1/params/voting'), get('/cosmos/gov/v1/params/tallying')]);
  const m = mint?.params, d = dist?.params, s = p.slashing, st = p.staking, gp = gv?.params || gv?.voting_params, tp = gvt?.params || gvt?.tally_params;
  const cp = (pool?.pool || []).find((x) => x.denom === c.denom);
  const box = (t, rows) => card(`<div class="sect"><h2>${t}</h2></div><div class="pad kvs">${rows.filter(Boolean).join('') || '<span class="muted">Not available</span>'}</div>`);
  const P = (x, dg = 2) => x == null ? null : (parseFloat(x) * 100).toFixed(dg).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1') + '%';
  el.innerHTML = `<div class="pgrid">
    ${box('Economy', [p.supply != null && kv('Total supply', `${short(p.supply)} ${c.symbol}`), cp && kv('Community pool', `${short(Number(cp.amount.split('.')[0]) / 10 ** c.decimals)} ${c.symbol}`, 'Tokens held by the chain itself. Governance proposals can spend them.'), d && kv('Community tax', P(d.community_tax), 'Share of staking rewards that goes to the community pool before validators and delegators are paid.')])}
    ${box('Staking', [p.bonded != null && kv('Bonded tokens', `${short(p.bonded)} ${c.symbol}`), p.bonded && p.supply && kv('Bonded ratio', pct(p.bonded / p.supply), 'Share of all tokens that is staked. Inflation moves up when this is below the goal and down when above it.'), st && kv('Max validators', st.max_validators, 'Size of the active set: only this many validators, ranked by stake, sign blocks and earn rewards.'), st && kv('Unbonding time', days(st.unbonding_time), 'How long unstaked tokens stay locked before they can be moved. They earn nothing during this time.')])}
    ${box('Inflation', [infl && kv('Current inflation', P(infl.inflation), 'New tokens created per year as a share of the total supply, paid out as staking rewards.'), m && kv('Goal bonded', P(m.goal_bonded), 'The staking ratio the chain aims for. Inflation adjusts to push the bonded ratio towards this.'), m && kv('Inflation range', `${P(m.inflation_min)} – ${P(m.inflation_max)}`, 'New tokens per year, as a share of supply, can only move between these two limits.'), m && kv('Blocks per year', fmt(m.blocks_per_year))])}
    ${box('Governance', [tp && kv('Quorum', P(tp.quorum), "Share of staked tokens that must vote for a proposal's result to count."), tp && kv('Threshold', P(tp.threshold), 'Share of Yes votes (not counting Abstain) a proposal needs to pass.'), tp && kv('Veto threshold', P(tp.veto_threshold), 'If No with veto passes this share, the proposal fails and its deposit is burned.'), gp && kv('Voting period', days(gp.voting_period), 'How long voting stays open after a proposal enters its voting period.')])}
    ${box('Slashing', [s && kv('Signed blocks window', fmt(s.signed_blocks_window), 'Number of recent blocks used to check whether a validator is signing.'), s && kv('Min signed', P(s.min_signed_per_window, 0), 'A validator must sign at least this share of the window, or it is jailed for downtime.'), s && kv('Downtime jail', Math.round(parseInt(s.downtime_jail_duration) / 60) + ' min', 'How long a validator stays jailed after too much downtime before it can unjail.'), s && kv('Slash (down / double)', `${P(s.slash_fraction_downtime)} / ${P(s.slash_fraction_double_sign, 0)}`, 'Share of stake burned for downtime, and for signing two blocks at the same height (that one also bans the validator for good).')])}
    <div id="nodecard"></div></div>`;
  nodeCard(c, $('#nodecard'));
}

/* ---------- node / network ---------- */
async function nodeCard(c, el) {
  const [ni, st] = await Promise.all([api(c, '/cosmos/base/tendermint/v1beta1/node_info').catch(() => null), rpc(c, '/status').catch(() => null)]);
  const av = ni?.application_version || {}, sdk = (av.build_deps || []).find((x) => x.path === 'github.com/cosmos/cosmos-sdk');
  const best = health(c).best;
  el.outerHTML = card(`<div class="sect"><h2>Node / network</h2></div><div class="pad kvs">
    ${kv('Application', esc(av.version || '—'))}${(() => { const full = av.cosmos_sdk_version || sdk?.version || ''; const short = full.replace(/^(v\d+\.\d+\.\d+)-0\.\d{14}-[0-9a-f]{12}$/, '$1').replace(/^(v\d+\.\d+\.\d+(?:-[a-z]+\.?\d*)?).*$/, '$1'); return kv('Cosmos SDK', full ? `<span title="${esc(full)}">${esc(short)}</span>` : '—'); })()}
    ${kv('CometBFT', esc(ni?.default_node_info?.version || st?.node_info?.version || '—'))}
    ${st ? kv('Tx index', st.node_info?.other?.tx_index === 'on' ? '<span class="ok">on</span>' : esc(st.node_info?.other?.tx_index || '—')) : ''}
    ${st?.sync_info?.earliest_block_height ? kv('History from block', fmt(st.sync_info.earliest_block_height)) : ''}
    ${kv('Provider', esc(best?.name || '—'))}</div>`);
}
