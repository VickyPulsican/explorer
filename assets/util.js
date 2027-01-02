export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (n, d = 0) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
export const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - new Date(t)) / 1000)); return s < 60 ? s + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; };
export const b64hex = (b) => [...atob(b)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
export const amount = (c, raw) => Number(BigInt(String(raw || 0).split('.')[0]) / 10n ** BigInt(Math.max(0, c.decimals - 2))) / 100;
export const short = (n) => n >= 1e9 ? fmt(n / 1e9, 2) + 'B' : n >= 1e6 ? fmt(n / 1e6, 2) + 'M' : n >= 1e3 ? fmt(n / 1e3, 1) + 'K' : fmt(n, 2);
export const initials = (n) => { const w = String(n).split(/[\s_\-.]+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : String(n).slice(0, 2)).toUpperCase(); };
// percent without useless trailing zeros: 67.00% → 67%, 33.40% → 33.4%, 52.88% stays
export const pct = (x, d = 2) => (x * 100).toFixed(d).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1') + '%';
export const dur = (sec) => { sec = Math.max(0, Math.round(sec)); const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60); return d ? `${d} d ${h} h` : h ? `${h} h ${m} m` : `${m} m`; };
export const icon = (d, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
export const card = (inner, cls = '') => `<section class="card ${cls}">${inner}</section>`;
export const stat = (label, value, note, extra = '', ico = '') => `<div class="card stat">${ico ? `<span class="sico" aria-hidden="true">${icon(ico, 18)}</span>` : ''}<span class="lbl">${label}</span><span class="val">${value}</span><span class="note">${note}</span>${extra}</div>`;
export const bar = (p, color = 'var(--accent)') => `<div class="bar"><span style="width:${Math.max(0, Math.min(100, p))}%;background:${color}"></span></div>`;
export const tip = (t) => t ? ` <span class="tip" tabindex="0" role="note" aria-label="${esc(t)}" data-tip="${esc(t)}">?</span>` : '';
export const kv = (k, v, t = '') => `<div class="kv"><span>${k}${tip(t)}</span><b>${v}</b></div>`;
export const errBox = (e) => card(`<div class="pad err">Could not load data from any endpoint (${esc(e.message || e)}). It retries on its own; the Endpoints page shows which ones answer.</div>`);
const colors = ['#4f46e5', '#b45309', '#0e7490', '#be185d', '#4d7c0f', '#7c3aed', '#9f1239', '#155e75'];
export const avatarColor = (s) => colors[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % colors.length];
// avatar: Keybase picture when the validator set an identity, initials otherwise
const kb = new Map();
export function keybase(identity) {
  if (!identity || identity.length !== 16) return Promise.resolve(null);
  if (kb.has(identity)) return kb.get(identity);
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem('kb:' + identity) || 'null'); } catch {}
  if (cached && Date.now() - cached.at < 7 * 86400000) { const p = Promise.resolve(cached.url); kb.set(identity, p); return p; }
  const p = fetch(`https://keybase.io/_/api/1.0/user/lookup.json?key_suffix=${identity}&fields=pictures`)
    .then((r) => r.json()).then((j) => j?.them?.[0]?.pictures?.primary?.url || null).catch(() => null)
    .then((url) => { try { localStorage.setItem('kb:' + identity, JSON.stringify({ url, at: Date.now() })); } catch {} return url; });
  kb.set(identity, p);
  return p;
}
export const avatar = (moniker, identity, cls = '') => moniker === 'Vicky_Pulsican' ? `<span class="av pic own ${cls}" style="background-image:url(assets/avatar.png)" role="img" aria-label="Vicky_Pulsican"></span>` : `<span class="av ${cls}" data-kb="${esc(identity || '')}" style="background:${moniker === 'Vicky_Pulsican' ? '#007a60' : avatarColor(moniker)}">${esc(initials(moniker))}</span>`;
// Keybase pictures are ~360px; shrinking them to 22-72px in one step looks grainy. Load once, halve step by step
// (smooth), then draw at the exact size x screen density. Works without CORS (the canvas is only shown, never read).
const kbImg = new Map();
function loadImg(url) {
  if (!kbImg.has(url)) kbImg.set(url, new Promise((ok, no) => { const i = new Image(); i.decoding = 'async'; i.onload = () => ok(i); i.onerror = no; i.src = url; }));
  return kbImg.get(url);
}
function crispAvatar(el, url) {
  loadImg(url).then((img) => {
    const css = el.getBoundingClientRect().width || 26, px = Math.max(16, Math.round(css * Math.min(3, window.devicePixelRatio || 1)));
    let src = img, w = img.naturalWidth, h = img.naturalHeight; const side = Math.min(w, h);
    let cur = document.createElement('canvas'); cur.width = cur.height = side;
    let cx = cur.getContext('2d'); cx.drawImage(src, (w - side) / 2, (h - side) / 2, side, side, 0, 0, side, side);
    let size = side;
    while (size / 2 >= px) {
      const n = document.createElement('canvas'); n.width = n.height = Math.floor(size / 2);
      const nx = n.getContext('2d'); nx.imageSmoothingEnabled = true; nx.imageSmoothingQuality = 'high';
      nx.drawImage(cur, 0, 0, size, size, 0, 0, n.width, n.height); cur = n; size = n.width;
    }
    const out = document.createElement('canvas'); out.width = out.height = px;
    const ox = out.getContext('2d'); ox.imageSmoothingEnabled = true; ox.imageSmoothingQuality = 'high';
    ox.drawImage(cur, 0, 0, size, size, 0, 0, px, px);
    out.className = 'av-img'; out.setAttribute('aria-hidden', 'true');
    el.textContent = ''; el.appendChild(out); el.classList.add('pic'); el.style.background = 'var(--card)';
  }).catch(() => {});
}
export function fillAvatars(root = document) {
  root.querySelectorAll('.av[data-kb]:not([data-done])').forEach((el) => {
    el.dataset.done = '1';
    keybase(el.dataset.kb).then((url) => { if (url && /^https:\/\//.test(url)) crispAvatar(el, url); });
  });
}
