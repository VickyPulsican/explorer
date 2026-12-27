// Home: every chain as a card, with live height and Vicky_Pulsican's status
import { CHAINS } from './chains.js';
import { probe, api, idx } from './net.js';
import { esc, fmt } from './util.js';

const card = (c) => `<a class="ccard" href="#/${c.id}/overview" style="--c:${c.color}" data-id="${c.id}">
  <span class="ccard-glow" aria-hidden="true"></span>
  <div class="row sb"><span class="chain-badge big2" style="background:${c.color}">${c.short}${c.logo ? `<img src="${c.logo}" alt="" loading="lazy" data-fallback>` : ''}</span><span class="netchip ${c.network}">${c.network === 'mainnet' ? 'Mainnet' : 'Testnet'}</span></div>
  <div class="col tight"><b class="ccard-name">${esc(c.name)}</b><span class="muted small">${esc(c.symbol)} · ${c.stack || (c.kind === 'evm' ? 'EVM' : c.kind === 'substrate' ? 'Substrate' : 'Cosmos SDK')}</span></div>
  <div class="ccard-stats">
    <div><small>Height</small><b class="hgt"><span class="sk sm"></span></b></div>
    <div><small>Validator</small><b class="ours">${c.ourValoper || c.ourValidatorId ? '<span class="sk sm"></span>' : '<span class="muted">—</span>'}</b></div>
  </div>
  <span class="ccard-go">Open explorer <span aria-hidden="true">→</span></span></a>`;

export function viewHome(ctx) {
  document.title = 'Vicky_Pulsican Explorer · multi-chain';
  const group = (n, t) => { const xs = CHAINS.filter((c) => c.network === n); return xs.length ? `<section class="col"><div class="row sb"><h2 class="grp">${t} <i>${xs.length}</i></h2></div><div class="cgrid">${xs.map(card).join('')}</div></section>` : ''; };
  ctx.main.innerHTML = `
    <section class="hero home-hero">
      <div class="hero-l"><span class="p3d"><img src="assets/pfp3d_bust.png" alt="Vicky_Pulsican" width="178" height="280"></span>
        <div class="hero-t"><span class="eyebrow">Multi-chain explorer</span><h1>Vicky_Pulsican Explorer</h1>
        <p class="sub">Blocks, validators, governance and upgrades for every network we validate, read live from public endpoints. Pick a chain to start.</p></div></div>
      <div class="hero-r"><span class="hero-h">${CHAINS.length}</span><span class="small muted">networks</span></div>
    </section>
    ${group('mainnet', 'Mainnets')}${group('testnet', 'Testnets')}`;
  CHAINS.forEach(async (c) => {
    const el = ctx.main.querySelector(`.ccard[data-id="${c.id}"]`);
    try {
      const h = await probe(c);
      if (!ctx.current()) return;
      const top = Math.max(0, ...h.list.map((e) => e.height || 0));
      el.querySelector('.hgt').innerHTML = top ? `<span class="dot live"></span>${fmt(top)}` : '<span class="bad">offline</span>';
    } catch { el.querySelector('.hgt').innerHTML = '<span class="bad">offline</span>'; }
    if (c.kind === 'qubit' && c.ourValidatorId) {
      try {
        const v = (await idx(c, '/v1/validators')).validators.find((x) => x.id === c.ourValidatorId);
        if (!ctx.current()) return;
        el.querySelector('.ours').innerHTML = !v ? '<span class="muted">—</span>' : v.status === 'active' ? '<span class="ok">● Active</span>' : v.status === 'jailed' ? '<span class="bad">● Jailed</span>' : `<span class="warn">● ${esc(v.status[0].toUpperCase() + v.status.slice(1))}</span>`;
      } catch { el.querySelector('.ours').innerHTML = '<span class="muted">—</span>'; }
      return;
    }
    if (!c.ourValoper) return;
    try {
      const v = (await api(c, `/cosmos/staking/v1beta1/validators/${c.ourValoper}`)).validator;
      if (!ctx.current()) return;
      const ok = v.status === 'BOND_STATUS_BONDED' && !v.jailed;
      el.querySelector('.ours').innerHTML = ok ? '<span class="ok">● Active</span>' : v.jailed ? '<span class="bad">● Jailed</span>' : '<span class="warn">● Inactive</span>';
    } catch { el.querySelector('.ours').innerHTML = '<span class="muted">—</span>'; }
  });
}
