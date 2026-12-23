// Delegate with Keplr: builds the transaction by hand (protobuf), Keplr signs it (sign mode DIRECT) and broadcasts it.
import { api, health } from './net.js';
import { $, esc, fmt } from './util.js';

// --- tiny protobuf writer: only what MsgDelegate + TxRaw need ---
const enc = new TextEncoder();
const varint = (n) => { n = BigInt(n); const out = []; do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; out.push(b); } while (n); return out; };
const cat = (...a) => { const r = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of a) { r.set(x, o); o += x.length; } return r; };
const fBytes = (no, bytes) => cat(Uint8Array.from([...varint((no << 3) | 2), ...varint(bytes.length)]), bytes);
const fStr = (no, s) => fBytes(no, enc.encode(s));
const fVar = (no, n) => Uint8Array.from([...varint(no << 3), ...varint(n)]);
const coin = (denom, amount) => cat(fStr(1, denom), fStr(2, String(amount)));
const any = (typeUrl, value) => cat(fStr(1, typeUrl), fBytes(2, value));
const unb64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

function keplrConfig(c, ep) {
  const cur = { coinDenom: c.symbol, coinMinimalDenom: c.denom, coinDecimals: c.decimals };
  const p = c.prefix;
  return {
    chainId: c.chainId, chainName: c.name, rpc: ep.rpc, rest: ep.api,
    bip44: { coinType: c.keplr.coinType },
    bech32Config: { bech32PrefixAccAddr: p, bech32PrefixAccPub: p + 'pub', bech32PrefixValAddr: p + 'valoper', bech32PrefixValPub: p + 'valoperpub', bech32PrefixConsAddr: p + 'valcons', bech32PrefixConsPub: p + 'valconspub' },
    currencies: [cur], feeCurrencies: [{ ...cur, gasPriceStep: c.keplr.gas }], stakeCurrency: cur,
    ...(c.keplr.features ? { features: c.keplr.features } : {}),
  };
}

// --- wallet connection (shared by the top-bar button and the delegate dialog) ---
// Keplr, Leap and Cosmostation all offer the same Keplr-style API, so one code path serves all three.
export const PROVIDERS = [
  { id: 'keplr', icon: 'assets/wallets/keplr.png', name: 'Keplr', get: () => window.keplr, url: 'https://www.keplr.app' },
  { id: 'leap', icon: 'assets/wallets/leap.svg', name: 'Leap', get: () => window.leap, url: 'https://www.leapwallet.io' },
  { id: 'cosmostation', icon: 'assets/wallets/cosmostation.png', name: 'Cosmostation', get: () => window.cosmostation?.providers?.keplr, url: 'https://www.cosmostation.io' },
];
const wallets = {};
const subs = new Set();
export const walletOf = (c) => wallets[c.id]?.key || null;
export const providerOf = (c) => PROVIDERS.find((p) => p.id === wallets[c.id]?.pid) || null;
const prov = (c) => providerOf(c)?.get() || window.keplr;
export const onWallet = (f) => subs.add(f);
const htmlErr = (h) => Object.assign(new Error(h.replace(/<[^>]+>/g, '')), { html: h });
export const errHtml = (e) => e?.html || esc(e?.message || e);
export async function connectWallet(c, pid = 'keplr') {
  const p = PROVIDERS.find((x) => x.id === pid) || PROVIDERS[0], w = p.get();
  if (!w) throw htmlErr(`${p.name} was not found in this browser. Install it from <a href="${p.url}" target="_blank" rel="noopener">${p.url.replace('https://', '')}</a> and reload, or on a phone open this page inside the wallet app's browser.`);
  // the wallet keeps this RPC/REST for the chain, so suggest only our own endpoints, never a third party's
  const ep = c.endpoints.find((e) => e.ours && e.rpc && e.api) || health(c).best || c.endpoints[0];
  if (w.experimentalSuggestChain) await w.experimentalSuggestChain(keplrConfig(c, ep)).catch((e) => { if (pid === 'keplr') throw e; });
  await w.enable(c.chainId);
  const key = await w.getKey(c.chainId);
  if (key.isNanoLedger) throw htmlErr('Ledger accounts cannot sign this kind of transaction here yet. Use a normal account, or delegate from the wallet\'s own staking page.');
  wallets[c.id] = { key, pid: p.id };
  try { sessionStorage.setItem('vp-wallet:' + c.id, p.id); } catch {}
  subs.forEach((f) => f(c, key));
  return key;
}
export const connectKeplr = (c) => connectWallet(c, 'keplr');
export function disconnect(c) { delete wallets[c.id]; try { sessionStorage.removeItem('vp-wallet:' + c.id); } catch {} subs.forEach((f) => f(c, null)); }
// reconnect a wallet the visitor connected earlier in this tab: once per chain per page load,
// and never again if it was declined or the wallet is locked (no popup on every page change)
const tried = new Set();
export function autoReconnect(c) {
  if (tried.has(c.id) || wallets[c.id]) return;
  tried.add(c.id);
  let pid = null; try { pid = sessionStorage.getItem('vp-wallet:' + c.id); } catch {}
  if (pid === '1') pid = 'keplr';
  const p = PROVIDERS.find((x) => x.id === pid);
  if (p && p.get()) connectWallet(c, pid).catch(() => { try { sessionStorage.removeItem('vp-wallet:' + c.id); } catch {} });
}
// picker: resolves with the key, or null if closed
export function pickWallet(c) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog'); d.className = 'modal wpick';
    d.innerHTML = `<form method="dialog" class="col"><div class="row sb"><h2>Connect a wallet</h2><button class="icon-btn" value="x" aria-label="Close">✕</button></div>
      <p class="sub small">Delegation is non-custodial: your wallet signs, your tokens stay yours.</p>
      <div class="col tight">${PROVIDERS.map((p) => `<button type="button" class="wopt" data-p="${p.id}"><img src="${p.icon}" alt="" width="28" height="28"><b>${p.name}</b><span class="chip ${p.get() ? '' : 'ghost'}">${p.get() ? 'Installed' : 'Get it'}</span></button>`).join('')}</div>
      <p class="small" id="werr" role="status"></p></form>`;
    document.body.appendChild(d);
    let done = null;
    d.addEventListener('close', () => { d.remove(); resolve(done); });
    d.querySelectorAll('[data-p]').forEach((b) => b.onclick = async () => {
      const p = PROVIDERS.find((x) => x.id === b.dataset.p);
      if (!p.get()) { window.open(p.url, '_blank', 'noopener'); return; }
      try { b.disabled = true; done = await connectWallet(c, p.id); d.close(); }
      catch (e) { b.disabled = false; d.querySelector('#werr').innerHTML = errHtml(e); }
    });
    d.showModal();
  });
}

export function openDelegate(c, v) {
  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = `<form method="dialog" class="col" id="dform">
    <div class="row sb"><h2>Delegate to ${esc(v.moniker)}</h2><button class="icon-btn" value="x" aria-label="Close">✕</button></div>
    <p class="sub small">Your tokens stay in your wallet's control: delegation is non-custodial and you can redelegate or unbond any time (unbonding takes the chain's unbonding time). Signing happens in your wallet (Keplr, Leap or Cosmostation).</p>
    ${v.overCap ? `<p class="small warn">⚠ ${esc(v.moniker)} already has ${(v.share * 100).toFixed(2)}% of total stake. Spreading stake to smaller validators keeps the network decentralized.</p>` : ''}
    <div class="mini"><small>Wallet</small><b id="dwal">Not connected</b><small id="dbal"></small></div>
    <label class="col tight"><span class="small muted">Amount (${esc(c.symbol)})</span><input id="damt" type="number" min="0" step="any" inputmode="decimal" placeholder="0.0" class="inp"></label>
    <p class="small muted" id="dfee"></p>
    <p class="small" id="dmsg" role="status"></p>
    <div class="row"><button type="button" class="btn" id="dconn">Connect wallet</button><button type="button" class="btn pri" id="dgo" disabled>Delegate</button></div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  const msg = (t, cls = '') => { const m = dlg.querySelector('#dmsg'); m.className = 'small ' + cls; m.innerHTML = t; };
  const gas = c.keplr.gasLimit || 300000, gp = c.keplr.gas.average, feeAmt = gp >= 1 ? BigInt(Math.round(gp)) * BigInt(gas) : BigInt(Math.ceil(gas * gp));
  dlg.querySelector('#dfee').textContent = `Network fee: ${fmt(Number(feeAmt) / 10 ** c.decimals, 6)} ${c.symbol} (gas ${fmt(gas)} × ${c.keplr.gas.average} ${c.denom})`;
  let key = null;
  const show = async (k) => {
    key = k;
    const bal = await api(c, `/cosmos/bank/v1beta1/balances/${key.bech32Address}/by_denom?denom=${c.denom}`).catch(() => null);
    dlg.querySelector('#dwal').textContent = key.bech32Address;
    dlg.querySelector('#dbal').textContent = bal?.balance ? `Available: ${fmt(Number(bal.balance.amount) / 10 ** c.decimals, 4)} ${c.symbol}` : '';
    dlg.querySelector('#dgo').disabled = false;
    dlg.querySelector('#dconn').textContent = 'Connected';
    msg('');
  };
  dlg.querySelector('#dconn').onclick = async () => {
    try { const k = await pickWallet(c); if (k) await show(k); } catch (e) { key = null; msg(errHtml(e), 'warn'); }
  };
  if (wallets[c.id]) show(wallets[c.id].key);
  dlg.querySelector('#dgo').onclick = async () => {
    const amt = parseFloat(dlg.querySelector('#damt').value);
    if (!key || !(amt > 0)) { msg('Enter an amount above 0.', 'warn'); return; }
    const base = BigInt(Math.round(amt * 1e6)) * 10n ** BigInt(c.decimals - 6);
    try {
      dlg.querySelector('#dgo').disabled = true; msg('Preparing…');
      const acc = (await api(c, `/cosmos/auth/v1beta1/accounts/${key.bech32Address}`)).account;
      const a = acc.base_account || acc.base_vesting_account?.base_account || acc;
      const msgDelegate = cat(fStr(1, key.bech32Address), fStr(2, v.op), fBytes(3, coin(c.denom, base)));
      const body = cat(fBytes(1, any('/cosmos.staking.v1beta1.MsgDelegate', msgDelegate)), fStr(2, 'via explorer.vickypulsican.com'));
      const pub = any(c.keplr.pubKeyType || '/cosmos.crypto.secp256k1.PubKey', fBytes(1, key.pubKey));
      const signer = cat(fBytes(1, pub), fBytes(2, fBytes(1, fVar(1, 1))), fVar(3, a.sequence || 0));
      const auth = cat(fBytes(1, signer), fBytes(2, cat(fBytes(1, coin(c.denom, feeAmt)), fVar(2, gas))));
      msg(`Confirm in ${providerOf(c)?.name || 'your wallet'}…`);
      const res = await prov(c).signDirect(c.chainId, key.bech32Address, { bodyBytes: body, authInfoBytes: auth, chainId: c.chainId, accountNumber: BigInt(a.account_number) });
      const raw = cat(fBytes(1, res.signed.bodyBytes), fBytes(2, res.signed.authInfoBytes), fBytes(3, unb64(res.signature.signature)));
      msg('Sending…');
      const hash = await prov(c).sendTx(c.chainId, raw, 'sync');
      const hex = [...hash].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
      msg(`Sent. It is in the chain within a few blocks: <a href="#/${c.id}/tx/${hex}">view transaction</a>.`, 'ok');
    } catch (e) { msg('Not sent: ' + esc(e.message || e), 'bad'); dlg.querySelector('#dgo').disabled = false; }
  };
}
