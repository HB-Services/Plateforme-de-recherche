const { Redis } = require('@upstash/redis');
const CryptoJS = require('crypto-js');

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

const BASE_LIST = [
  "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
  "12c6DSiU4Rq3P4ZxziKxzrL5LmMBrzjrJX",
  "12cbQLTFMXRnSzktFkuoG3eHoMeFtpTu3S",
  "1HLoD9E4SDFFPDiYfNYnkBLQ85Y51J3Zb1",
  "1LqKzBmdLGfEmvQPvzRQYBsb1VuBLFMeJ8",
  "1Q9oY6c8T3KyjzrT7NVgx6qcoPXc3fU1R1",
  "15sxzZ4QSaoiMo5KYH9ab4xQj34yeJmKgb",
  "1HLvaTs3zR3oev9ya7Pzp3GB9Gqfg6XYJT",
  "1P9fAFAsSLRmMu2P7wZ5CXDPRfLSWTy9N8",
  "1FeexV6bAHb8ybZjqQMjJrcCrHGW9sb6uF",
  "1Ay8vMC7cyD8TgZZ6fJt8pNAnm8AbguJP"
];

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BECH = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const P = BigInt('0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F');
const G = {
  x: BigInt('0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798'),
  y: BigInt('0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8')
};

function mod(a, m) { let r = a % m; return r >= 0n ? r : m + r; }
function inv(a, m) {
  let lm = 1n, hm = 0n, low = mod(a, m), high = m;
  while (low > 1n) {
    let r = high / low;
    let nm = hm - lm * r;
    let nw = high - low * r;
    hm = lm; lm = nm; high = low; low = nw;
  }
  return mod(lm, m);
}
function addPoint(p, q) {
  if (!p) return q;
  if (!q) return p;
  let lam;
  if (p.x === q.x && p.y === q.y) {
    lam = mod((3n * p.x * p.x) * inv(2n * p.y, P), P);
  } else {
    lam = mod((q.y - p.y) * inv(q.x - p.x, P), P);
  }
  let xr = mod(lam * lam - p.x - q.x, P);
  let yr = mod(lam * (p.x - xr) - p.y, P);
  return { x: xr, y: yr };
}
function mulPoint(k, pt) {
  let res = null, add = pt;
  while (k > 0n) {
    if (k & 1n) res = addPoint(res, add);
    add = addPoint(add, add);
    k >>= 1n;
  }
  return res;
}
function bytesToHex(b) { return Array.from(b).map(x => x.toString(16).padStart(2, '0')).join(''); }
function hexToBytes(hex) { const b = []; for (let i = 0; i < hex.length; i += 2) b.push(parseInt(hex.substr(i, 2), 16)); return new Uint8Array(b); }
function sha256Hex(hexStr) { return CryptoJS.SHA256(CryptoJS.enc.Hex.parse(hexStr)).toString(CryptoJS.enc.Hex); }
function ripemd160Hex(hexStr) { return CryptoJS.RIPEMD160(CryptoJS.enc.Hex.parse(hexStr)).toString(CryptoJS.enc.Hex); }
function base58Encode(bytes) {
  let num = BigInt('0x' + bytesToHex(bytes));
  let out = "";
  while (num > 0n) { let r = num % 58n; num = num / 58n; out = B58[Number(r)] + out; }
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out = "1" + out;
  return out;
}
function bech32Polymod(vals) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (let v of vals) {
    let b = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= GEN[i];
  }
  return chk;
}
function bech32HrpExpand(hrp) {
  let r = [];
  for (let c of hrp) r.push(c.charCodeAt(0) >> 5);
  r.push(0);
  for (let c of hrp) r.push(c.charCodeAt(0) & 31);
  return r;
}
function convertBits(data, from, to, pad) {
  let acc = 0, bits = 0, ret = [], maxv = (1 << to) - 1;
  for (let v of data) {
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) { bits -= to; ret.push((acc >> bits) & maxv); }
  }
  if (pad && bits > 0) ret.push((acc << (to - bits)) & maxv);
  return ret;
}
function bech32Encode(hrp, data) {
  const vals = [...bech32HrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0];
  const m = bech32Polymod(vals) ^ 1;
  let chk = [];
  for (let i = 0; i < 6; i++) chk.push((m >> ((5 - i) * 5)) & 31);
  return hrp + '1' + [...data, ...chk].map(i => BECH[i]).join('');
}

module.exports = {
  redis, BASE_LIST, G, addPoint, mulPoint, bytesToHex, hexToBytes,
  sha256Hex, ripemd160Hex, base58Encode, convertBits, bech32Encode
};
