const { redis, BASE_LIST } = require('./_redis');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const { action } = body;

      if (action === 'toggle') {
        const cur = await redis.get('search:running');
        const next = cur === false ? true : false;
        await redis.set('search:running', next);
        if (next && !(await redis.get('search:startTime'))) {
          await redis.set('search:startTime', Date.now());
        }
        return res.status(200).json({ running: next });
      }

      if (action === 'start') {
        await redis.set('search:running', true);
        if (!(await redis.get('search:startTime'))) {
          await redis.set('search:startTime', Date.now());
        }
        return res.status(200).json({ running: true });
      }

      if (action === 'test_priv1') {
        await redis.sadd('search:addresses', '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH');
        await redis.set('search:cursor', '0000000000000000000000000000000000000000000000000000000000000001');
        await redis.set('search:running', true);
        return res.status(200).json({ ok: true, running: true });
      }

      if (action === 'import') {
        const { addresses } = body;
        if (Array.isArray(addresses) && addresses.length > 0) {
          await redis.sadd('search:addresses', ...addresses);
        }
        const total = await redis.scard('search:addresses');
        return res.status(200).json({ ok: true, importedCount: total });
      }

      if (action === 'clear_import') {
        await redis.del('search:addresses');
        return res.status(200).json({ ok: true });
      }

      if (action === 'reset') {
        await redis.del('search:tries', 'search:cursor', 'search:last', 'search:found', 'search:startTime');
        await redis.set('search:running', false);
        return res.status(200).json({ ok: true });
      }
    }

    // GET: Return full live state from Upstash Redis
    const [running, tries, startTime, lastRaw, foundRaw, imported] = await Promise.all([
      redis.get('search:running'),
      redis.get('search:tries'),
      redis.get('search:startTime'),
      redis.get('search:last'),
      redis.lrange('search:found', 0, -1),
      redis.smembers('search:addresses')
    ]);

    const isRunning = running === null ? true : Boolean(running);
    const last = typeof lastRaw === 'string' ? JSON.parse(lastRaw) : (lastRaw || null);
    const found = (foundRaw || []).map(item => typeof item === 'string' ? JSON.parse(item) : item);
    const elapsedSeconds = startTime ? Math.floor((Date.now() - Number(startTime)) / 1000) : 0;

    return res.status(200).json({
      running: isRunning,
      tries: Number(tries || 0),
      elapsedSeconds,
      perSec: last ? last.perSec : 0,
      last,
      found,
      imported: imported || [],
      baseCount: BASE_LIST.length
    });
  } catch (err) {
    console.error('State API error:', err);
    return res.status(500).json({ error: err.message });
  }
};
