import { api, rpc } from './net.js';
import { swap, encode, hexToBytes } from './bech32.js';
import { amount } from './util.js';

const cache = new Map();
const memo = async (key, ms, fn) => {
  const c = cache.get(key);
  if (c && Date.now() - c.at < ms) return c.p;
  const p = fn(); cache.set(key, { p, at: Date.now() });
  try { return await p; } catch (e) { cache.delete(key); throw e; }
};

export async function consHex(pubB64) {
  const bytes = Uint8Array.from(atob(pubB64), (ch) => ch.charCodeAt(0));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...h.slice(0, 20)].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

// self-bond of one validator (its operator account's delegation to itself), cached 10 min
export const selfBond = (c, v) => memo(c.id + ':self:' + v.op, 600000, async () => {
  if (!v.account) return null;
  try { const j = await api(c, `/cosmos/staking/v1beta1/validators/${v.op}/delegations/${v.account}`); return +j.delegation_response.balance.amount / 10 ** c.decimals; }
  catch { return 0; }
});
export const params = (c) => memo(c.id + ':params', 600000, async () => {
  const [slashing, staking, pool, supply] = await Promise.all([
    api(c, '/cosmos/slashing/v1beta1/params').catch(() => null),
    api(c, '/cosmos/staking/v1beta1/params').catch(() => null),
    api(c, '/cosmos/staking/v1beta1/pool').catch(() => null),
    api(c, `/cosmos/bank/v1beta1/supply/by_denom?denom=${c.denom}`).catch(() => null),
  ]);
  return { slashing: slashing?.params, staking: staking?.params, bonded: pool ? amount(c, pool.pool.bonded_tokens) : null, supply: supply ? amount(c, supply.amount.amount) : null };
});

// every validator with voting power, rank, consensus address and signing info
export const validators = (c) => memo(c.id + ':vals', 120000, async () => {
  const [vj, sj, p] = await Promise.all([
    api(c, '/cosmos/staking/v1beta1/validators?pagination.limit=1000'),
    api(c, '/cosmos/slashing/v1beta1/signing_infos?pagination.limit=1000').catch(() => ({ info: [] })),
    params(c),
  ]);
  const signing = new Map((sj.info || []).map((s) => [s.address, s]));
  const window = +(p.slashing?.signed_blocks_window || 0);
  const list = await Promise.all(vj.validators.map(async (v) => {
    let hex = null, valcons = null;
    try { hex = await consHex(v.consensus_pubkey.key); valcons = encode(c.prefix + 'valcons', hexToBytes(hex)); } catch {}
    const s = valcons ? signing.get(valcons) : null;
    const missed = s ? +s.missed_blocks_counter : null;
    return {
      op: v.operator_address, moniker: v.description.moniker || '(no name)', identity: v.description.identity, website: v.description.website,
      details: v.description.details, status: v.status, jailed: v.jailed, tokens: amount(c, v.tokens),
      rate: parseFloat(v.commission.commission_rates.rate), maxRate: parseFloat(v.commission.commission_rates.max_rate),
      maxChange: parseFloat(v.commission.commission_rates.max_change_rate), minSelf: v.min_self_delegation, rateUpdated: v.commission.update_time, shares: v.delegator_shares,
      hex, valcons, missed, signing: s, uptime: window && missed !== null ? 1 - missed / window : null,
      account: (() => { try { return swap(v.operator_address, c.prefix); } catch { return null; } })(),
    };
  }));
  const active = list.filter((v) => v.status === 'BOND_STATUS_BONDED').sort((a, b) => b.tokens - a.tokens);
  const inactive = list.filter((v) => v.status !== 'BOND_STATUS_BONDED').sort((a, b) => b.tokens - a.tokens);
  const total = active.reduce((a, v) => a + v.tokens, 0);
  let cum = 0;
  // Stake concentration: warn above the cap (4%, or 2x a fair share on small sets so not every validator is flagged).
  const cap = c.stakeCap ?? Math.max(0.04, active.length ? 2 / active.length : 1);
  active.forEach((v, i) => { v.rank = i + 1; v.share = total ? v.tokens / total : 0; cum += v.share; v.cum = cum; v.overCap = v.share > cap; });
  const byHex = new Map(list.filter((v) => v.hex).map((v) => [v.hex, v]));
  return { active, inactive, all: list, total, byHex, window, cap };
});

// Blocks in the REST shape ({ block_id, block }); chains with blocksVia 'rpc' read CometBFT RPC and are converted.
const hexB64 = (h) => h ? btoa(String.fromCharCode(...(h.match(/../g) || []).map((x) => parseInt(x, 16)))) : '';
const FLAGS = { 1: 'BLOCK_ID_FLAG_ABSENT', 2: 'BLOCK_ID_FLAG_COMMIT', 3: 'BLOCK_ID_FLAG_NIL' };
function fromRpc(r) {
  const b = r.block;
  return {
    block_id: { hash: hexB64(r.block_id?.hash) },
    block: {
      header: { ...b.header, proposer_address: hexB64(b.header.proposer_address), app_hash: hexB64(b.header.app_hash) },
      data: { txs: b.data?.txs || [] },
      last_commit: { signatures: (b.last_commit?.signatures || []).map((x) => ({ block_id_flag: FLAGS[x.block_id_flag] || x.block_id_flag, validator_address: hexB64(x.validator_address) })) },
    },
  };
}
export function blockFull(c, h) {
  if (c.blocksVia === 'rpc') return rpc(c, h ? `/block?height=${h}` : '/block').then(fromRpc);
  return api(c, `/cosmos/base/tendermint/v1beta1/blocks/${h || 'latest'}`).then((j) => ({ block_id: j.block_id, block: j.block || j.sdk_block }));
}
export const latestBlock = (c) => blockFull(c).then((j) => j.block);
export const block = (c, h) => memo(c.id + ':b' + h, 3600000, () => blockFull(c, h).then((j) => j.block));
export const blockWithId = (c, h) => memo(c.id + ':bf' + h, 3600000, () => blockFull(c, h));

export async function blockTime(c) {
  return memo(c.id + ':bt', 300000, async () => {
    const l = await latestBlock(c), h = +l.header.height;
    const o = await block(c, h - 100);
    return (new Date(l.header.time) - new Date(o.header.time)) / 100000;
  });
}
