// Endpoint manager: probes every endpoint of a chain, picks the best healthy one
// (ours first when it is in sync), fails over on errors, re-probes every minute.
// Pages do not wait for slow endpoints: the first good answer (ours, or any after 1.2 s) is used at once.
const TIMEOUT = 5000;
const LAG_OK = 5; // blocks behind the highest seen height that still count as in sync
const state = new Map(); // chainId -> { list, best, at }
const inflight = new Map();
const listeners = new Set();
export const onHealth = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = (chain) => listeners.forEach((fn) => fn(chain, health(chain)));

async function timed(url, ms = TIMEOUT) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  const t0 = performance.now();
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return { j, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'timeout' : e.message === 'Failed to fetch' ? 'no CORS or offline' : e.message);
  } finally { clearTimeout(t); }
}

// a visitor can pin one endpoint per chain (kept in this browser); if it stops answering, auto takes over
export function pinned(chain) { try { return localStorage.getItem('vp-ep:' + chain.id) || ''; } catch { return ''; } }
export function pin(chain, name) {
  try { name ? localStorage.setItem('vp-ep:' + chain.id, name) : localStorage.removeItem('vp-ep:' + chain.id); } catch {}
  const h = state.get(chain.id); if (h) rank(chain, h.list);
}

function rank(chain, list) {
  const top = Math.max(0, ...list.map((e) => e.height || 0));
  list.forEach((e) => { if (e.ok !== undefined) { e.lag = e.ok ? top - e.height : null; e.synced = e.ok && e.lag <= LAG_OK; } });
  const ranked = list.filter((e) => e.synced).sort((a, b) => (b.ours === true) - (a.ours === true) || a.ms - b.ms);
  const want = pinned(chain), mine = want && list.find((e) => e.name === want && e.ok);
  state.set(chain.id, { list, best: mine || ranked[0] || null, at: Date.now(), manual: !!mine, pinnedDown: !!want && !mine && list.some((e) => e.name === want && e.ok === false) });
  emit(chain);
}

export function probe(chain) {
  if (inflight.has(chain.id)) return inflight.get(chain.id);
  const list = chain.endpoints.map((e) => ({ ...e }));
  const p = new Promise((resolve) => {
    let done = 0, settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(state.get(chain.id)); } };
    setTimeout(() => { if (list.some((e) => e.ok)) finish(); }, 1200);
    const viaRpc = chain.blocksVia === 'rpc';
    list.forEach((e) => {
      const url = viaRpc ? e.rpc + '/status' : e.api + '/cosmos/base/tendermint/v1beta1/blocks/latest';
      const height = (j) => viaRpc ? +(j.result || j).sync_info.latest_block_height : +(j.block || j.sdk_block).header.height;
      timed(url)
        .then(({ j, ms }) => Object.assign(e, { ok: true, ms, height: height(j), error: null }))
        .catch((err) => Object.assign(e, { ok: false, ms: null, height: 0, error: err.message }))
        .finally(() => {
          done++;
          rank(chain, list);
          const h = state.get(chain.id);
          if (h.best?.ours || h.manual || done === list.length) finish();
          if (done === list.length) inflight.delete(chain.id);
        });
    });
  });
  inflight.set(chain.id, p);
  return p;
}

export const health = (chain) => state.get(chain.id) || { list: [], best: null, at: 0 };

// GET a REST (kind 'api') or CometBFT RPC (kind 'rpc') path, best endpoint first, then the other healthy ones.
async function get(chain, kind, path) {
  let h = health(chain);
  if (!h.best) h = await probe(chain);
  else if (Date.now() - h.at > 60000) probe(chain);
  const order = [...new Set([h.best, ...h.list.filter((e) => e.synced), ...h.list.filter((e) => e.ok && !e.synced)])].filter((e) => e && e[kind]);
  if (!order.length) throw new Error('no endpoint reachable');
  let last;
  for (const e of order.slice(0, 3)) {
    try { return (await timed(e[kind] + path, 7000)).j; }
    catch (err) { last = err; if (err.message === 'timeout' || /CORS|offline/.test(err.message)) { e.ok = false; e.synced = false; rank(chain, h.list); } }
  }
  throw last;
}

export const api = (chain, path) => get(chain, 'api', path);
export const rpc = (chain, path) => get(chain, 'rpc', path).then((j) => j.result || j);
