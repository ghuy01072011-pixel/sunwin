import { readFile, writeFile, appendFile, mkdir, rename, chmod } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';
import WebSocket from 'ws';
import { encode, decode } from '@msgpack/msgpack';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { fetch, EnvHttpProxyAgent } from 'undici';
import { chromium } from 'playwright';

const __dirname = dirname(fileURLToPath(import.meta.url));
try {
  loadEnvFile(join(__dirname, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

// ============================================================================
// 0. CREDENTIALS — cập nhật tài khoản đăng nhập tại đây
// ============================================================================
const SUNWIN_DEFAULT_USERNAME = 'thandonghuydaixu';
const SUNWIN_DEFAULT_PASSWORD = 'GiaHuy2011@';

function resolveChromiumExecutable(explicitPath) {
  const candidates = [
    explicitPath,
    process.env.SUNWIN_CHROMIUM_PATH,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

// ============================================================================
// 1. REDACT
// ============================================================================
const sensitive = /password|passwd|token|authorization|cookie|secret|signature|code_verifier/i;
export function redact(value, key = '') {
  if (sensitive.test(key) || (key === 'code' && typeof value === 'string')) return '[REDACTED]';
  if (Array.isArray(value)) return value.map((v, i) => (value[0] === 1 && typeof value[1] === 'string' && i === 3 ? '[REDACTED]' : redact(v)));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, k)]));
  if (typeof value === 'string') {
    try { if (/^[\[{]/.test(value)) return redact(JSON.parse(value)); } catch {}
    try {
      if (/^(https?|wss?):\/\//.test(value)) {
        const u = new URL(value);
        for (const name of u.searchParams.keys()) {
          if (sensitive.test(name) || name === 'code' || (name === 'data' && u.pathname.includes('/auth/authorize'))) {
            u.searchParams.set(name, '[REDACTED]');
          }
        }
        return u.href;
      }
    } catch {}
    return value.replace(/eyJ[\w-]{10,}\.[\w-]+\.[\w-]+/g, '[REDACTED_JWT]');
  }
  return value;
}

// ============================================================================
// 2. HTTP & SESSION
// ============================================================================
let dispatcher;
try {
  dispatcher = new EnvHttpProxyAgent();
} catch {
  dispatcher = undefined;
}

export async function getJson(url, { token, headers = {}, method = 'GET', body, signal, timeoutMs = 20000 } = {}) {
  const response = await fetch(url, {
    ...(dispatcher ? { dispatcher } : {}),
    method,
    signal: signal || AbortSignal.timeout(timeoutMs),
    headers: {
      accept: 'application/json',
      ...(token ? { authorization: token } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} at ${new URL(url).origin}${new URL(url).pathname}`);
  return response.json();
}

export function unwrapAuthentication(value) {
  for (let i = 0; i < 5 && value && typeof value === 'object'; i++) {
    if (value.accessToken && value.info && value.signature) return value;
    value = value.data;
  }
  throw new Error('Missing accessToken/info/signature in session response');
}

export class Session {
  constructor(auth, { file, apiOrigin = 'https://api.azhkthg1.net', request = getJson } = {}) {
    this.auth = unwrapAuthentication(auth);
    this.file = file;
    this.apiOrigin = apiOrigin;
    this.refreshing = null;
    this.request = request;
    this.saving = Promise.resolve();
  }
  static async load(file, options = {}) {
    return new Session(JSON.parse(await readFile(file, 'utf8')), { ...options, file });
  }
  get token() { return this.auth.accessToken; }
  get wsToken() { return this.auth.wsToken || this.auth.info?.wsToken; }
  get username() { return this.auth.info?.username || ''; }
  get expiresAt() { return Number(this.auth.expireIn) || 0; }
  async save() {
    if (!this.file) return;
    const body = JSON.stringify(this.auth, null, 2);
    this.saving = this.saving.catch(() => {}).then(async () => {
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const temporary = `${this.file}.tmp`;
      await writeFile(temporary, body, { mode: 0o600 });
      await chmod(temporary, 0o600);
      await rename(temporary, this.file);
    });
    return this.saving;
  }
  async refresh({ force = false } = {}) {
    if (!force && this.expiresAt > Date.now() + 60000) return this.auth;
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.#refresh().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }
  async #refresh() {
    try {
      this.auth = unwrapAuthentication(await this.request(`${this.apiOrigin}/id?command=loginAccessToken`, { token: this.token }));
    } catch {
      const refreshToken = this.auth.refreshToken || this.auth.info?.refreshToken;
      if (!refreshToken) throw new Error('Session expired. Run: node sunwin-all.mjs login');
      const url = new URL(`${this.apiOrigin}/id`);
      url.searchParams.set('command', 'refreshToken');
      url.searchParams.set('refreshToken', refreshToken);
      const response = await this.request(url.href, { token: this.token });
      if (response.status !== 0 || !response.data?.accessToken) throw new Error('Session renewal rejected. Run: node sunwin-all.mjs login');
      this.auth = unwrapAuthentication(await this.request(`${this.apiOrigin}/id?command=loginAccessToken`, { token: response.data.accessToken }));
    }
    await this.save();
    return this.auth;
  }
  loginOptions(extra = {}) {
    return { info: JSON.stringify(this.auth.info), signature: this.auth.signature, ...extra };
  }
}

// ============================================================================
// 3. BROWSER LOGIN
// ============================================================================
export async function browserLogin({
  username,
  password,
  file = 'sessions/session.json',
  url = 'https://web.sunwin.review/?affId=Sunwin',
  executablePath = process.env.SUNWIN_CHROMIUM_PATH,
  headed = false,
  keepBrowser = false,
  onPage,
} = {}) {
  if (!username || !password) throw new Error('Set SUNWIN_USERNAME and SUNWIN_PASSWORD locally, or provide a session file.');
  const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
  const resolvedExecutablePath = resolveChromiumExecutable(executablePath);

  let browser;
  try {
    browser = await chromium.launch({
      headless: !headed,
      ...(resolvedExecutablePath ? { executablePath: resolvedExecutablePath } : {}),
      ...(proxy ? { proxy: { server: proxy } } : {}),
      args: ['--disable-dev-shm-usage', '--no-sandbox', '--disable-setuid-sandbox'],
    });
  } catch (launchError) {
    throw new Error(
      `Không mở được Chromium (${launchError.message}). Hãy chạy "npx playwright install chromium" hoặc đặt biến môi trường SUNWIN_CHROMIUM_PATH trỏ tới file thực thi Chromium/Chrome.`
    );
  }

  let authentication, session, page, completed = false;
  try {
    page = await browser.newPage({ viewport: { width: 1365, height: 768 } });
    if (onPage) await onPage(page);
    page.on('response', async (response) => {
      if (!response.url().includes('/auth/token') && !response.url().includes('command=loginAccessToken') && !/\/id(?:\?|$)/.test(response.url())) return;
      try {
        authentication = unwrapAuthentication(await response.json());
        if (session) {
          session.auth = authentication;
          await session.save();
        }
      } catch {}
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => {
      const cc = window.cc;
      const scene = cc?.director?.getScene();
      if (!scene) return false;
      const find = (n) => (n.name === 'lobby' && n.activeInHierarchy) || n.children.some(find);
      return find(scene);
    }, null, { timeout: 120000 });
    const formDeadline = Date.now() + 60000;
    while ((await page.locator('input[id^="EditBoxId_"]').count()) < 2) {
      if (Date.now() > formDeadline) throw new Error('Login form unavailable after lobby loading');
      await page.mouse.click(805, 40);
      await page.waitForTimeout(1200);
    }
    await page.mouse.click(615, 326);
    await page.keyboard.type(username, { delay: 40 });
    await page.mouse.click(608, 409);
    await page.keyboard.type(password, { delay: 40 });
    await page.mouse.click(778, 492);
    const deadline = Date.now() + 60000;
    while (!authentication && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 250));
    if (!authentication) throw new Error('Login did not return a valid token. Check credentials, captcha, or changed UI.');
    session = new Session(authentication, { file });
    await session.save();
    completed = true;
    if (keepBrowser) {
      session.browser = browser;
      session.page = page;
    }
    return session;
  } catch (error) {
    if (page) {
      try {
        await mkdir('artifacts', { recursive: true });
        await page.screenshot({ path: 'artifacts/login-error.png' });
      } catch {}
    }
    throw error;
  } finally {
    if (browser && (!completed || !keepBrowser)) await browser.close().catch(() => {});
  }
}

// ============================================================================
// 4. GAMES CONFIG (15 GAMES + SHORT ENDPOINT ALIASES)
// ============================================================================
const common = {
  adapter: 'ws',
  encoding: 'json',
  tokenQuery: true,
  loginExtra: { pid: 4, subi: true },
  pingZone: 'Simms',
  historyCommands: [],
};
const game = (key, name, gameId, url, zone, plugin, extra = {}) => ({
  ...common,
  key,
  name,
  gameId,
  url,
  zone,
  plugin,
  subscriptions: [{ cmd: 1950 }],
  snapshotCommands: [1950, 202],
  resultCommands: [907, 1956],
  ...extra,
});

export const games = [
  game('tai-xiu', 'Tài Xỉu', null, 'wss://websocket.azhkthg1.net/wsbinary', 'MiniGame', 'taixiuPlugin', {
    encoding: 'msgpack',
    loginExtra: {},
    loginUsername: 'empty',
    subscriptions: [{ cmd: 1005 }],
    snapshotCommands: [1005],
    resultCommands: [1003, 1004],
  }),
  game('tai-xiu-live', 'Tài Xỉu Live', 305, 'wss://ws-taixiu-ls.azhkthg1.com/websocket', 'Livestream', 'TaiXiuLivestreamPlugin', {
    pingZone: 'Livestream',
  }),
  game('sun-phung', 'Sun Phụng', 506, 'wss://xgame.azhkthg1.net/sunphung', 'XGame', 'SunPhungPlugin', {
    tokenQuery: false,
    loginExtra: { pid: 4, subi: true, slom: false },
    pingZone: 'XGame',
  }),
  game('sun-lan', 'Sun Lân', 508, 'wss://xgame.azhkthg1.net/qilin', 'ShakeDisk', 'QilinPlugin', {
    tokenQuery: false,
    loginExtra: { pid: 4, subi: true, slom: false },
  }),
  game('sun-rong', 'Sun Rồng', 501, 'wss://xgame.azhkthg1.net/sunrong', 'XGame', 'DragonWheelPlugin', {
    loginExtra: { pid: 4, subi: true, slom: false },
    pingZone: 'XGame',
    resultCommands: [1956, 1962],
  }),
  game('sun-rong-ho', 'Sun Rồng Hổ', 507, 'wss://xgame.azhkthg1.net/dragon-tiger', 'ShakeDisk', 'DragonTigerPlugin', {
    loginExtra: { pid: 4, subi: true, slom: false },
  }),
  game('xoc-dia-live', 'Xóc Đĩa Live', 306, 'wss://ws-xocdia-ls.azhkthg1.com/websocket', 'Livestream', 'ShakeDiskLivestreamPlugin', {
    pingZone: 'Livestream',
  }),
  game('xoc-dia-tu-linh', 'Xóc Đĩa Tứ Linh - Hoàng Kim Long', 14, 'wss://xdtl.azhkthg1.net/websocket', 'ShakeDisk', 'SD_HoangKimLongPlugin'),
  game('bau-cua-loc-thu', 'Bầu Cua Lộc Thú', 16, 'wss://xdtl.azhkthg1.net/websocket', 'ShakeDisk', 'BauCuaPlugin'),
  game('bau-cua', 'Bầu Cua', 12, 'wss://wscard.azhkthg1.net/websocket3', 'Simms', 'channelPlugin', {
    subscriptions: [{ cmd: 307, gid: 12, aid: 1 }],
    joinRoom: true,
    snapshotCommands: [202],
    resultCommands: [1104],
  }),
  { key: 'sun-the-thao', name: 'Sun Thể Thao', gameId: 300, adapter: 'sport', snapshotCommands: [], resultCommands: [] },
  { key: 'volta', name: 'Volta', gameId: 313, adapter: 'volta', snapshotCommands: [], resultCommands: [] },
  { key: 'voltas', name: 'VoltaS', gameId: 325, adapter: 'voltas', snapshotCommands: [], resultCommands: [] },
  { key: 'da-ga', name: 'Đá Gà', gameId: 326, adapter: 'cockfight', snapshotCommands: [], resultCommands: [] },
  { key: 'sicbo-md5', name: 'Sicbo MD5 / Tài Phú', gameId: 407, adapter: 'sicbo', snapshotCommands: [], resultCommands: [] },
];

export const GAME_ALIASES = {
  'sunwin': 'tai-xiu',
  'taixiu': 'tai-xiu',
  'tai-xiu': 'tai-xiu',
  'taixiulive': 'tai-xiu-live',
  'tai-xiu-live': 'tai-xiu-live',
  'sicbosun': 'sicbo-md5',
  'sicbo': 'sicbo-md5',
  'sicbomd5': 'sicbo-md5',
  'sicbo-md5': 'sicbo-md5',
  'sunphung': 'sun-phung',
  'sun-phung': 'sun-phung',
  'sunlan': 'sun-lan',
  'sun-lan': 'sun-lan',
  'sunrong': 'sun-rong',
  'sun-rong': 'sun-rong',
  'sunrongho': 'sun-rong-ho',
  'sun-rong-ho': 'sun-rong-ho',
  'xocdialive': 'xoc-dia-live',
  'xoc-dia-live': 'xoc-dia-live',
  'xocdiatulinh': 'xoc-dia-tu-linh',
  'xoc-dia-tu-linh': 'xoc-dia-tu-linh',
  'baucualocthu': 'bau-cua-loc-thu',
  'bau-cua-loc-thu': 'bau-cua-loc-thu',
  'baucua': 'bau-cua',
  'bau-cua': 'bau-cua',
  'sunthethao': 'sun-the-thao',
  'sun-the-thao': 'sun-the-thao',
  'volta': 'volta',
  'voltas': 'voltas',
  'daga': 'da-ga',
  'da-ga': 'da-ga',
};

export function resolveGameKey(input) {
  if (!input) return null;
  const clean = String(input).trim().toLowerCase();
  return GAME_ALIASES[clean] || clean;
}

export function selectGames(keys = 'all') {
  if (keys === 'all') return games;
  const selected = keys.split(',').map((raw) => {
    const k = resolveGameKey(raw);
    return games.find((game) => game.key === k);
  });
  if (selected.some((game) => !game)) throw new Error('Unknown game key. Run: node sunwin-all.mjs games');
  return selected;
}

// ============================================================================
// 5. NORMALIZE & STORE
// ============================================================================
export function extractPayload(frame) {
  if (Array.isArray(frame) && frame[0] === 5 && frame[1] && typeof frame[1] === 'object') return frame[1];
  if (frame && typeof frame === 'object' && !Array.isArray(frame)) return frame;
  return null;
}

export function classify(game, payload) {
  const command = payload.cmd ?? payload.command ?? payload.t ?? payload.type;
  if (game.resultCommands?.includes(Number(command)) || payload.status === 'ENDED' || payload.ended === true) return 'result';
  if (game.historyCommands?.includes(Number(command))) return 'history';
  if (game.snapshotCommands?.includes(Number(command))) return 'snapshot';
  return 'update';
}

export function sessionId(payload) {
  return payload.sessionId ?? payload.sid ?? payload.roundId ?? payload.round?.id ?? payload.eventId ?? payload.id
    ?? (typeof payload.d === 'string' && /^BC\d+$/.test(payload.d) ? payload.d : null);
}

export function historyLists(payload) {
  return ['htr', 'gr', 'history', 'histories', 'rounds', 'results', 'ls', 'lrs', 'h']
    .filter((key) => Array.isArray(payload[key]))
    .map((key) => ({ key, items: payload[key] }));
}

export function normalize(game, frame, previousSessionId = null, at = new Date().toISOString()) {
  const payload = extractPayload(frame);
  if (!payload) return null;
  const id = sessionId(payload) ?? previousSessionId;
  return {
    game: game.key,
    gameId: payload.gid ?? game.gameId ?? null,
    sessionId: id,
    kind: classify(game, payload),
    command: payload.cmd ?? payload.command ?? payload.t ?? payload.type ?? null,
    at,
    payload,
  };
}

export class Store {
  constructor({ directory = 'data', limit = 2000, onEvent = null } = {}) {
    this.directory = directory;
    this.limit = limit;
    this.onEvent = onEvent;
    this.games = new Map();
    this.queue = Promise.resolve();
    this.error = null;
  }
  state(game) {
    if (!this.games.has(game.key)) {
      this.games.set(game.key, {
        key: game.key,
        name: game.name,
        status: 'starting',
        currentSessionId: null,
        latest: null,
        snapshot: null,
        history: [],
        results: [],
        messages: 0,
        lastDataAt: null,
      });
    }
    return this.games.get(game.key);
  }
  async init(gamesList) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const game of gamesList) {
      const state = this.state(game);
      try {
        const previous = JSON.parse(await readFile(join(this.directory, `${game.key}.json`), 'utf8'));
        state.history = (previous.history || []).slice(-this.limit);
        state.results = (previous.results || []).slice(-this.limit);
        if (previous.latest) state.latest = previous.latest;
        if (previous.snapshot) state.snapshot = previous.snapshot;
        if (previous.currentSessionId !== undefined) state.currentSessionId = previous.currentSessionId;
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      }
    }
  }
  status(game, status, error = null) {
    const state = this.state(game);
    if (status === 'stopped' && state.status !== 'stopped') state.lastRunningStatus = state.status;
    state.status = status;
    if (status !== 'stopped') state.error = error ? String(redact(error)) : null;
    if (error) state.lastError = String(redact(error));
    this.persist(game);
  }
  ingest(game, frame, source = 'wss', kind = null) {
    const state = this.state(game);
    const event = normalize(game, frame, state.currentSessionId);
    if (!event) return null;
    if (kind) event.kind = kind;
    if (game.key === 'sun-phung') {
      if (event.command === 904) state.lastFlight = null;
      if (event.command === 914 && typeof event.payload.aM === 'number') state.lastFlight = { sessionId: event.sessionId, rate: event.payload.aM };
      if (event.command === 907) {
        event.payload = {
          ...event.payload,
          lastFlightRate: state.lastFlight?.sessionId === event.sessionId ? state.lastFlight.rate : null,
          rateSource: 'last-flight-event',
        };
      }
    }
    const safe = redact(event);
    state.latest = safe;
    state.lastDataAt = safe.at;
    state.messages++;
    state.status = 'streaming';
    state.error = null;
    if (event.sessionId !== null) state.currentSessionId = event.sessionId;
    if (event.kind === 'snapshot') state.snapshot = safe;
    for (const list of historyLists(event.payload)) {
      for (let i = 0; i < list.items.length; i++) {
        const item = list.items[i];
        const id = item && typeof item === 'object' ? sessionId(item) : null;
        this.addHistory(
          state,
          { source: 'server', field: list.key, sessionId: id, item: redact(item) },
          id === null ? `${list.key}:${JSON.stringify(redact(item))}:${i}` : `${list.key}:${id}`
        );
      }
    }
    if (event.kind === 'result') {
      const result = {
        source: source === 'https-history' ? 'server' : 'observed',
        sessionId: event.sessionId,
        command: event.command,
        at: event.at,
        payload: safe.payload,
      };
      const key = event.sessionId !== null ? `${event.sessionId}:${event.command}` : JSON.stringify(safe.payload);
      if (!state.results.some((r) => r.key === key)) {
        state.results.push({ key, ...result });
        state.results = state.results.slice(-this.limit);
      }
      this.addHistory(state, result, `observed:${key}`);
    }
    this.enqueue(async () => appendFile(join(this.directory, `${game.key}.jsonl`), JSON.stringify({ source, ...safe }) + '\n'));
    this.persist(game);
    this.onEvent?.({ source, ...safe });
    return safe;
  }
  addHistory(state, item, key) {
    if (!state.history.some((x) => x.key === key)) state.history.push({ key, ...item });
    state.history = state.history.slice(-this.limit);
  }
  persist(game) {
    const snapshot = JSON.stringify(this.state(game));
    this.enqueue(async () => {
      const file = join(this.directory, `${game.key}.json`);
      await writeFile(file + '.tmp', snapshot);
      await rename(file + '.tmp', file);
    });
  }
  enqueue(operation) {
    this.queue = this.queue.then(operation).catch((error) => { this.error = error; });
  }
  async flush() {
    await this.queue;
    if (this.error) throw this.error;
  }
  list() {
    return [...this.games.values()].map(({ key, name, status, messages, lastDataAt, error }) => ({
      key, name, status, messages, lastDataAt, error,
    }));
  }
}

// ============================================================================
// 6. WEBSOCKET CLIENT (NATIVE GAMES)
// ============================================================================
export function decodeFrame(data, binary = false) {
  return binary ? decode(new Uint8Array(data)) : JSON.parse(data.toString());
}

export class GameSocket {
  constructor(game, session, store, { password = '', WebSocketClass = WebSocket, reconnect = true, openTimeoutMs = 20000, idleTimeoutMs = 120000 } = {}) {
    this.games = Array.isArray(game) ? game : [game];
    game = this.games[0];
    Object.assign(this, { game, session, store, password, WebSocketClass, reconnect, openTimeoutMs, idleTimeoutMs });
    this.stopped = false;
    this.attempt = 0;
    this.generation = 0;
    this.ping = 0;
    this.timers = [];
  }
  async start() {
    this.stopped = false;
    return this.connect();
  }
  async connect() {
    if (this.stopped) return;
    const generation = ++this.generation;
    this.clearTimers();
    this.status('connecting');
    try {
      await this.session.refresh();
      if (this.stopped || generation !== this.generation) return;
      const url = new URL(this.game.url);
      if (this.game.tokenQuery) url.searchParams.set('token', this.session.wsToken);
      const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
      this.socket = new this.WebSocketClass(url.href, {
        ...(proxy ? { agent: new HttpsProxyAgent(proxy) } : {}),
        origin: 'https://web.sunwin.review',
        handshakeTimeout: this.openTimeoutMs,
        maxPayload: 10 * 1024 * 1024,
      });
      const socket = this.socket;
      let loggedIn = false, lastData = Date.now();
      socket.on('open', () => {
        if (this.stopped || generation !== this.generation) return;
        this.send([1, this.game.zone, this.game.loginUsername === 'empty' ? '' : this.session.username, this.password, this.session.loginOptions(this.game.loginExtra)]);
        this.timers.push(setTimeout(() => { if (!loggedIn) socket.close(1000, 'login timeout'); }, this.openTimeoutMs));
        this.timers.push(setInterval(() => {
          if (loggedIn) this.send([7, this.game.pingZone || this.game.zone, ++this.ping, 0]);
          if (Date.now() - lastData > this.idleTimeoutMs) socket.close(1000, 'data timeout');
        }, 5000));
      });
      socket.on('message', (data, binary) => {
        if (this.stopped || generation !== this.generation) return;
        try {
          const frame = decodeFrame(data, binary);
          if (Array.isArray(frame) && frame[0] === 1) {
            if (frame[1] === true) {
              loggedIn = true;
              this.attempt = 0;
              this.status('authenticated');
              for (const target of this.games) for (const payload of target.subscriptions) this.send([6, target.zone, target.plugin, payload]);
            } else {
              this.status('authentication_failed', 'Server rejected socket login');
              socket.close();
            }
            return;
          }
          if (Array.isArray(frame) && frame[0] === 2) {
            this.status('logged_out', 'Server ended session');
            socket.close();
            return;
          }
          if (this.game.joinRoom && Array.isArray(frame) && frame[0] === 5 && frame[1]?.cmd === 307 && frame[1]?.ri) {
            const room = frame[1].ri;
            this.send([3, this.game.zone, room.rid, room.pwd || '']);
            return;
          }
          if (Array.isArray(frame) && frame[0] === 5 && frame[1]?.cmd === 100) return;
          const payload = Array.isArray(frame) ? frame[1] : frame;
          const targets = this.games.length === 1 ? this.games : this.games.filter((g) => payload?.gid === g.gameId);
          let accepted = false;
          for (const target of targets) accepted = !!this.store.ingest(target, frame) || accepted;
          if (accepted) lastData = Date.now();
        } catch (error) {
          this.status('decode_error', redact(error.message));
        }
      });
      socket.on('error', (error) => this.status('error', redact(error.message)));
      socket.on('close', () => {
        if (generation !== this.generation) return;
        this.clearTimers();
        if (this.stopped) return;
        this.status('disconnected');
        if (this.reconnect) {
          const delay = Math.min(30000, 1000 * 2 ** Math.min(this.attempt++, 5));
          this.timers.push(setTimeout(() => this.connect(), delay));
        }
      });
    } catch (error) {
      this.status('error', redact(error.message));
      if (this.reconnect && !this.stopped) this.timers.push(setTimeout(() => this.connect(), 15000));
    }
  }
  status(status, error = null) { for (const target of this.games) this.store.status(target, status, error); }
  send(frame) { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(this.game.encoding === 'msgpack' ? encode(frame) : JSON.stringify(frame)); }
  clearTimers() { for (const timer of this.timers) { clearTimeout(timer); clearInterval(timer); } this.timers = []; }
  stop() { this.stopped = true; this.generation++; this.clearTimers(); this.socket?.terminate(); this.status('stopped'); }
}

// ============================================================================
// 7. PROVIDER CLIENT (SPORT, VOLTA, VOLTAS, DA GA)
// ============================================================================
const withToken = (url, token) => { const u = new URL(url); u.searchParams.set('token', token); return u.href; };
export function decodeProviderFrame(data) {
  let value = JSON.parse(data.toString());
  if (typeof value === 'string') value = JSON.parse(value);
  return value;
}
export function decodeProviderResponse(value) {
  if (typeof value === 'string') {
    if (!value) throw new Error('Provider returned an empty response');
    value = JSON.parse(value);
  }
  if (!value || typeof value !== 'object') throw new Error('Provider response is not game data');
  return value;
}
export function voltaEvents(value) {
  if (value?.t !== 'current') return [];
  const leagues = typeof value.d === 'string' ? JSON.parse(value.d) : value.d;
  if (!Array.isArray(leagues)) return [];
  return leagues.flatMap((league) => (league['2'] || []).map((row) => ({
    sessionId: row['8'] ?? null,
    home: row['2'],
    away: row['3'],
    winnerCode: row['25'] || 0,
    winner: row['25'] === 1 ? row['2'] : row['25'] === 2 ? row['3'] : null,
    md5: row['29'],
    reveal: row['30'],
    finish: row['28'],
    raw: row,
  })));
}
export function cockfightSession(data) {
  return { sessionId: data['3'] ?? null, status: data['7'], winner: data['11'] || null, raw: data };
}
export function cockfightHistory(statistics) {
  return { statistics, history: (statistics['0'] || []).map((row) => ({ winner: row['0'], index: row['1'] })) };
}

export class ProviderClient {
  constructor(game, session, store, { pollMs = 10000, request = getJson } = {}) {
    Object.assign(this, { game, session, store, pollMs, request });
    this.stopped = false;
    this.meta = null;
    this.timer = null;
    this.socket = null;
    this.pingTimer = null;
    this.polls = 0;
    this.ticking = false;
  }
  async start() {
    this.stopped = false;
    await this.tick();
    if (!this.stopped) this.timer = setInterval(() => this.tick(), this.pollMs);
  }
  async setup() {
    await this.session.refresh();
    const tokenResponse = await getJson('https://sport.azhkthg1.com/?command=get-token', { token: this.session.token });
    const token = tokenResponse.data?.token;
    if (!token) throw new Error('Provider token unavailable');
    this.meta = { token, obtainedAt: Date.now() };
    if (this.game.adapter === 'sport') {
      const settings = await getJson('https://gali.sb21.net/setting?agentId=32');
      this.meta.api = settings.domains.urlHomeExposeService;
      this.openFeed(withToken(`${settings.domains.urlHomeWebsocket}/ws?clientId=sun`, token), ['SUB:s:1']);
    } else if (this.game.adapter === 'volta') {
      const settings = await getJson('https://gali.sb21.net/volta/setting?agentId=32');
      this.meta.api = settings.domains.expose;
      await getJson(withToken(this.meta.api + '/user/getUserByToken', token));
      this.openFeed(withToken(settings.domains.socket + '/', token));
    } else if (this.game.adapter === 'voltas') {
      this.meta.api = 'https://volui.sb21.net/volta-be-ui';
      const headers = { token };
      const settings = await getJson(this.meta.api + '/agents/123/settings', { headers });
      const user = await getJson(withToken(this.meta.api + '/user', token));
      this.meta.playerId = user['5'];
      const socket = settings['4']?.[0];
      if (socket) {
        const url = new URL(withToken(socket + '/', token));
        url.searchParams.set('playerId', this.meta.playerId);
        this.openFeed(url.href);
      }
    } else if (this.game.adapter === 'cockfight') {
      this.meta.api = 'https://cofibeui.sportb2.com/cf-be';
      const user = await getJson(withToken(this.meta.api + '/user?agentId=32', token), { headers: { token, lng: 'vi' } });
      this.meta.playerId = user['5'];
      if (this.meta.playerId) this.openFeed('wss://cofi-ws.sportb2.com/?playerId=' + encodeURIComponent(this.meta.playerId));
    } else {
      throw new Error('Unsupported provider adapter');
    }
  }
  openFeed(url, subscriptions = []) {
    this.socket?.terminate();
    if (this.pingTimer) clearInterval(this.pingTimer);
    const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
    const socket = (this.socket = new WebSocket(url, {
      ...(proxy ? { agent: new HttpsProxyAgent(proxy) } : {}),
      origin: 'https://web.sunwin.review',
      handshakeTimeout: 20000,
      maxPayload: 20 * 1024 * 1024,
    }));
    let ping = 0;
    socket.on('open', () => {
      for (const item of subscriptions) socket.send(item);
      if (['volta', 'cockfight'].includes(this.game.adapter)) {
        this.pingTimer = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send('ping_' + ++ping);
        }, 5000);
      }
    });
    socket.on('message', (data) => {
      try {
        const value = decodeProviderFrame(data);
        if (value?.pong !== undefined) return;
        if (this.game.adapter === 'sport') {
          if (['event_up', 'event_ins', 'event_rm'].includes(value.t)) {
            const payload = { ...value.d, eventType: value.t };
            this.store.ingest(this.game, payload, 'wss', /END|FINISH|CLOSED/i.test(payload.status || '') ? 'result' : 'update');
          }
        } else if (this.game.adapter === 'volta') {
          for (const payload of voltaEvents(value)) this.store.ingest(this.game, payload, 'wss', payload.winner ? 'result' : 'snapshot');
        } else if (this.game.adapter === 'cockfight') {
          if (value[1] === 1) {
            const payload = cockfightSession(value[3]);
            this.store.ingest(this.game, payload, 'wss', payload.status === 'settled' && payload.winner ? 'result' : 'snapshot');
          } else if (value[1] === 3) {
            this.store.ingest(this.game, cockfightHistory(value[3]), 'wss', 'history');
          }
        } else {
          this.store.ingest(this.game, value, 'wss');
        }
      } catch {}
    });
    socket.on('error', () => {});
  }
  async tick() {
    if (this.stopped || this.ticking) return;
    this.ticking = true;
    try {
      if (!this.meta || Date.now() - this.meta.obtainedAt > 10 * 60 * 1000 || this.socket?.readyState === WebSocket.CLOSED) await this.setup();
      const { api, token } = this.meta;
      if (this.game.adapter === 'sport') {
        for (const isLive of [true, false]) {
          const data = await getJson(withToken(`${api}/event/get-event-market?agentId=32&days=2&isLive=${isLive}&sportId=1`, token));
          this.store.ingest(this.game, { isLive, data, providerSocketConnected: this.socket?.readyState === WebSocket.OPEN }, 'https', 'snapshot');
        }
      } else if (this.game.adapter === 'volta') {
        const headers = { token };
        const data = decodeProviderResponse(await this.request(withToken(`${api}/volta?agentId=1&days=1&isLive=true`, token), { headers }));
        this.store.ingest(this.game, { data, providerSocketConnected: this.socket?.readyState === WebSocket.OPEN }, 'https', 'snapshot');
        if (this.polls % 3 === 0) {
          const date = encodeURIComponent(new Date().toISOString());
          const history = decodeProviderResponse(await this.request(`${api}/volta/history?fromDate=${date}&timezoneOffset=-420&matchType=4&size=20`, { headers }));
          this.store.ingest(this.game, { history: history['1'] || [], total: history['0'] }, 'https-history', 'history');
          for (const row of history['1'] || []) {
            this.store.ingest(this.game, { sessionId: row['10'], winner: row['11'], proof: row['13'], raw: row, command: 'historical-result' }, 'https-history', 'result');
          }
        }
      } else if (this.game.adapter === 'voltas') {
        const headers = { token };
        const data = await getJson(`${api}/events`, { headers });
        for (const row of data) {
          this.store.ingest(
            this.game,
            { sessionId: row['8'], status: row['34'], raw: row, providerSocketConnected: this.socket?.readyState === WebSocket.OPEN },
            'https',
            /END|FINISH/i.test(row['34'] || '') ? 'result' : 'snapshot'
          );
        }
        if (this.polls % 3 === 0) {
          const statistics = await getJson(`${api}/statistics`, { headers });
          this.store.ingest(this.game, { statistics, history: statistics.winTeams || [] }, 'https-history', 'history');
        }
      } else if (this.game.adapter === 'cockfight') {
        const data = await this.request(`${api}/session`, { headers: { token, lng: 'vi' } });
        const payload = cockfightSession(data);
        this.store.ingest(this.game, payload, 'https', payload.status === 'settled' && payload.winner ? 'result' : 'snapshot');
        if (this.polls % 3 === 0) {
          const statistics = await this.request(`${api}/session/statistic`, { headers: { token, lng: 'vi' } });
          this.store.ingest(this.game, cockfightHistory(statistics), 'https-history', 'history');
        }
      }
      this.polls++;
    } catch (error) {
      this.store.status(this.game, 'error', redact(error.message));
      this.meta = null;
    } finally {
      this.ticking = false;
    }
  }
  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearInterval(this.pingTimer);
    this.socket?.terminate();
    while (this.ticking) await new Promise((r) => setTimeout(r, 25));
    this.store.status(this.game, 'stopped');
  }
}

// ============================================================================
// 8. SICBO CLIENT (CHROMIUM COCOS DECODER)
// ============================================================================
export function isSicboResult(snapshot) {
  return [3, 4].includes(Number(snapshot.state)) && !!snapshot.lastGameResults?.diceResult;
}
const readSicbo = () => {
  const cc = window.cc;
  if (!cc?.director?.getScene()) return { pending: true };
  let director;
  const walk = (node) => {
    for (const component of node.components) if (cc.js.getClassName(component) === 'GameDirector3979') director = component;
    node.children.forEach(walk);
  };
  walk(cc.director.getScene());
  const writer = director?._writer;
  if (!writer?._currPlaySessionNum) return { pending: true };
  return {
    state: director._currState?._stName,
    sessionId: writer._currPlaySessionNum,
    md5: writer._md5,
    keyResult: writer._keyResult,
    lastGameResults: writer._lastGameResults,
    resultHistory: writer._resultHistory,
    lastGateBonus: writer._lastGateBonus,
    lastGateBonusResult: writer._lastGateBonusResult,
  };
};
export function observeBrowserMiniGame(page, game, store) {
  page.on('websocket', (socket) => {
    if (!socket.url().includes('websocket.azhkthg1.net/wsbinary')) return;
    socket.on('framereceived', ({ payload }) => {
      try {
        const frame = decodeFrame(Buffer.isBuffer(payload) ? payload : Buffer.from(payload), Buffer.isBuffer(payload));
        if (Array.isArray(frame) && frame[0] === 5 && frame[1]?.cmd !== 100) store.ingest(game, frame, 'browser-wss');
      } catch (error) {
        store.status(game, 'decode_error', error.message);
      }
    });
  });
}
export class SicboClient {
  constructor(game, session, store) {
    Object.assign(this, { game, session, store });
    this.stopped = false;
    this.timer = null;
    this.signature = null;
    this.ticking = false;
  }
  async start() {
    const page = this.session.page;
    if (!page) throw new Error('Sicbo requires a browser login with SUNWIN_USERNAME and SUNWIN_PASSWORD.');
    this.store.status(this.game, 'loading_browser_game');
    await page.waitForFunction(() => {
      let found = false;
      const walk = (n) => { if (n.name === 'ico_sicbo' && n.activeInHierarchy) found = true; else n.children.forEach(walk); };
      const scene = window.cc?.director?.getScene();
      if (scene) walk(scene);
      return found;
    }, null, { timeout: 120000 });
    await page.waitForTimeout(2500);
    await page.evaluate(() => {
      let icon;
      const walk = (n) => { if (n.name === 'ico_sicbo') icon = n; else n.children.forEach(walk); };
      walk(window.cc.director.getScene());
      const button = icon?.getChildByName('Button')?.getComponent(window.cc.Button);
      if (!button?.interactable) throw new Error('Sicbo lobby entry unavailable');
      button.node.emit('click', button);
    });
    await page.waitForFunction(() => {
      let ready = false;
      const walk = (n) => {
        for (const c of n.components) if (window.cc.js.getClassName(c) === 'GameDirector3979' && c._writer?._currPlaySessionNum) ready = true;
        n.children.forEach(walk);
      };
      const scene = window.cc?.director?.getScene();
      if (scene) walk(scene);
      return ready;
    }, null, { timeout: 120000 });
    await this.tick();
    this.timer = setInterval(() => this.tick(), 1500);
  }
  async tick() {
    if (this.stopped || this.ticking) return;
    this.ticking = true;
    try {
      const snapshot = await this.session.page.evaluate(readSicbo);
      if (snapshot.pending) { this.store.status(this.game, 'waiting_browser_state'); return; }
      const signature = JSON.stringify(snapshot);
      if (signature === this.signature) return;
      this.signature = signature;
      const history = typeof snapshot.resultHistory === 'string'
        ? snapshot.resultHistory.split(',').filter(Boolean)
        : Array.isArray(snapshot.resultHistory) ? snapshot.resultHistory : [];
      const payload = { ...snapshot, history };
      const result = isSicboResult(snapshot);
      this.store.ingest(this.game, payload, 'browser-decoded', result ? 'result' : 'snapshot');
    } catch (error) {
      this.store.status(this.game, 'error', error.message);
    } finally {
      this.ticking = false;
    }
  }
  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    this.store.status(this.game, 'stopped');
  }
}

// ============================================================================
// 9. HTTP API SERVER (/api/<game> → JSON PHIÊN MỚI NHẤT CỦA GAME ĐÓ)
// ============================================================================
function pickLatestSession(state) {
  const current = state.latest || state.snapshot || null;
  const latestResult = state.results.length > 0 ? state.results[state.results.length - 1] : null;
  const session = current || latestResult || null;
  if (!session) return null;
  return {
    source: current ? 'live' : 'history',
    kind: session.kind || null,
    command: session.command ?? null,
    sessionId: session.sessionId ?? state.currentSessionId ?? null,
    at: session.at || state.lastDataAt,
    data: session.payload ?? null,
  };
}

function buildLatestSessionResponse(state, requestedAlias = null) {
  return {
    game: state.key,
    alias: requestedAlias || state.key,
    name: state.name,
    status: state.status,
    currentSessionId: state.currentSessionId,
    lastDataAt: state.lastDataAt,
    messages: state.messages,
    error: state.error || null,
    session: pickLatestSession(state),
  };
}

export function createApi(store, { host = '127.0.0.1', port = 3000 } = {}) {
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.setHeader('cache-control', 'no-store');
    response.setHeader('access-control-allow-origin', '*');

    const send = (code, data) => {
      response.statusCode = code;
      response.end(JSON.stringify(data));
    };

    if (request.method === 'OPTIONS') {
      response.statusCode = 204;
      response.end();
      return;
    }
    if (request.method !== 'GET') return send(405, { error: 'Read-only API: GET only' });

    const url = new URL(request.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);

    if (url.pathname === '/health') {
      return send(200, { games: store.list(), storageError: store.error?.message || null });
    }

    if (url.pathname === '/games' || url.pathname === '/api') {
      return send(200, {
        endpoints: Object.entries(GAME_ALIASES).map(([alias, key]) => ({
          endpoint: `/api/${alias}`,
          gameKey: key,
          active: store.games.has(key),
        })),
        games: store.list(),
      });
    }

    if (parts[0] === 'api' && parts[1]) {
      const requested = parts[1].toLowerCase();
      const canonicalKey = resolveGameKey(requested);
      const state = store.games.get(canonicalKey);
      if (!state) {
        return send(404, {
          error: `Game '${parts[1]}' not found or not enabled`,
          availableEndpoints: Object.keys(GAME_ALIASES).map((a) => `/api/${a}`),
        });
      }

      if (parts.length === 2) {
        return send(200, buildLatestSessionResponse(state, requested));
      }

      if (parts[2] === 'result') {
        const latestResult = state.results.length > 0 ? state.results[state.results.length - 1] : null;
        return send(200, {
          game: state.key,
          alias: requested,
          status: state.status,
          currentSessionId: state.currentSessionId,
          lastDataAt: state.lastDataAt,
          data: latestResult,
        });
      }

      if (['history', 'results', 'latest', 'snapshot'].includes(parts[2])) {
        let value = state[parts[2]];
        if (Array.isArray(value)) {
          const limit = Number(url.searchParams.get('limit') || 100);
          if (!Number.isInteger(limit) || limit < 1 || limit > 2000) return send(400, { error: 'limit must be an integer from 1 to 2000' });
          value = value.slice(-limit);
        }
        return send(200, { game: state.key, alias: requested, status: state.status, lastDataAt: state.lastDataAt, data: value });
      }
      return send(404, { error: 'Unknown endpoint' });
    }

    if (parts[0] !== 'games' || !parts[1]) return send(404, { error: 'Unknown endpoint' });
    const canonicalKey = resolveGameKey(parts[1]);
    const state = store.games.get(canonicalKey);
    if (!state) return send(404, { error: 'Unknown game' });
    if (parts.length === 2) return send(200, buildLatestSessionResponse(state, parts[1]));
    if (!['history', 'results', 'latest', 'snapshot'].includes(parts[2])) return send(404, { error: 'Unknown endpoint' });
    let value = state[parts[2]];
    if (Array.isArray(value)) {
      const limit = Number(url.searchParams.get('limit') || 100);
      if (!Number.isInteger(limit) || limit < 1 || limit > 2000) return send(400, { error: 'limit must be an integer from 1 to 2000' });
      value = value.slice(-limit);
    }
    send(200, { game: state.key, status: state.status, lastDataAt: state.lastDataAt, data: value });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

// ============================================================================
// 10. CLI RUNNER
// ============================================================================
export async function run({ args = process.argv.slice(2), fixedGame = null, printEvents = false, defaultNoServer = false } = {}) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      games: { type: 'string' },
      duration: { type: 'string', default: '0' },
      port: { type: 'string' },
      server: { type: 'boolean' },
      'no-server': { type: 'boolean' },
      stdout: { type: 'boolean' },
      headed: { type: 'boolean' },
      help: { type: 'boolean' },
      'tu-linh-room': { type: 'string', default: 'hoang-kim-long' },
    },
  });

  printEvents = printEvents || values.stdout;
  const info = printEvents ? console.error : console.log;
  const command = positionals[0] || 'collect';

  if (values.help) {
    console.log(
      fixedGame
        ? `Game: ${selectGames(fixedGame)[0].name} (${fixedGame})\nnode ${process.argv[1]} [--duration seconds] [--server] [--port 3000] [--headed]\nDữ liệu JSONL ra stdout; thông báo ra stderr. Ctrl+C để dừng.`
        : [
            'Cách dùng:',
            '  node sunwin-all.mjs [--games all|sunwin,sicbosun,volta,...] [--duration seconds] [--port 3000] [--no-server] [--stdout] [--headed]',
            '  node sunwin-all.mjs login',
            '  node sunwin-all.mjs games',
            'Phòng Tứ Linh: --tu-linh-room hoang-kim-long|chu-tuoc|huyen-vu|bach-ho',
            'Endpoint API mẫu: http://127.0.0.1:3000/api/sunwin , http://127.0.0.1:3000/api/sicbosun',
          ].join('\n')
    );
    return;
  }

  if (command === 'games') {
    const list = (fixedGame ? selectGames(fixedGame) : games).map(({ key, name, gameId, adapter }) => ({
      key,
      name,
      gameId,
      adapter,
      endpoints: Object.entries(GAME_ALIASES)
        .filter(([, targetKey]) => targetKey === key)
        .map(([alias]) => `/api/${alias}`),
    }));
    console.log(JSON.stringify(list, null, 2));
    return;
  }

  const file = process.env.SUNWIN_SESSION_FILE || 'sessions/session.json';
  const loginOptions = {
    username: process.env.SUNWIN_USERNAME || SUNWIN_DEFAULT_USERNAME,
    password: process.env.SUNWIN_PASSWORD || SUNWIN_DEFAULT_PASSWORD,
    file,
    headed: values.headed,
  };
  const clients = [];
  let session, server, store, stopping = false;

  async function shutdown() {
    if (stopping) return;
    stopping = true;
    await session?.browser?.close().catch(() => {});
    await Promise.all(clients.map((client) => client.stop()));
    if (server) await new Promise((r) => server.close(r));
    if (store) for (const state of store.games.values()) store.status({ key: state.key }, 'stopped');
    await store?.flush();
  }

  try {
    if (command === 'login') {
      session = await browserLogin(loginOptions);
      info('Session saved locally.');
      return;
    }
    if (command !== 'collect') throw new Error('Unknown command. Use collect, login, or games.');

    const duration = Number(values.duration);
    const port = Number(values.port || process.env.SUNWIN_PORT || 3000);
    if (!Number.isFinite(duration) || duration < 0) throw new Error('duration must be a non-negative number');
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port');
    if (fixedGame && values.games && values.games !== fixedGame) {
      throw new Error(`This file only reads ${fixedGame}. Run the file for the other game.`);
    }

    const selected = selectGames(fixedGame || values.games || process.env.SUNWIN_GAMES || 'all').map((g) => ({ ...g }));
    const rooms = {
      'hoang-kim-long': 'SD_HoangKimLongPlugin',
      'chu-tuoc': 'SD_HoaChuTuocPlugin',
      'huyen-vu': 'SD_HaiHuyenVuPlugin',
      'bach-ho': 'SD_PhongBachHoPlugin',
    };
    if (!rooms[values['tu-linh-room']]) throw new Error('Unknown Tu Linh room');
    const tuLinh = selected.find((g) => g.key === 'xoc-dia-tu-linh');
    if (tuLinh) tuLinh.plugin = rooms[values['tu-linh-room']];

    store = new Store({
      directory: process.env.SUNWIN_DATA_DIR || 'data',
      onEvent: printEvents ? (event) => console.log(JSON.stringify(event)) : null,
    });
    await store.init(selected);

    const wantsSicbo = selected.some((g) => g.adapter === 'sicbo');
    const mini = selected.find((g) => g.key === 'tai-xiu');
    if (wantsSicbo) {
      session = await browserLogin({
        ...loginOptions,
        keepBrowser: true,
        onPage: (page) => {
          if (mini) observeBrowserMiniGame(page, mini, store);
        },
      });
      const sicbo = new SicboClient(selected.find((g) => g.adapter === 'sicbo'), session, store);
      clients.push(sicbo);
      await sicbo.start();
    } else {
      try {
        session = await Session.load(file);
        await session.refresh();
      } catch (error) {
        if (!loginOptions.username || !loginOptions.password) throw error;
        session = await browserLogin(loginOptions);
      }
    }

    const groups = new Map();
    for (const game of selected.filter((g) => g.adapter === 'ws' && !(wantsSicbo && g.key === 'tai-xiu'))) {
      const key = game.url + '|' + game.zone;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(game);
    }
    for (const group of groups.values()) {
      clients.push(new GameSocket(group, session, store, { password: process.env.SUNWIN_PASSWORD || SUNWIN_DEFAULT_PASSWORD }));
    }
    for (const game of selected.filter((g) => ['sport', 'volta', 'voltas', 'cockfight'].includes(g.adapter))) {
      clients.push(new ProviderClient(game, session, store));
    }

    if (!values['no-server'] && (!defaultNoServer || values.server || values.port !== undefined)) {
      const host = process.env.SUNWIN_HOST || '127.0.0.1';
      server = await createApi(store, { host, port });
      const actualPort = server.address().port;
      info(`API listening on http://${host}:${actualPort}`);
      info(`Ví dụ endpoint: http://${host}:${actualPort}/api/sunwin , http://${host}:${actualPort}/api/sicbosun`);
    }

    await Promise.all(clients.filter((c) => !(c instanceof SicboClient)).map((c) => c.start()));
    info(`Collecting ${selected.map((g) => g.name).join(', ')}. Data directory: ${store.directory}`);

    const monitor = setInterval(() => info(JSON.stringify({ at: new Date().toISOString(), games: store.list() })), 15000);
    await new Promise((resolve) => {
      const done = () => {
        clearInterval(monitor);
        resolve();
      };
      process.once('SIGINT', done);
      process.once('SIGTERM', done);
      if (duration > 0) {
        const timer = setTimeout(done, duration * 1000);
        timer.unref();
      }
    });

    info(JSON.stringify({ final: store.list() }));
    await shutdown();
  } catch (error) {
    console.error(String(redact(error.message)));
    await shutdown().catch(() => {});
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await run();
}