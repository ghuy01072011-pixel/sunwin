const express = require('express');
const { spawn } = require('child_process');
const path = require('path');

const app = express();
const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const PY_PORT = Number(process.env.PY_PORT || 3003);
const LC_PORT = Number(process.env.LC_PORT || 3002);
const BETVIP_PORT = Number(process.env.BETVIP_PORT || 3001);
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

const services = [
  { name: 'BetVIP', command: process.execPath, args: [path.join(ROOT, 'betvip.js')], port: BETVIP_PORT },
  { name: 'LC79', command: process.execPath, args: [path.join(ROOT, 'lc79.js')], port: LC_PORT },
  { name: 'Python Game Hub', command: PYTHON, args: [path.join(ROOT, 'python_hub.py')], port: PY_PORT }
];

const endpoints = [
  // LC79
  ['LC79','Tài Xỉu MD5','/api/lc79/taixiumd5',LC_PORT],
  ['LC79','Tài Xỉu','/api/lc79/taixiu',LC_PORT],
  ['LC79','Xóc Đĩa','/api/lc79/xocdia',LC_PORT],
  // BetVIP
  ['BetVIP','Tài Xỉu','/api/betvip/taixiu',BETVIP_PORT],
  ['BetVIP','Tài Xỉu MD5','/api/betvip/taixiumd5',BETVIP_PORT],
  ['BetVIP','Tài Xỉu (List)','/api/betvip/taixiu/list',BETVIP_PORT],
  ['BetVIP','Tài Xỉu MD5 (List)','/api/betvip/taixiumd5/list',BETVIP_PORT],
  ['BetVIP','Health','/api/betvip/health',BETVIP_PORT],
  // 789Club
  ['789Club','Tài Xỉu','/api/789club/taixiu',PY_PORT],
  ['789Club','Sicbo','/api/789club/sicbo',PY_PORT],
  ['789Club','Tài Xỉu Raw','/789/api/tx',PY_PORT],
  ['789Club','Sicbo Raw','/789/api/sicbo',PY_PORT],
  ['789Club','Tài Xỉu History','/789/api/tx/history',PY_PORT],
  ['789Club','Sicbo History','/789/api/sicbo/history',PY_PORT],
  ['789Club','Thông báo','/789/api/notifications',PY_PORT],
  // B52Club
  ['B52Club','Tài Xỉu','/api/b52club/taixiu',PY_PORT],
  ['B52Club','Tài Xỉu MD5','/api/b52club/taixiumd5',PY_PORT],
  ['B52Club','Sicbo','/api/b52club/sicbo',PY_PORT],
  ['B52Club','All Data','/api/b52club/all',PY_PORT],
  ['B52Club','Tài Xỉu History','/api/b52club/taixiu/history',PY_PORT],
  ['B52Club','Tài Xỉu MD5 History','/api/b52club/taixiumd5/history',PY_PORT],
  ['B52Club','Sicbo History','/api/b52club/sicbo/history',PY_PORT],
  // RikVIP
  ["RikVIP", "T\u00e0i X\u1ec9u", "/rikvip/api/tx", PY_PORT],
  // RikVIP
  ["RikVIP", "T\u00e0i X\u1ec9u MD5", "/rikvip/api/md5", PY_PORT],
  // RikVIP
  ["RikVIP", "L\u1ecbch s\u1eed", "/rikvip/api/tx/history", PY_PORT],
  // RikVIP
  ["RikVIP", "API", "/rikvip/api/tx/history/<int:n>", PY_PORT],
  // RikVIP
  ["RikVIP", "L\u1ecbch s\u1eed", "/rikvip/api/md5/history", PY_PORT],
  // RikVIP
  ["RikVIP", "API", "/rikvip/api/md5/history/<int:n>", PY_PORT],
  // RikVIP
  ["RikVIP", "Sicbo", "/rikvip/api/sicbo", PY_PORT],
  // RikVIP
  ["RikVIP", "L\u1ecbch s\u1eed", "/rikvip/api/sicbo/history", PY_PORT],
  // RikVIP
  ["RikVIP", "API", "/rikvip/api/sicbo/history/<int:n>", PY_PORT],
  // XocDia88
  ["XocDia88", "T\u00e0i X\u1ec9u", "/xocdia88/api/tx", PY_PORT],
  // XocDia88
  ["XocDia88", "T\u00e0i X\u1ec9u MD5", "/xocdia88/api/md5", PY_PORT],
  // XocDia88
  ["XocDia88", "L\u1ecbch s\u1eed", "/xocdia88/api/tx/history", PY_PORT],
  // XocDia88
  ["XocDia88", "API", "/xocdia88/api/tx/history/<int:n>", PY_PORT],
  // XocDia88
  ["XocDia88", "L\u1ecbch s\u1eed", "/xocdia88/api/md5/history", PY_PORT],
  // XocDia88
  ["XocDia88", "API", "/xocdia88/api/md5/history/<int:n>", PY_PORT],
  // Luck8
  ["Luck8", "T\u00e0i X\u1ec9u MD5", "/luck8/api/txmd5", PY_PORT],
  // Luck8
  ["Luck8", "L\u1ecbch s\u1eed", "/luck8/api/txmd5/history", PY_PORT],
  // Son789
  ["Son789", "T\u00e0i X\u1ec9u", "/son789/api/tx", PY_PORT],
  // Son789
  ["Son789", "L\u1ecbch s\u1eed", "/son789/api/tx/history", PY_PORT],
  // Max789
  ["Max789", "T\u00e0i X\u1ec9u", "/max789/api/tx", PY_PORT],
  // Max789
  ["Max789", "T\u00e0i X\u1ec9u MD5", "/max789/api/md5", PY_PORT],
  // Max789
  ["Max789", "L\u1ecbch s\u1eed", "/max789/api/tx/history", PY_PORT],
  // Max789
  ["Max789", "API", "/max789/api/tx/history/<int:n>", PY_PORT],
  // Max789
  ["Max789", "L\u1ecbch s\u1eed", "/max789/api/md5/history", PY_PORT],
  // Max789
  ["Max789", "API", "/max789/api/md5/history/<int:n>", PY_PORT],
  // SumClub
  ["SumClub", "T\u00e0i X\u1ec9u", "/sumclub/api/tx", PY_PORT],
  // SumClub
  ["SumClub", "T\u00e0i X\u1ec9u MD5", "/sumclub/api/md5", PY_PORT],
  // SumClub
  ["SumClub", "L\u1ecbch s\u1eed", "/sumclub/api/tx/history", PY_PORT],
  // SumClub
  ["SumClub", "API", "/sumclub/api/tx/history/<int:n>", PY_PORT],
  // SumClub
  ["SumClub", "L\u1ecbch s\u1eed", "/sumclub/api/md5/history", PY_PORT],
  // SumClub
  ["SumClub", "API", "/sumclub/api/md5/history/<int:n>", PY_PORT],
  // Sao789
  ["Sao789", "T\u00e0i X\u1ec9u", "/sao789/api/tx", PY_PORT],
  // Sao789
  ["Sao789", "T\u00e0i X\u1ec9u MD5", "/sao789/api/md5", PY_PORT],
  // Sao789
  ["Sao789", "L\u1ecbch s\u1eed", "/sao789/api/tx/history", PY_PORT],
  // Sao789
  ["Sao789", "API", "/sao789/api/tx/history/<int:n>", PY_PORT],
  // Sao789
  ["Sao789", "L\u1ecbch s\u1eed", "/sao789/api/md5/history", PY_PORT],
  // Sao789
  ["Sao789", "API", "/sao789/api/md5/history/<int:n>", PY_PORT],
  // HitClub
  ['HitClub','Tài Xỉu','/api/hitclub/taixiu',PY_PORT],
  ['HitClub','Tài Xỉu MD5','/api/hitclub/taixiumd5',PY_PORT],
  ['HitClub','Sicbo','/api/hitclub/sicbo',PY_PORT],
  ['HitClub','Tài Xỉu Raw','/hitclub/api/tx',PY_PORT],
  ['HitClub','Tài Xỉu MD5 Raw','/hitclub/api/md5',PY_PORT],
  ['HitClub','Sicbo Raw','/hitclub/api/sicbo',PY_PORT],
  ['HitClub','Tài Xỉu History','/hitclub/api/tx/history',PY_PORT],
  ['HitClub','MD5 History','/hitclub/api/md5/history',PY_PORT],
  ['HitClub','Sicbo History','/hitclub/api/sicbo/history',PY_PORT]
].map(([group,title,route,port], id) => ({ id, group, title, path: route, port }));

const children = new Map();
const restartTimers = new Map();
const serviceState = new Map();
let shuttingDown = false;

function startService(service) {
  if (shuttingDown) return;
  const child = spawn(service.command, service.args, {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(service.port),
      BETVIP_PORT: String(service.port),
      DATA_DIR: process.env.DATA_DIR || path.join(ROOT, 'data')
    },
    stdio: 'inherit'
  });
  children.set(service.name, child);
  serviceState.set(service.name, { status: 'starting', port: service.port, restarts: (serviceState.get(service.name)?.restarts || 0) });
  console.log(`[${service.name}] started pid=${child.pid} port=${service.port}`);

  child.on('error', err => {
    console.error(`[${service.name}] spawn error: ${err.message}`);
    serviceState.set(service.name, { ...serviceState.get(service.name), status: 'error', error: err.message });
  });

  child.on('exit', (code, signal) => {
    children.delete(service.name);
    const old = serviceState.get(service.name) || {};
    const restarts = (old.restarts || 0) + 1;
    serviceState.set(service.name, { ...old, status: 'stopped', exitCode: code, signal, restarts });
    console.error(`[${service.name}] stopped code=${code} signal=${signal}`);
    if (!shuttingDown) {
      const delay = Math.min(30000, 2000 * Math.pow(2, Math.min(restarts - 1, 4)));
      console.log(`[${service.name}] restart in ${delay}ms`);
      const timer = setTimeout(() => startService(service), delay);
      restartTimers.set(service.name, timer);
    }
  });
}
services.forEach(startService);

async function probeService(service) {
  try {
    const response = await fetch(`http://127.0.0.1:${service.port}/health`, { signal: AbortSignal.timeout(4500) });
    return { status: response.ok ? 'online' : 'degraded', http: response.status };
  } catch (error) {
    return { status: 'starting_or_offline', error: error.message };
  }
}

app.get('/health', async (_req, res) => {
  const checks = await Promise.all(services.map(async s => [s.name, await probeService(s)]));
  const results = Object.fromEntries(checks);
  const allOnline = Object.values(results).every(x => x.status === 'online');
  res.status(allOnline ? 200 : 503).json({
    service: 'HUY API HUB',
    status: allOnline ? 'ok' : 'degraded',
    uptime_seconds: Math.floor(process.uptime()),
    now: new Date().toISOString(),
    services: results
  });
});

app.get('/api/hub/status', async (_req, res) => {
  const checks = await Promise.all(services.map(async s => [s.name, {
    process: serviceState.get(s.name) || { status: 'unknown' },
    health: await probeService(s)
  }]));
  res.json({ status: 'ok', uptime_seconds: Math.floor(process.uptime()), services: Object.fromEntries(checks) });
});

app.get('/api/hub/endpoints', (_req, res) => {
  res.json(endpoints.map(e => ({ ...e, url: `${process.env.RENDER_EXTERNAL_URL || ''}${e.path}` })));
});

// Proxy all registered routes through the single public origin.
app.get('/open/:id', async (req, res) => {
  const item = endpoints[Number(req.params.id)];
  if (!item) return res.status(404).json({ error: 'Endpoint not found' });
  try {
    const upstream = await fetch(`http://127.0.0.1:${item.port}${item.path}${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`, {
      signal: AbortSignal.timeout(12000)
    });
    const body = await upstream.text();
    res.status(upstream.status);
    res.type(upstream.headers.get('content-type') || 'application/json');
    res.send(body);
  } catch (error) {
    res.status(502).json({ error: 'Service unavailable', detail: error.message, endpoint: item.path });
  }
});

// Direct same-domain API paths; query parameters and original JSON are preserved.
for (const item of endpoints) {
  app.get(item.path, async (req, res) => {
    try {
      const target = `http://127.0.0.1:${item.port}${item.path}${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`;
      const upstream = await fetch(target, { signal: AbortSignal.timeout(12000) });
      const body = await upstream.text();
      res.status(upstream.status);
      res.type(upstream.headers.get('content-type') || 'application/json');
      res.send(body);
    } catch (error) {
      res.status(502).json({ error: 'Service unavailable', detail: error.message, endpoint: item.path });
    }
  });
}

app.get('/', (_req, res) => {
  const groups = [...new Set(endpoints.map(e => e.group))];
  const cards = groups.map(group => {
    const items = endpoints.filter(e => e.group === group);
    return `<section class="group"><div class="group-head"><div><span class="dot"></span><h2>${group}</h2></div><span class="count">${items.length} ENDPOINT</span></div><div class="endpoint-list">${items.map(e => `
      <a class="endpoint" href="${e.path}" target="_blank" rel="noopener"><span class="ep-icon">⌘</span><span class="ep-info"><b>${e.title}</b><small>${e.path}</small></span><span class="method">GET</span><span class="arrow">↗</span></a>`).join('')}</div></section>`;
  }).join('');
  res.type('html').send(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HUY API HUB</title>
  <style>
  *{box-sizing:border-box}body{margin:0;background:#090d18;color:#eef2ff;font-family:Inter,system-ui,-apple-system,Arial,sans-serif;min-height:100vh}.wrap{max-width:1100px;margin:auto;padding:30px 18px 60px}
  .top{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:25px}.brand{display:flex;align-items:center;gap:13px}.logo{width:46px;height:46px;border-radius:15px;background:linear-gradient(135deg,#7c5cff,#23c6d8);display:grid;place-items:center;font-size:23px;font-weight:900}h1{font-size:22px;margin:0}.sub{font-size:12px;color:#8792ad;margin-top:4px}.live{font-size:11px;color:#70e6b0;background:#102b27;border:1px solid #205b4b;padding:8px 12px;border-radius:30px}
  .hero{padding:25px;border:1px solid #202b43;border-radius:22px;background:radial-gradient(ellipse at 90% 0%,#34306b66,transparent 45%),linear-gradient(135deg,#151d32,#101625);margin-bottom:20px}.eyebrow{font-size:11px;letter-spacing:2px;color:#9b8cff;font-weight:800}.hero h2{font-size:27px;margin:10px 0 7px}.hero p{color:#9aa6c0;margin:0;font-size:13px;line-height:1.6}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:20px}.stat{background:#0d1424;border:1px solid #25304a;border-radius:14px;padding:13px}.stat b{display:block;font-size:21px}.stat span{font-size:11px;color:#8995af}
  .group{background:#111827;border:1px solid #222e45;border-radius:19px;padding:18px;margin:14px 0}.group-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:13px}.group-head>div{display:flex;align-items:center;gap:10px}.group h2{font-size:16px;margin:0}.dot{width:9px;height:9px;border-radius:50%;background:#54dda3;box-shadow:0 0 12px #54dda3}.count{font-size:10px;color:#8290ad;letter-spacing:1px}.endpoint-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
  .endpoint{display:flex;align-items:center;gap:11px;min-width:0;padding:13px;background:#0c1321;border:1px solid #202c43;border-radius:13px;color:inherit;text-decoration:none;transition:.18s}.endpoint:hover{transform:translateY(-2px);border-color:#7668e9;background:#151b30}.ep-icon{width:34px;height:34px;flex:none;border-radius:10px;background:#24264a;color:#a99aff;display:grid;place-items:center}.ep-info{min-width:0;flex:1}.ep-info b{display:block;font-size:12px;margin-bottom:4px}.ep-info small{display:block;color:#8490aa;font-size:10px;overflow-wrap:anywhere}.method{font-size:9px;color:#6be0a8;background:#153329;padding:4px 6px;border-radius:5px}.arrow{color:#8995ad}
  .bottom{color:#8490aa;font-size:11px;text-align:center;margin-top:25px}.status{display:inline-block;margin-top:12px;padding:8px 12px;border:1px solid #26334d;border-radius:10px;background:#0d1424;color:#b7c2dc;font-size:11px}
  @media(max-width:620px){.wrap{padding:20px 12px 40px}.hero{padding:19px}.hero h2{font-size:23px}.endpoint-list{grid-template-columns:1fr}.stats{gap:8px}.stat{padding:10px}.stat b{font-size:18px}.top{align-items:flex-start}.live{font-size:10px}}
  </style></head><body><main class="wrap"><header class="top"><div class="brand"><div class="logo">H</div><div><h1>HUY API HUB</h1><div class="sub">Unified Gateway · 12 Game Systems</div></div></div><div class="live">● AUTO MONITOR</div></header>
  <div class="hero"><div class="eyebrow">API MANAGEMENT</div><h2>All endpoints. One gateway.</h2><p>Chọn endpoint để mở JSON trực tiếp. Các dịch vụ được giám sát tiến trình và tự khởi động lại nếu bị dừng.</p><div class="stats"><div class="stat"><b>12</b><span>Hệ thống</span></div><div class="stat"><b>${endpoints.length}</b><span>Endpoints</span></div><div class="stat"><b>24/7*</b><span>Process monitor</span></div></div><div class="status" id="status">Đang kiểm tra dịch vụ...</div></div>
  ${cards}<div class="bottom">HUY API HUB · Health: <a style="color:#a99aff" href="/health">/health</a> · Status: <a style="color:#a99aff" href="/api/hub/status">/api/hub/status</a><br>*Thời gian hoạt động phụ thuộc nhà cung cấp hosting.</div></main><script>
  async function refresh(){try{const r=await fetch('/api/hub/status');const j=await r.json();const rows=Object.entries(j.services||{}).map(([n,v])=>n+': '+v.health.status);document.getElementById('status').textContent=rows.join(' · ')}catch(e){document.getElementById('status').textContent='Không lấy được trạng thái'}}refresh();setInterval(refresh,20000);
  </script></body></html>`);
});

// Optional self-ping for diagnostics/availability checks. Does not override host sleep policies.
const AUTO_PING = process.env.AUTO_PING === 'true';
const PING_INTERVAL_MS = Math.max(60000, Number(process.env.PING_INTERVAL_MS || 300000));
if (AUTO_PING) {
  setInterval(async () => {
    try {
      const target = process.env.RENDER_EXTERNAL_URL || `http://127.0.0.1:${PORT}`;
      await fetch(`${target.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(8000) });
      console.log('[auto-ping] health ping sent');
    } catch (err) {
      console.error('[auto-ping]', err.message);
    }
  }, PING_INTERVAL_MS).unref();
}

app.listen(PORT, '0.0.0.0', () => console.log(`HUY API HUB running on :${PORT}`));

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const timer of restartTimers.values()) clearTimeout(timer);
  for (const child of children.values()) child.kill('SIGTERM');
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
