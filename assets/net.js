// Endpoint manager: probes every endpoint of a chain, picks the best healthy one
// (ours first when it is in sync), fails over on errors, re-probes every minute.
const TIMEOUT = 6000;
const LAG_OK = 5; // blocks behind the highest seen height that still count as in sync
const state = new Map(); // chainId -> { list: [...], best, at }
const listeners = new Set();
export const onHealth = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = (chain) => listeners.forEach((fn) => fn(chain, health(chain)));

async function timed(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  const t0 = performance.now();
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return { j, ms: Math.round(performance.now() - t0) };
  } finally { clearTimeout(t); }
}

export async function probe(chain) {
  const list = await Promise.all(chain.endpoints.map(async (e) => {
    try {
      const { j, ms } = await timed(e.api + '/cosmos/base/tendermint/v1beta1/blocks/latest');
      return { ...e, ok: true, ms, height: +j.block.header.height };
    } catch (err) {
      return { ...e, ok: false, ms: null, height: 0, error: String(err.message || err) };
    }
  }));
  const top = Math.max(0, ...list.map((e) => e.height));
  list.forEach((e) => { e.lag = e.ok ? top - e.height : null; e.synced = e.ok && e.lag <= LAG_OK; });
  const ranked = list.filter((e) => e.synced).sort((a, b) => (b.ours === true) - (a.ours === true) || a.ms - b.ms);
  state.set(chain.id, { list, best: ranked[0] || null, at: Date.now() });
  emit(chain);
  return state.get(chain.id);
}

export const health = (chain) => state.get(chain.id) || { list: [], best: null, at: 0 };

// GET a REST path, best endpoint first, then the others in order.
export async function api(chain, path) {
  let h = health(chain);
  if (!h.at || Date.now() - h.at > 60000) h = await probe(chain);
  const order = [h.best, ...h.list.filter((e) => e.ok && e !== h.best), ...h.list.filter((e) => !e.ok)].filter(Boolean);
  let last;
  for (const e of order) {
    try { return (await timed(e.api + path)).j; }
    catch (err) { last = err; if (e === h.best) { probe(chain); } }
  }
  throw last || new Error('no endpoint answered');
}
