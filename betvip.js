// betvip.js — API riêng cho Bet VIP (Tài Xỉu Hũ + MD5)
// Chạy riêng: node betvip.js  (hoặc BETVIP_PORT=4001 node betvip.js)
// Mount:      app.use(require('./betvip'));
const express = require('express');

const app = express();
const PORT = process.env.BETVIP_PORT || 3001;

const SOURCES = {
  taixiu:    'https://wtx.macminim6.online/v1/tx/lite-sessions',       // Tài xỉu hũ
  taixiumd5: 'https://wtxmd52.macminim6.online/v1/txmd5/lite-sessions', // Tài xỉu MD5
};

// cache list + stat cho từng kênh
const cache = { taixiu: null, taixiumd5: null };
const statCache = { taixiu: null, taixiumd5: null };

// Chuẩn hoá response: 'TAI'|'XIU' -> 'tai'|'xiu'
const transform = (s) => ({
  phien: s.id,
  ket_qua: typeof s.resultTruyenThong === 'string'
    ? s.resultTruyenThong.toLowerCase()
    : null,
  xuc_xac_1: s.dices?.[0] ?? null,
  xuc_xac_2: s.dices?.[1] ?? null,
  xuc_xac_3: s.dices?.[2] ?? null,
  tong: s.point ?? null,
  cap_nhat_luc: new Date().toISOString(),
});

async function poll(key) {
  try {
    const r = await fetch(SOURCES[key], { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (!Array.isArray(data?.list)) throw new Error('invalid payload');

    cache[key] = data.list.slice(0, 10).map(transform);
    // typeStat: { TAI: x, XIU: y } -> { tai: x, xiu: y }
    if (data.typeStat && typeof data.typeStat === 'object') {
      const norm = {};
      for (const [k, v] of Object.entries(data.typeStat)) {
        norm[k.toLowerCase()] = v;
      }
      statCache[key] = norm;
    } else {
      statCache[key] = null;
    }
  } catch (e) {
    console.error(`[betvip:${key}] ${e.message}`);
  }
}

function boot(key) {
  poll(key);
  setInterval(() => poll(key), 5000);
}

Object.keys(SOURCES).forEach(boot);

// serve: trả { list, stat }
const serve = (key) => (req, res) => {
  const list = cache[key];
  if (!list) return res.status(503).json({ error: 'warming up' });
  res.json({ list, stat: statCache[key] });
};

// CHỈ trả list (kiểu cũ, tương thích client đang dùng)
const serveList = (key) => (req, res) => {
  const list = cache[key];
  if (!list) return res.status(503).json({ error: 'warming up' });
  res.json(list);
};

// Routes
app.get('/api/betvip/taixiu',         serve('taixiu'));
app.get('/api/betvip/taixiumd5',      serve('taixiumd5'));

// Bản list-only (nếu client muốn giống /api/lc79/taixiu)
app.get('/api/betvip/taixiu/list',    serveList('taixiu'));
app.get('/api/betvip/taixiumd5/list', serveList('taixiumd5'));

// Health check
app.get('/api/betvip/health', (req, res) => {
  res.json({
    taixiu:    cache.taixiu    ? 'ok' : 'warmup',
    taixiumd5: cache.taixiumd5 ? 'ok' : 'warmup',
    uptime:    process.uptime(),
    now:       new Date().toISOString(),
  });
});

// Chỉ listen khi chạy trực tiếp (không listen khi bị require)
if (require.main === module) {
  app.listen(PORT, () => console.log(`betvip up :${PORT}`));
}

module.exports = app;