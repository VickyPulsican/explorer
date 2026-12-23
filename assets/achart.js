// Premium daily chart (KPIs, columns, trend line, average line, hover tooltip, tabs).
// series: [[key, label, colour, kind]] where kind 'flow' (a count per day) or 'level' (a value at the end of the day).
import { $, fmt, card } from './util.js';

const lbl = (day) => new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const nice = (m) => { const p = 10 ** Math.floor(Math.log10(Math.max(1, m))), f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
const kfmt = (x) => x >= 1000 ? fmt(x / 1000, x % 1000 ? 1 : 0) + 'k' : fmt(Math.round(x));

export function dailyChart(el, d, series, { title, sub, id = 'dc' } = {}) {
  const S = series.filter(([k]) => d.some((x) => x[k] != null));
  if (!S.length || !el) return;
  const q = (s) => el.querySelector(s);
  el.innerHTML = card(`<div class="sect row sb"><div><h2>${title}</h2><span class="muted small">${sub || `last ${d.length} days, UTC`}</span></div>
    ${S.length > 1 ? `<div class="tabs" role="tablist">${S.map(([k, l], i) => `<button type="button" role="tab" aria-selected="${!i}" data-dk="${k}">${l}</button>`).join('')}</div>` : ''}</div>
    <div class="pad"><div class="akpi" data-r="kpi"></div>
    <div class="achart" data-r="chart"><div class="aaxis" data-r="axis"></div><div class="aplot" data-r="plot"></div><div class="atip" data-r="tip" hidden></div></div>
    <div class="axl" data-r="xl"></div></div>`);
  const draw = (k) => {
    const [, name, col, kind] = S.find((x) => x[0] === k), v = d.map((x) => x[k] ?? null), have = v.filter((x) => x != null);
    const level = kind === 'level', n = v.length;
    const mx = Math.max(...have), mn = Math.min(...have);
    const rng = Math.max(mx - mn, mx * 0.01, 4), st = nice(rng / 3);
    const top = level ? Math.ceil((mx + rng * 0.25) / st) * st : nice(mx * 1.08);
    const lo = level ? Math.max(0, Math.floor((mn - rng * 0.6) / st) * st) : 0;
    const y = (x) => ((x - lo) / Math.max(1e-9, top - lo)) * 100;
    const full = (level ? v : v.slice(0, -1)).filter((x) => x != null), avg = full.length ? full.reduce((t, x) => t + x, 0) / full.length : 0;
    const last = have[have.length - 1], pi = v.indexOf(mx);
    let kpi;
    if (level) {
      const ago = (days) => v[Math.max(0, n - 1 - days)];
      const ch = (p) => p ? `<span class="${last - p >= 0 ? 'ok' : 'bad'}">${last - p >= 0 ? '▲' : '▼'} ${fmt(Math.abs(last - p))}</span>` : '—';
      kpi = [['Now', fmt(last), lbl(d[n - 1].day)], ['Last 7 days', ch(ago(7)), 'change in a week'], [`Last ${n} days`, ch(v.find((x) => x != null)), 'change over the chart'], ['Highest', fmt(mx), lbl(d[pi].day)]];
    } else {
      const l7 = v.slice(-8, -1).reduce((t, x) => t + (x || 0), 0), p7 = v.slice(-15, -8).reduce((t, x) => t + (x || 0), 0), chg = p7 ? ((l7 - p7) / p7) * 100 : null;
      kpi = [['Today so far', fmt(v[n - 1] || 0), 'UTC day, still running'], ['Daily average', fmt(Math.round(avg)), `last ${full.length} full days`], ['Busiest day', fmt(mx), lbl(d[pi].day)],
        ['Last 7 days', fmt(l7), chg == null ? '&nbsp;' : `<span class="${chg >= 0 ? 'ok' : 'bad'}">${chg >= 0 ? '▲' : '▼'} ${Math.abs(chg).toFixed(1)}%</span> vs the 7 before`]];
    }
    q('[data-r=chart]').style.setProperty('--c', col);
    q('[data-r=kpi]').innerHTML = kpi.map(([l, val, nt]) => `<div><small>${l}</small><b style="color:${col}">${val}</b><span>${nt}</span></div>`).join('');
    q('[data-r=axis]').innerHTML = [1, 0.75, 0.5, 0.25, 0].map((f) => `<span style="bottom:${f * 100}%">${level ? fmt(Math.round(lo + (top - lo) * f)) : kfmt(lo + (top - lo) * f)}</span>`).join('');
    const pts = v.map((x, i) => x == null ? null : `${((i + 0.5) / n) * 100},${100 - y(x)}`).filter(Boolean).join(' ');
    const gid = id + k;
    q('[data-r=plot]').innerHTML = `${[0.25, 0.5, 0.75, 1].map((f) => `<i class="gl" style="bottom:${f * 100}%"></i>`).join('')}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".35"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
        <polygon points="${((v.findIndex((x) => x != null) + 0.5) / n) * 100},100 ${pts} ${((n - 0.5) / n) * 100},100" fill="url(#${gid})"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>
      <div class="cols">${v.map((x, i) => `<b data-i="${i}" class="${i === n - 1 ? 'now' : ''}" style="height:${x == null ? 0 : Math.max(1.5, y(x))}%"></b>`).join('')}</div>
      ${avg && !level ? `<div class="avgl" style="bottom:${y(avg)}%"><em>avg ${fmt(Math.round(avg))}</em></div>` : ''}`;
    const step = Math.max(1, Math.round(n / 6));
    q('[data-r=xl]').innerHTML = d.map((x, i) => `<span>${i % step === 0 || i === n - 1 ? lbl(x.day) : ''}</span>`).join('');
    const tip = q('[data-r=tip]'), plot = q('[data-r=plot]');
    plot.onmousemove = (e) => {
      const bx = plot.getBoundingClientRect(), i = Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - bx.left) / bx.width) * n)));
      plot.querySelectorAll('.cols b').forEach((b, j) => b.classList.toggle('hot', j === i));
      if (v[i] == null) { tip.hidden = true; return; }
      const prev = i ? v[i - 1] : null, diff = level ? (prev != null ? v[i] - prev : null) : (avg ? ((v[i] - avg) / avg) * 100 : null);
      tip.hidden = false;
      tip.innerHTML = `<small>${lbl(d[i].day)}${i === n - 1 ? ' · today' : ''}</small><b style="color:${col}">${fmt(v[i])}</b><span>${name.toLowerCase()}</span>${diff == null ? '' : level
        ? `<em class="${diff >= 0 ? 'ok' : 'bad'}">${diff >= 0 ? '+' : ''}${fmt(diff)} vs day before</em>` : `<em class="${diff >= 0 ? 'ok' : 'bad'}">${diff >= 0 ? '+' : ''}${diff.toFixed(0)}% vs avg</em>`}`;
      tip.style.left = Math.min(bx.width - 150, Math.max(0, ((i + 0.5) / n) * bx.width - 70)) + 'px';
    };
    plot.onmouseleave = () => { tip.hidden = true; plot.querySelectorAll('.cols b.hot').forEach((b) => b.classList.remove('hot')); };
  };
  el.querySelectorAll('[data-dk]').forEach((b) => b.onclick = () => { el.querySelectorAll('[data-dk]').forEach((x) => x.setAttribute('aria-selected', x === b)); draw(b.dataset.dk); });
  draw(S[0][0]);
}
