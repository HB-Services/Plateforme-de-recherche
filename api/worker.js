const crypto = require('crypto');
const {
  redis, BASE_LIST, G, addPoint, mulPoint, bytesToHex, hexToBytes,
  sha256Hex, ripemd160Hex, base58Encode, convertBits, bech32Encode
} = require('./_redis');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    // Check if continuous background running is enabled (default true so it never stops)
    let isRunning = await redis.get('search:running');
    if (isRunning === null) {
      isRunning = true;
      await redis.set('search:running', true);
    }

    if (!isRunning && req.query.force !== '1') {
      return res.status(200).json({ status: 'paused', running: false });
    }

    // Load active address set from Upstash + BASE_LIST
    const imported = (await redis.smembers('search:addresses')) || [];
    const targetSet = new Set([...BASE_LIST, ...imported]);

    // Load or initialize current private key cursor
    let curPrivHex = await redis.get('search:cursor');
    let curPriv;
    if (curPrivHex) {
      curPriv = BigInt('0x' + curPrivHex);
    } else {
      curPriv = BigInt('0x' + crypto.randomBytes(32).toString('hex'));
    }

    let startTime = await redis.get('search:startTime');
    if (!startTime) {
      startTime = Date.now();
      await redis.set('search:startTime', startTime);
    }

    let curPoint = mulPoint(curPriv, G);
    const BATCH_SIZE = 1500; // Runs within Vercel serverless timeout (~1-3 seconds)
    const startBatch = Date.now();

    let lastPriv = '', lastWif = '', lastLegacy = '', lastSegwit = '';
    const newFinds = [];

    for (let i = 0; i < BATCH_SIZE; i++) {
      const pubHex = (curPoint.y % 2n === 0n ? '02' : '03') + curPoint.x.toString(16).padStart(64, '0');
      const hash160 = ripemd160Hex(sha256Hex(pubHex));
      const payload = '00' + hash160;
      const lc2 = sha256Hex(sha256Hex(payload));
      const legacy = base58Encode(hexToBytes(payload + lc2.slice(0, 8)));
      const segwit = bech32Encode('bc', [0, ...convertBits(hexToBytes(hash160), 8, 5, true)]);

      let matched = targetSet.has(legacy) ? legacy : null;

      if (matched || i === BATCH_SIZE - 1) {
        const privHex = curPriv.toString(16).padStart(64, '0');
        const ext = '80' + privHex + '01';
        const c2 = sha256Hex(sha256Hex(ext));
        const wif = base58Encode(hexToBytes(ext + c2.slice(0, 8)));

        lastPriv = privHex;
        lastWif = wif;
        lastLegacy = legacy;
        lastSegwit = segwit;

        if (matched) {
          const entry = {
            priv: privHex,
            wif,
            legacy,
            segwit,
            matched,
            date: new Date().toISOString()
          };
          newFinds.push(entry);
          await redis.rpush('search:found', JSON.stringify(entry));
        }
      }

      curPriv = curPriv + 1n;
      curPoint = addPoint(curPoint, G);
    }

    const elapsedMs = Date.now() - startBatch || 1;
    const perSec = Math.floor((BATCH_SIZE / elapsedMs) * 1000);

    // Save updated state to Upstash Redis atomically
    const totalTries = await redis.incrby('search:tries', BATCH_SIZE);
    await redis.set('search:cursor', curPriv.toString(16).padStart(64, '0'));
    await redis.set('search:last', JSON.stringify({
      priv: lastPriv,
      wif: lastWif,
      legacy: lastLegacy,
      segwit: lastSegwit,
      perSec,
      updatedAt: Date.now()
    }));

    return res.status(200).json({
      status: 'running',
      running: true,
      tries: totalTries,
      perSec,
      elapsedSeconds: Math.floor((Date.now() - Number(startTime)) / 1000),
      last: { priv: lastPriv, wif: lastWif, legacy: lastLegacy, segwit: lastSegwit },
      newFinds
    });
  } catch (err) {
    console.error('Worker error:', err);
    return res.status(500).json({ error: err.message });
  }
};
