// Minimal bech32 (BIP-173) encode/decode, enough to switch address prefixes.
const CS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
function polymod(v) { let c = 1; for (const x of v) { const b = c >> 25; c = ((c & 0x1ffffff) << 5) ^ x; for (let i = 0; i < 5; i++) if ((b >> i) & 1) c ^= G[i]; } return c; }
const hrpExp = (h) => [...[...h].map((c) => c.charCodeAt(0) >> 5), 0, ...[...h].map((c) => c.charCodeAt(0) & 31)];
function conv(data, from, to, pad) {
  let acc = 0, bits = 0; const out = [], max = (1 << to) - 1;
  for (const v of data) { acc = (acc << from) | v; bits += from; while (bits >= to) { bits -= to; out.push((acc >> bits) & max); } }
  if (pad && bits) out.push((acc << (to - bits)) & max);
  return out;
}
export function encode(hrp, bytes) {
  const d = conv(bytes, 8, 5, true);
  const p = polymod([...hrpExp(hrp), ...d, 0, 0, 0, 0, 0, 0]) ^ 1;
  const chk = [0, 1, 2, 3, 4, 5].map((i) => (p >> (5 * (5 - i))) & 31);
  return hrp + '1' + [...d, ...chk].map((x) => CS[x]).join('');
}
export function decode(addr) {
  const s = addr.toLowerCase(), i = s.lastIndexOf('1');
  const hrp = s.slice(0, i), d = [...s.slice(i + 1)].map((c) => CS.indexOf(c));
  if (i < 1 || d.some((x) => x < 0) || polymod([...hrpExp(hrp), ...d]) !== 1) throw new Error('bad address');
  return { hrp, bytes: conv(d.slice(0, -6), 5, 8, false) };
}
export const swap = (addr, hrp) => encode(hrp, decode(addr).bytes);
export const hexToBytes = (h) => h.match(/../g).map((x) => parseInt(x, 16));
