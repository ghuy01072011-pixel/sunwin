const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;

const SOURCES = {
  taixiumd5: 'https://wtxmd52.tele68.com/v1/txmd5/lite-sessions',
  taixiu:    'https://wtx.tele68.com/v1/tx/lite-sessions',
  xocdia:    'https://wcl.tele68.com/v1/chanlefull/lite-sessions',
};

const cache = { taixiumd5: null, taixiu: null, xocdia: null };

// --- Tài xỉu ---
const transform = (s) => ({
  phien: s.id,
  ket_qua: s.resultTruyenThong,
  xuc_xac_1: s.dices?.[0] ?? null,
  xuc_xac_2: s.dices?.[1] ?? null,
  xuc_xac_3: s.dices?.[2] ?? null,
  tong: s.point,
  cap_nhat_luc: new Date().toISOString(),
});

// --- Xóc đĩa ---
const transformXocDia = (s) => {
  const d = Array.isArray(s.dices) ? s.dices : [];
  return {
    phien: s.id,
    ket_qua: s.resultTruyenThong, // 'chan' | 'le'
    ket_qua_vi: s.resultVi,       // 'three_do' | 'two_trang' | ...
    xuc_xac_1: d[0] ?? null,
    xuc_xac_2: d[1] ?? null,
    xuc_xac_3: d[2] ?? null,
    xuc_xac_4: d[3] ?? null,
    so_do: d.filter((x) => x === 'do').length,
    so_trang: d.filter((x) => x === 'trang').length,
    cap_nhat_luc: new Date().toISOString(),
  };
};

const TRANSFORMS = {
  taixiumd5: transform,
  taixiu: transform,
  xocdia: transformXocDia,
};

async function poll(key) {
  try {
    const r = await fetch(SOURCES[key], { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (!Array.isArray(data?.list)) throw new Error('invalid payload');
    const fn = TRANSFORMS[key];
    cache[key] = data.list.slice(0, 10).map(fn);
  } catch (e) {
    console.error(`[${key}] ${e.message}`);
  }
}

function boot(key) {
  poll(key);
  setInterval(() => poll(key), 5000);
}

Object.keys(SOURCES).forEach(boot);

const serve = (key) => (req, res) => {
  const data = cache[key];
  if (!data) return res.status(503).json({ error: 'warming up' });
  res.json(data);
};

app.get('/api/lc79/taixiumd5', serve('taixiumd5'));
app.get('/api/lc79/taixiu',    serve('taixiu'));
app.get('/api/lc79/xocdia',    serve('xocdia'));

app.get('/health', (_req, res) => {
  const status = Object.fromEntries(Object.entries(cache).map(([key, value]) => [key, value ? 'ok' : 'warmup']));
  res.json({ service: 'LC79', status: Object.values(status).every(v => v === 'ok') ? 'ok' : 'warmup', channels: status, uptime: process.uptime(), now: new Date().toISOString() });
});

app.listen(PORT, '0.0.0.0', () => console.log(`LC79 up :${PORT}`));