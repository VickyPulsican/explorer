// Small conveniences used across every chain: watchlist (saved in this browser only), QR codes, CSV export.
import qrcode from './qrcode.js';
import { esc, icon, card } from './util.js';

const KEY = 'vp.watch.v1';
const IC = { star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z', qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2',
  dl: 'M12 4v11M7 10l5 5 5-5M5 20h14', x: 'M6 6l12 12M18 6 6 18', bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0' };

/* ---------- Telegram alerts (scripts/alertbot.py) ---------- */
export const ALERT_BOT = 'VickyValidatorWatchBot'; // bot username without @, set once the bot is live
export const alertBtn = (chain, addr) => ALERT_BOT ? `<a class="btn sm abtn" href="https://t.me/${ALERT_BOT}?start=${encodeURIComponent(chain + '_' + addr)}" target="_blank" rel="noopener" title="Get a Telegram message when this changes">${icon(IC.bell, 15)}<span>Telegram alerts</span></a>` : '';

/* ---------- watchlist ---------- */
export const watched = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (L) => { try { localStorage.setItem(KEY, JSON.stringify(L)); } catch {} };
const isOn = (c, p) => watched().some((w) => w.c === c && w.p === p);

// c = chain id, p = route after the chain ("account/xyz"), l = label shown in the list, k = kind ("Account", "Validator"...)
export const watchBtn = (c, p, l, k = '') => `<button type="button" class="btn sm wbtn ${isOn(c, p) ? 'on' : ''}" data-watch="${esc(JSON.stringify({ c, p, l, k }))}" aria-pressed="${isOn(c, p)}" title="Watchlist is saved in this browser only">${icon(IC.star, 15)}<span>${isOn(c, p) ? 'Watching' : 'Watch'}</span></button>`;

export function watchPanel(c) {
  const L = watched().filter((w) => w.c === c.id);
  if (!L.length) return '';
  return card(`<div class="sect row sb"><h2>${icon(IC.star, 16)} Your watchlist</h2><span class="muted small">saved in this browser only</span></div>
    <div class="pad wlist">${L.map((w) => `<a href="#/${esc(w.c)}/${esc(w.p)}"><b>${esc(w.l)}</b>${w.k ? `<small>${esc(w.k)}</small>` : ''}</a>`).join('')}</div>`, 'wpanel');
}

/* ---------- QR ---------- */
export const qrBtn = (text) => `<button type="button" class="btn sm" data-qr="${esc(text)}" title="Show as QR code">${icon(IC.qr, 15)}<span>QR</span></button>`;

function showQr(text) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const dlg = document.createElement('dialog');
  dlg.className = 'qrdlg';
  dlg.innerHTML = `<button type="button" class="qrx" aria-label="Close">${icon(IC.x, 18)}</button><div class="qrbox">${q.createSvgTag({ cellSize: 6, margin: 2, scalable: true })}</div>
    <p class="m wrap small">${esc(text)}</p><div class="row"><button type="button" class="btn sm" data-copy="${esc(text)}">Copy</button><a class="btn sm" download="qr.png" href="${q.createDataURL(10, 4)}">${icon(IC.dl, 15)} Save image</a></div>`;
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('.qrx')) dlg.close(); });
  dlg.showModal();
}

/* ---------- CSV ---------- */
export const csvBtn = (name) => `<button type="button" class="btn sm" data-csv="${esc(name)}" title="Download this table as CSV">${icon(IC.dl, 15)}<span>CSV</span></button>`;

function tableCsv(t) {
  const cell = (el) => { const s = (el.querySelector('[title^="0x"],[title^="genesis"],a.m[title]')?.title || el.innerText).replace(/\s+/g, ' ').trim(); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [...t.rows].filter((r) => r.cells.length > 1).map((r) => [...r.cells].map(cell).join(',')).join('\r\n');
}

function downloadCsv(btn) {
  const t = btn.closest('.card, section')?.querySelector('table') || btn.closest('#view')?.querySelector('table');
  if (!t) return;
  const blob = new Blob(['\ufeff' + tableCsv(t)], { type: 'text/csv;charset=utf-8' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${btn.dataset.csv}-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- one click handler for all of them ---------- */
document.addEventListener('click', (e) => {
  const w = e.target.closest('[data-watch]');
  if (w) {
    const it = JSON.parse(w.dataset.watch), L = watched(), i = L.findIndex((x) => x.c === it.c && x.p === it.p);
    if (i >= 0) L.splice(i, 1); else L.unshift(it);
    save(L.slice(0, 50));
    const on = i < 0;
    w.classList.toggle('on', on); w.setAttribute('aria-pressed', on); w.querySelector('span').textContent = on ? 'Watching' : 'Watch';
    return;
  }
  const q = e.target.closest('[data-qr]');
  if (q) { showQr(q.dataset.qr); return; }
  const c = e.target.closest('[data-csv]');
  if (c) downloadCsv(c);
});
