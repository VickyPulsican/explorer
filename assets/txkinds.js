// Transaction kinds: one colour per group, shared by the Transactions page, the validator page and the account page.
import { rpc } from './net.js';
import { block } from './data.js';
import { esc, fmt } from './util.js';

export const KINDS = {
  staking:   { label: 'Staking',    color: '#2dd4bf' },
  rewards:   { label: 'Rewards',    color: '#f5b84a' },
  transfer:  { label: 'Transfer',   color: '#60a5fa' },
  ibc:       { label: 'IBC',        color: '#a78bfa' },
  evm:       { label: 'EVM',        color: '#f472b6' },
  gov:       { label: 'Governance', color: '#fb923c' },
  validator: { label: 'Validator',  color: '#ff7a6b' },
  wasm:      { label: 'Contracts',  color: '#22d3ee' },
  authz:     { label: 'Authz',      color: '#c4b5fd' },
  other:     { label: 'Other',      color: '#94a3b8' },
};

const RULES = [
  [/MsgWithdraw|SetWithdrawAddress|FundCommunityPool/, 'rewards'],
  [/MsgDelegate$|MsgUndelegate|MsgBeginRedelegate|CancelUnbonding/, 'staking'],
  [/MsgCreateValidator|MsgEditValidator|MsgUnjail/, 'validator'],
  [/MsgSend$|MsgMultiSend|applications\.transfer|MsgTransfer$/, 'transfer'],
  [/ibc\./, 'ibc'],
  [/Ethereum|evm\./, 'evm'],
  [/gov\.|MsgVote|MsgDeposit|MsgSubmitProposal/, 'gov'],
  [/wasm\./, 'wasm'],
  [/authz\.|feegrant\./, 'authz'],
];
export const kindOf = (t) => (RULES.find(([re]) => re.test(t || '')) || [, 'other'])[1];
export const typeName = (t) => (t || '').split('.').pop().replace(/^Msg/, '').replace(/([a-z])([A-Z])/g, '$1 $2') || '—';

// one badge per tx: first message type, "+N" for the rest
export function txBadge(types) {
  if (!types?.length) return '<span class="kb" style="--k:#94a3b8">—</span>';
  const k = KINDS[kindOf(types[0])];
  const more = types.length > 1 ? `<i>+${types.length - 1}</i>` : '';
  return `<span class="kb" style="--k:${k.color}" title="${esc(types.map(typeName).join(', '))}">${esc(typeName(types[0]))}${more}</span>`;
}

// Summary of a list of txs by kind: one stacked bar + legend with counts.
export function kindSummary(list, title = 'Transactions by type') {
  const n = {}; list.forEach((t) => { const k = kindOf(t.types?.[0]); n[k] = (n[k] || 0) + 1; });
  const rows = Object.entries(n).sort((a, b) => b[1] - a[1]);
  const total = list.length || 1;
  const ok = list.filter((t) => t.code === 0).length, known = list.filter((t) => t.code !== null && t.code !== undefined).length;
  return `<section class="card ksum"><div class="pad col">
    <div class="row sb"><div><span class="eyebrow">Last ${list.length} transactions</span><h2>${esc(title)}</h2></div>
      <div class="ksum-kpi"><span><small>Top type</small><b>${rows[0] ? esc(KINDS[rows[0][0]].label) : '—'}</b></span><span><small>Success</small><b>${known ? Math.round(ok / known * 100) + '%' : '—'}</b></span></div></div>
    <div class="kstack" role="img" aria-label="${esc(rows.map(([k, c]) => `${KINDS[k].label} ${c}`).join(', '))}">${rows.map(([k, c]) => `<span style="flex:${c};--k:${KINDS[k].color}" title="${esc(KINDS[k].label)}: ${c}"></span>`).join('')}</div>
    <div class="klegend">${rows.map(([k, c]) => `<span style="--k:${KINDS[k].color}"><i></i>${esc(KINDS[k].label)} <b>${c}</b> <small>${Math.round(c / total * 100)}%</small></span>`).join('')}</div>
  </div></section>`;
}

// --- protobuf helpers (raw tx bytes) ---
function fields(u8) {
  const out = []; let i = 0;
  const varint = () => { let r = 0, s = 0, b; do { b = u8[i++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80 && i < u8.length); return r; };
  while (i < u8.length) {
    const key = varint(), no = Math.floor(key / 8), wt = key & 7;
    if (wt === 2) { const len = varint(); out.push([no, u8.subarray(i, i + len)]); i += len; }
    else if (wt === 0) out.push([no, varint()]); else if (wt === 1) i += 8; else if (wt === 5) i += 4; else break;
  }
  return out;
}
const dec = (u) => new TextDecoder().decode(u);
// TxRaw{1 body, 2 auth_info} → AuthInfo{2 fee} → Fee{1 amount[] Coin{1 denom, 2 amount}}
export function decodeFee(b64) {
  try {
    const raw = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const auth = fields(raw).find(([n]) => n === 2)?.[1]; if (!auth) return [];
    const fee = fields(auth).find(([n]) => n === 2)?.[1]; if (!fee) return [];
    return fields(fee).filter(([n]) => n === 1).map(([, c]) => { const f = fields(c); return { denom: dec(f.find(([n]) => n === 1)?.[1] || new Uint8Array()), amount: dec(f.find(([n]) => n === 2)?.[1] || new Uint8Array()) }; });
  } catch { return []; }
}
export function msgTypes(b64) {
  try {
    const raw = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const body = fields(raw).find(([n]) => n === 1)?.[1]; if (!body) return [];
    return fields(body).filter(([n]) => n === 1).map(([, a]) => dec(fields(a).find(([n]) => n === 1)?.[1] || new Uint8Array()));
  } catch { return []; }
}

// events: CometBFT 0.34 base64-encodes keys/values, 0.37+ does not
const b64re = /^[A-Za-z0-9+/]+={0,2}$/;
const maybe64 = (s, keyLike) => {
  if (!s || !b64re.test(s) || s.length % 4) return s;
  try { const d = atob(s); return keyLike ? (/^[a-z_.]+$/.test(d) ? d : s) : (/^[\x20-\x7e]*$/.test(d) ? d : s); } catch { return s; }
};
export function eventAttrs(txResult, type) {
  const out = [];
  for (const e of txResult?.events || []) if (e.type === type) {
    const o = {}; (e.attributes || []).forEach((a) => { const k = maybe64(a.key, true); o[k] = maybe64(a.value, false); }); out.push(o);
  }
  return out;
}

// tx_search on the RPC: list with types, status, fee, gas and time
export async function searchTxs(c, query, per = 20, page = 1) {
  const q = encodeURIComponent(`"${query}"`);
  const j = await rpc(c, `/tx_search?query=${q}&order_by=%22desc%22&per_page=${per}&page=${page}`);
  const txs = j.txs || [];
  const hs = txs.map((t) => +t.height);
  const times = new Map();
  if (hs.length) {
    const lo = Math.min(...hs), hi = Math.max(...hs);
    if (hi - lo < 20) { try { (await rpc(c, `/blockchain?minHeight=${lo}&maxHeight=${hi}`)).block_metas.forEach((m) => times.set(+m.header.height, m.header.time)); } catch {} }
    await Promise.all([...new Set(hs)].filter((h) => !times.has(h)).slice(0, per).map((h) => block(c, h).then((b) => times.set(h, b.header.time)).catch(() => {})));
  }
  return {
    total: +(j.total_count || txs.length),
    list: txs.map((t) => ({ h: +t.height, hash: t.hash.toUpperCase(), time: times.get(+t.height), types: msgTypes(t.tx), code: t.tx_result?.code ?? 0,
      fee: decodeFee(t.tx), gasUsed: +(t.tx_result?.gas_used || 0), gasWanted: +(t.tx_result?.gas_wanted || 0), result: t.tx_result })),
  };
}

export const feeText = (c, fee) => {
  const f = (fee || []).find((x) => x.denom === c.denom);
  if (!f) return fee?.length ? `${fmt(fee[0].amount)} ${esc(fee[0].denom.slice(0, 10))}` : '—';
  const v = Number(f.amount) / 10 ** c.decimals;
  return `${v < 0.0001 && v > 0 ? v.toExponential(2) : v.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${esc(c.symbol)}`;
};
export const gasText = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n || '—');
