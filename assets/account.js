import { watchBtn, qrBtn } from './tools.js';
import { api } from './net.js';
import { validators } from './data.js';
import { $, esc, fmt, ago, short, card, stat, errBox, avatar, fillAvatars } from './util.js';
import { decode } from './bech32.js';
import { market } from './overview-extra.js';

export const isEthChain = (c) => c.keplr?.coinType === 60;
export const toHex = (bech) => '0x' + decode(bech).bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

const tok = (c, amt) => Number(BigInt(String(amt || 0).split('.')[0]) / 10n ** BigInt(Math.max(0, c.decimals - 6))) / 1e6;
const show = (c, x) => x.denom === c.denom ? `${fmt(tok(c, x.amount), 4)} ${c.symbol}` : `${fmt(x.amount)} <span class="muted">${esc(x.denom.length > 24 ? x.denom.slice(0, 14) + '…' : x.denom)}</span>`;

async function recentTxs(c, addr) {
  const q = encodeURIComponent(`message.sender='${addr}'`);
  for (const path of [`/cosmos/tx/v1beta1/txs?query=${q}&pagination.limit=10&order_by=ORDER_BY_DESC`, `/cosmos/tx/v1beta1/txs?events=${q}&pagination.limit=10&order_by=ORDER_BY_DESC`]) {
    try { const j = await api(c, path); if (j.tx_responses) return j.tx_responses; } catch {}
  }
  return null;
}

export async function viewAccount(ctx, addr) {
  const c = ctx.chain;
  if (!addr.startsWith(c.prefix + '1')) { ctx.main.innerHTML = card(`<div class="pad soon"><b>Not a ${esc(c.name)} address</b><span class="m muted wrap">${esc(addr)}</span></div>`); return; }
  document.title = `Account ${addr.slice(0, 12)}… · ${c.name} · Vicky_Pulsican Explorer`;
  ctx.main.innerHTML = `<div class="head"><div><h1>Account</h1><p class="sub m wrap">${esc(addr)}</p></div><div class="row hbtns"><button type="button" class="btn" id="cp">Copy address</button>${qrBtn(addr)}${watchBtn(c.id, 'account/' + addr, addr.slice(0, 14) + '…' + addr.slice(-4), 'Account')}</div></div>
    <div class="grid4" id="astats">${['Available', 'Delegated', 'Rewards', 'Unbonding'].map((l) => stat(l, '<span class="sk"></span>', '&nbsp;')).join('')}</div>
    <div class="grid2 ngrid" id="aport"></div>
    <div class="grid2"><div id="adel">${card('<div class="pad muted">Loading delegations…</div>')}</div><div id="abal">${card('<div class="pad muted">Loading balances…</div>')}</div></div>
    <div id="atx">${card('<div class="pad muted">Loading recent transactions…</div>')}</div>`;
  $('#cp').onclick = (e) => navigator.clipboard?.writeText(addr).then(() => { e.target.textContent = 'Copied'; setTimeout(() => (e.target.textContent = 'Copy address'), 1500); });
  let bal, del, rew, unb, vals;
  try {
    [bal, del, rew, unb, vals] = await Promise.all([
      api(c, `/cosmos/bank/v1beta1/balances/${addr}?pagination.limit=200`),
      api(c, `/cosmos/staking/v1beta1/delegations/${addr}?pagination.limit=200`).catch(() => ({ delegation_responses: [] })),
      api(c, `/cosmos/distribution/v1beta1/delegators/${addr}/rewards`).catch(() => ({ rewards: [], total: [] })),
      api(c, `/cosmos/staking/v1beta1/delegators/${addr}/unbonding_delegations`).catch(() => ({ unbonding_responses: [] })),
      validators(c).catch(() => ({ all: [] })),
    ]);
  } catch (e) { ctx.main.insertAdjacentHTML('beforeend', errBox(e)); return; }
  if (!ctx.current()) return;
  const byOp = new Map(vals.all.map((v) => [v.op, v]));
  const native = (arr) => (arr || []).filter((x) => x.denom === c.denom).reduce((a, x) => a + tok(c, x.amount), 0);
  const avail = native(bal.balances);
  const delegated = (del.delegation_responses || []).reduce((a, d) => a + tok(c, d.balance.amount), 0);
  const rewards = native(rew.total);
  const unbonding = (unb.unbonding_responses || []).flatMap((u) => u.entries).reduce((a, e) => a + tok(c, e.balance), 0);
  $('#astats').innerHTML = [
    stat('Available', `${short(avail)} ${c.symbol}`, 'spendable balance'),
    stat('Delegated', `${short(delegated)} ${c.symbol}`, `${(del.delegation_responses || []).length} validator(s)`),
    stat('Rewards', `${short(rewards)} ${c.symbol}`, 'not yet claimed'),
    stat('Unbonding', `${short(unbonding)} ${c.symbol}`, 'released after the unbonding time'),
  ].join('');
  // portfolio + both address formats
  const total = avail + delegated + rewards + unbonding;
  const px = c.coingecko ? await market(c.coingecko).then((m) => m.current_price).catch(() => null) : null;
  if (!ctx.current()) return;
  const seg = [['Available', avail, '#38bdf8'], ['Delegated', delegated, '#2dd4bf'], ['Rewards', rewards, '#fbbf24'], ['Unbonding', unbonding, '#a78bfa']].filter(([, v]) => v > 0);
  const hex = isEthChain(c) ? toHex(addr) : null;
  const cp = (v) => `<button type="button" class="btn sm" data-copy="${esc(v)}">Copy</button>`;
  $('#aport').innerHTML = card(`<div class="sect row sb"><h2>Portfolio</h2><span class="muted small">everything this address holds in ${esc(c.symbol)}</span></div><div class="pad">
      <div class="nbig"><b>${fmt(total, 2)}</b><span>${esc(c.symbol)}${px ? ` · ≈ $${fmt(total * px, 2)}` : ''}</span></div>
      ${total ? `<div class="splitbar">${seg.map(([l, v, col]) => `<span style="flex:${v};--c:${col}" title="${l} ${fmt(v, 2)}"></span>`).join('')}</div>
      <div class="splitlist">${seg.map(([l, v, col]) => `<div><i style="--c:${col}"></i><span>${l} · ${((v / total) * 100).toFixed(1)}%</span><b>${fmt(v, 2)} ${esc(c.symbol)}${px ? ` <span class="muted">≈ $${fmt(v * px, 2)}</span>` : ''}</b></div>`).join('')}</div>` : '<p class="muted">Nothing held yet.</p>'}
      ${px ? `<p class="small muted">Valued at $${px < 1 ? px.toFixed(4) : fmt(px, 2)} per ${esc(c.symbol)} (CoinGecko).</p>` : ''}</div>`)
    + card(`<div class="sect row sb"><h2>Addresses</h2><span class="muted small">${hex ? 'same account, two formats' : 'native format'}</span></div><div class="pad axgrid">
      <div class="axrow"><span class="axk">Cosmos</span><span class="m wrap">${esc(addr)}</span>${cp(addr)}</div>
      ${hex ? `<div class="axrow"><span class="axk">EVM</span><span class="m wrap">${hex}</span>${cp(hex)}</div>
      <p class="small muted">${esc(c.name)} uses Ethereum-style keys, so both formats are the same 20-byte account: one key, one balance. Use the EVM form in MetaMask and the Cosmos form in Keplr or Leap.</p>` : ''}</div>`);
  const rewOf = new Map((rew.rewards || []).map((r) => [r.validator_address, native(r.reward)]));
  const dl = (del.delegation_responses || []).sort((a, b) => tok(c, b.balance.amount) - tok(c, a.balance.amount));
  $('#adel').innerHTML = card(`<div class="sect"><h2>Delegations</h2></div>${dl.length ? `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:46%">Validator</th><th scope="col" style="width:30%" class="r">Amount</th><th scope="col" style="width:24%" class="r">Rewards</th></tr></thead><tbody>
    ${dl.map((d) => { const op = d.delegation.validator_address, v = byOp.get(op);
      return `<tr><td><a class="who" href="#/${c.id}/validator/${op}">${v ? avatar(v.moniker, v.identity) + esc(v.moniker) : `<span class="m">${esc(op.slice(0, 20))}…</span>`}</a></td><td class="r">${fmt(tok(c, d.balance.amount), 2)} ${c.symbol}</td><td class="r muted">${fmt(rewOf.get(op) || 0, 4)}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<div class="pad muted">No delegations.</div>'}`);
  $('#abal').innerHTML = card(`<div class="sect"><h2>Balances</h2></div>${(bal.balances || []).length ? `<div class="pad">${bal.balances.map((x) => `<div class="kv"><span>${x.denom === c.denom ? c.symbol : 'Token'}</span><b>${show(c, x)}</b></div>`).join('')}</div>` : '<div class="pad muted">No balance.</div>'}`);
  fillAvatars(ctx.main);
  const txs = await recentTxs(c, addr);
  if (!ctx.current()) return;
  const typeName = (t) => (t || '').split('.').pop().replace(/^Msg/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  $('#atx').innerHTML = card(`<div class="sect"><h2>Recent transactions sent</h2></div>${txs === null ? '<div class="pad muted">The endpoints in use do not offer a search by address.</div>' : txs.length ? `<div class="tw"><table class="t"><thead><tr><th scope="col" style="width:28%">Hash</th><th scope="col" style="width:32%">Type</th><th scope="col" style="width:14%">Status</th><th scope="col" style="width:12%" class="r">Height</th><th scope="col" style="width:14%" class="r">Time</th></tr></thead><tbody>
    ${txs.map((r) => `<tr><td><a class="m" href="#/${c.id}/tx/${r.txhash}">${r.txhash.slice(0, 10)}…${r.txhash.slice(-6)}</a></td><td>${esc([...new Set((r.tx?.body?.messages || []).map((m) => typeName(m['@type'])))].join(', '))}</td><td>${r.code === 0 ? '<span class="ok">● Success</span>' : '<span class="bad">● Failed</span>'}</td><td class="r"><a class="m" href="#/${c.id}/block/${r.height}">${fmt(r.height)}</a></td><td class="r muted">${r.timestamp ? ago(r.timestamp) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="pad muted">No transactions sent from this address.</div>'}`);
}
