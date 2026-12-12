const express = require('express');
const { spawn } = require('child_process');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;

const SERVICES = [
  { name: 'LC79', port: 3002, command: 'node', args: [path.join(ROOT, 'lc79.js')] },
  { name: 'BetVIP', port: 3001, command: 'node', args: [path.join(ROOT, 'betvip.js')] },
  { name: '789Club', port: 3003, command: process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), args: [path.join(ROOT, '789club_server.py')] }
];

const endpoints = [
  { group: 'LC79', title: 'Tài Xỉu MD5', path: '/api/lc79/taixiumd5', port: 3002 },
  { group: 'LC79', title: 'Tài Xỉu', path: '/api/lc79/taixiu', port: 3002 },
  { group: 'LC79', title: 'Xóc Đĩa', path: '/api/lc79/xocdia', port: 3002 },
  { group: 'BetVIP', title: 'Tài Xỉu', path: '/api/betvip/taixiu', port: 3001 },
  { group: 'BetVIP', title: 'Tài Xỉu MD5', path: '/api/betvip/taixiumd5', port: 3001 },
  { group: 'BetVIP', title: 'Tài Xỉu (List)', path: '/api/betvip/taixiu/list', port: 3001 },
  { group: 'BetVIP', title: 'Tài Xỉu MD5 (List)', path: '/api/betvip/taixiumd5/list', port: 3001 },
  { group: 'BetVIP', title: 'Health', path: '/api/betvip/health', port: 3001 },
  { group: '789Club', title: 'Tài Xỉu', path: '/api/789club/taixiu', port: 3003 },
  { group: '789Club', title: 'Tài Xỉu (Raw)', path: '/789/api/tx', port: 3003 },
  { group: '789Club', title: 'Sicbo', path: '/api/789club/sicbo', port: 3003 },
  { group: '789Club', title: 'Sicbo (Raw)', path: '/789/api/sicbo', port: 3003 },
  { group: '789Club', title: 'Tài Xỉu (History)', path: '/789/api/tx/history', port: 3003 },
  { group: '789Club', title: 'Sicbo (History)', path: '/789/api/sicbo/history', port: 3003 },
  { group: '789Club', title: 'Thông báo', path: '/789/api/notifications', port: 3003 }
];

const children = [];
function startServices() {
  for (const service of SERVICES) {
    const child = spawn(service.command, service.args, {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(service.port),
        BETVIP_PORT: String(service.port),
        DATA_DIR: path.join(ROOT, 'data')
      },
      stdio: 'inherit',
      shell: process.platform === 'win32'
    });
    children.push(child);
    console.log(`[${service.name}] starting on port ${service.port}`);
    child.on('exit', code => console.log(`[${service.name}] stopped (${code})`));
    child.on('error', err => console.error(`[${service.name}] ${err.message}`));
  }
}
startServices();

app.get('/api/hub/endpoints', (_req, res) => {
  res.json(endpoints.map(e => ({ ...e, url: `http://localhost:${e.port}${e.path}` })));
});

// Mở endpoint qua cùng domain của trang chủ (không lộ cổng nội bộ).
app.get('/open/:id', async (req, res) => {
  const item = endpoints[Number(req.params.id)];
  if (!item) return res.status(404).json({ error: 'Endpoint not found' });
  try {
    const upstream = await fetch(`http://127.0.0.1:${item.port}${item.path}`);
    const body = await upstream.text();
    res.status(upstream.status);
    res.type(upstream.headers.get('content-type') || 'application/json');
    res.send(body);
  } catch (error) {
    res.status(502).json({ error: 'Service unavailable', detail: error.message });
  }
});

app.get('/', (_req, res) => {
  const groups = ['LC79', 'BetVIP', '789Club'];
  const cards = groups.map(group => {
    const items = endpoints.filter(e => e.group === group);
    return `<section class="group">
      <div class="group-head"><div><span class="dot"></span><h2>${group}</h2></div><span class="count">${items.length} ENDPOINT</span></div>
      <div class="endpoint-list">${items.map(e => `
        <a class="endpoint" href="/open/${endpoints.indexOf(e)}" target="_blank" rel="noopener">
          <span class="ep-icon">⌘</span><span class="ep-info"><b>${e.title}</b><small>${e.path}</small></span><span class="method">GET</span><span class="arrow">↗</span>
        </a>`).join('')}</div>
    </section>`;
  }).join('');
  res.type('html').send(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Huy API Hub</title>
  <style>
  *{box-sizing:border-box}body{margin:0;background:#090d18;color:#eef2ff;font-family:Inter,system-ui,-apple-system,Arial,sans-serif;min-height:100vh}
  .wrap{max-width:1050px;margin:auto;padding:34px 20px 60px}.top{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:28px}
  .brand{display:flex;align-items:center;gap:13px}.logo{width:46px;height:46px;border-radius:15px;background:linear-gradient(135deg,#7c5cff,#23c6d8);display:grid;place-items:center;font-size:23px;font-weight:900;box-shadow:0 8px 30px #6754ff44}
  h1{font-size:22px;margin:0;letter-spacing:-.5px}.sub{font-size:12px;color:#8792ad;margin-top:4px}.live{font-size:11px;color:#70e6b0;background:#102b27;border:1px solid #205b4b;padding:8px 12px;border-radius:30px;white-space:nowrap}
  .hero{padding:26px;border:1px solid #202b43;border-radius:22px;background:radial-gradient(ellipse at 90% 0%,#34306b66,transparent 45%),linear-gradient(135deg,#151d32,#101625);margin-bottom:22px}
  .eyebrow{font-size:11px;letter-spacing:2px;color:#9b8cff;font-weight:800}.hero h2{font-size:27px;margin:10px 0 7px;letter-spacing:-.8px}.hero p{color:#9aa6c0;margin:0;font-size:13px;line-height:1.6}
  .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:22px}.stat{background:#0d1424;border:1px solid #25304a;border-radius:14px;padding:13px}.stat b{display:block;font-size:21px}.stat span{font-size:11px;color:#8995af}
  .group{background:#111827;border:1px solid #222e45;border-radius:19px;padding:18px;margin:14px 0}.group-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:13px}.group-head>div{display:flex;align-items:center;gap:10px}.group h2{font-size:16px;margin:0}.dot{width:9px;height:9px;border-radius:50%;background:#54dda3;box-shadow:0 0 12px #54dda3}.count{font-size:10px;color:#8290ad;letter-spacing:1px}
  .endpoint-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.endpoint{display:flex;align-items:center;gap:11px;min-width:0;padding:13px;background:#0c1321;border:1px solid #202c43;border-radius:13px;color:inherit;text-decoration:none;transition:.18s}.endpoint:hover{transform:translateY(-2px);border-color:#7668e9;background:#151b30}
  .ep-icon{width:34px;height:34px;flex:none;border-radius:10px;background:#24264a;color:#a99aff;display:grid;place-items:center;font-size:17px}.ep-info{min-width:0;flex:1}.ep-info b{display:block;font-size:12px;margin-bottom:4px}.ep-info small{display:block;color:#8490aa;font-size:10px;overflow-wrap:anywhere}.method{font-size:9px;color:#6be0a8;background:#153329;padding:4px 6px;border-radius:5px}.arrow{color:#8995ad}
  footer{text-align:center;color:#697590;font-size:11px;margin-top:26px}
  @media(max-width:620px){.wrap{padding:22px 13px 40px}.hero{padding:20px}.hero h2{font-size:23px}.endpoint-list{grid-template-columns:1fr}.stats{gap:8px}.stat{padding:11px}.stat b{font-size:18px}.top{align-items:flex-start}.live{font-size:10px}}
  </style></head><body><main class="wrap">
  <header class="top"><div class="brand"><div class="logo">H</div><div><h1>HUY API HUB</h1><div class="sub">Central API Gateway · Multi services</div></div></div><div class="live">● SYSTEM STARTING</div></header>
  <div class="hero"><div class="eyebrow">API MANAGEMENT</div><h2>Tất cả endpoint, một nơi.</h2><p>Chọn endpoint bên dưới để mở dữ liệu JSON trực tiếp. Các dịch vụ được khởi chạy cùng trang quản lý.</p>
  <div class="stats"><div class="stat"><b>03</b><span>Hệ thống</span></div><div class="stat"><b>${endpoints.length}</b><span>Endpoint</span></div><div class="stat"><b>GET</b><span>Request method</span></div></div></div>
  ${cards}<footer>HUY API HUB · Endpoint launcher</footer></main></body></html>`);
});

app.listen(PORT, '0.0.0.0', () => console.log(`API HUB running on :${PORT}`));

function shutdown() {
  for (const child of children) child.kill();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
