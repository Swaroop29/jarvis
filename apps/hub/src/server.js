// Jarvis hub: HTTP (face + admin pages, admin API) and the WebSocket gateway every device connects to.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { ROOT, ENV_FILE, readYaml, watchConfig } from './config.js';
import { DeviceRegistry } from './devices.js';
import { ModelRouter } from './router.js';
import { Brain } from './brain.js';

const PORT = Number(process.env.PORT || 8787);
const PUBLIC = path.join(ROOT, 'apps/hub/public');

let config = readYaml('jarvis.yaml');
watchConfig('jarvis.yaml', () => { config = readYaml('jarvis.yaml'); broadcast('config.update', publicConfig()); console.log('[config] jarvis.yaml reloaded'); });
const getConfig = () => config;

const devices = new DeviceRegistry();
const router = new ModelRouter(() => config.models);
const brain = new Brain({ router, getConfig });

// ---------- gateway ----------
const sockets = new Map(); // ws -> { device, connectedAt, status }
const envelope = (type, data) => JSON.stringify({ v: 1, id: crypto.randomUUID(), type, from: 'hub', ts: new Date().toISOString(), data });
function broadcast(type, data, filter = () => true) {
  for (const [ws, s] of sockets) if (filter(s) && ws.readyState === 1) ws.send(envelope(type, data));
}
const publicConfig = () => ({
  owner: config.owner?.name, location: config.location, speech: config.speech, hud: config.hud,
});
const modelsPayload = () => ({ models: router.list(), current: router.current(), speedMode: router.speedMode(), quick: config.models.quick ?? null });
const onlineDevices = () => [...sockets.values()].map((s) => ({ id: s.device.id, name: s.device.name, since: s.connectedAt, status: s.status }));

devices.onChange(() => {
  // Drop sockets of devices that were removed or disabled (from admin, a file edit or GitHub).
  for (const [ws, s] of sockets) {
    const d = devices.get(s.device.id);
    if (!d || !d.enabled) { ws.send(envelope('device.revoked', {})); ws.close(4003, 'revoked'); }
  }
  broadcast('devices.update', onlineDevices());
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
wss.on('connection', (ws, device) => {
  const session = { device, connectedAt: new Date().toISOString(), status: {} };
  sockets.set(ws, session);
  console.log(`[gateway] ${device.id} connected`);
  ws.send(envelope('hello.ok', { device, config: publicConfig(), ...modelsPayload() }));
  broadcast('devices.update', onlineDevices());

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const data = msg.data ?? {};
    switch (msg.type) {
      case 'voice.transcript':
      case 'chat.message': {
        const text = String(data.text ?? '').slice(0, 2000).trim();
        if (!text || !device.roles.some((r) => r === 'window' || r === 'face')) return;
        ws.send(envelope('hud.state', { state: 'thinking' }));
        const t0 = Date.now();
        let firstAt = 0, i = 0;
        const reply = await brain.handle({
          text, owner: device.owner,
          // Each finished sentence goes out right away so the face can start speaking early.
          onSentence: (s) => { if (!firstAt) firstAt = Date.now(); ws.send(envelope('assistant.chunk', { i: i++, text: s, inReplyTo: msg.id })); },
          onReset: () => { i = 0; ws.send(envelope('assistant.reset', { inReplyTo: msg.id })); },
        });
        const ms = Date.now() - t0;
        ws.send(envelope('assistant.say', { ...reply, ms, firstMs: firstAt ? firstAt - t0 : ms, inReplyTo: msg.id }));
        console.log(`[brain] ${reply.model} answered in ${ms} ms${firstAt ? ` (first sentence ${firstAt - t0} ms)` : ''}`);
        if (reply.modelChanged) broadcast('models.update', modelsPayload());
        break;
      }
      case 'model.select':
        try { router.select(String(data.model)); broadcast('models.update', modelsPayload()); }
        catch (e) { ws.send(envelope('error', { message: e.message })); }
        break;
      case 'settings.set':
        if ('speedMode' in data) { router.setSpeedMode(data.speedMode); broadcast('models.update', modelsPayload()); }
        break;
      case 'device.status':
        session.status = { battery: data.battery, charging: data.charging, at: new Date().toISOString() };
        broadcast('devices.update', onlineDevices());
        break;
      case 'ping':
        ws.send(envelope('pong', {}));
        break;
    }
  });

  ws.on('close', () => {
    sockets.delete(ws);
    console.log(`[gateway] ${device.id} disconnected`);
    broadcast('devices.update', onlineDevices());
  });
});

// ---------- admin auth ----------
const adminSessions = new Map(); // token -> expiry
const ADMIN_TTL = 12 * 3600 * 1000;
function isAdmin(req) {
  const m = (req.headers.cookie ?? '').match(/(?:^|;\s*)jarvis_admin=([A-Za-z0-9_-]+)/);
  const exp = m && adminSessions.get(m[1]);
  return Boolean(exp && exp > Date.now());
}
function checkPassword(given) {
  const real = process.env.ADMIN_PASSWORD;
  if (!real || real === 'change-me') return false;
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

// ---------- optional: pull config edits made on GitHub ----------
function gitPull() {
  execFile('git', ['pull', '--ff-only', '--quiet'], { cwd: ROOT }, (err, _o, stderr) => {
    if (err) console.warn('[sync] git pull failed:', stderr || err.message);
  });
}
let syncTimer;
function scheduleSync() {
  clearInterval(syncTimer);
  const mins = Number(config.sync?.gitPullMinutes || 0);
  if (mins > 0) syncTimer = setInterval(gitPull, mins * 60_000);
}
scheduleSync();
watchConfig('jarvis.yaml', scheduleSync);

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' };
// Big, versioned files (wake models, ONNX runtime) can be cached; app files are revalidated.
const cacheFor = (file) => (/[\\/](vendor|wake)[\\/]/.test(file) ? 'public, max-age=604800' : 'no-cache');

function sendJson(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 64 * 1024) throw new Error('body too large'); }
  return s ? JSON.parse(s) : {};
}
function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end('Not found');
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': cacheFor(file) });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/') { res.writeHead(302, { location: '/face/' }); return res.end(); }
    if (p === '/admin') { res.writeHead(302, { location: '/admin/' }); return res.end(); }
    if (p === '/face') { res.writeHead(302, { location: '/face/' }); return res.end(); }
    if (p === '/api/health') return sendJson(res, 200, { ok: true, uptime: process.uptime() });

    if (p === '/api/admin/login' && req.method === 'POST') {
      const { password } = await readBody(req);
      if (!checkPassword(password)) {
        await new Promise((r) => setTimeout(r, 800)); // slow down guessing
        return sendJson(res, 401, { error: process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD !== 'change-me' ? 'Wrong password' : 'Set ADMIN_PASSWORD in .env first' });
      }
      const token = crypto.randomBytes(24).toString('base64url');
      adminSessions.set(token, Date.now() + ADMIN_TTL);
      res.setHeader('set-cookie', `jarvis_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ADMIN_TTL / 1000}`);
      return sendJson(res, 200, { ok: true });
    }
    if (p.startsWith('/api/admin/')) {
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'login required' });
      return await adminApi(req, res, p.slice('/api/admin/'.length));
    }
    return serveStatic(req, res, p);
  } catch (e) {
    return sendJson(res, 400, { error: e.message });
  }
});

async function adminApi(req, res, route) {
  const parts = route.split('/'); // e.g. devices / devices/:id / devices/:id/token
  const m = req.method;
  if (route === 'logout' && m === 'POST') { res.setHeader('set-cookie', 'jarvis_admin=; Path=/; Max-Age=0'); return sendJson(res, 200, { ok: true }); }
  if (route === 'status' && m === 'GET') {
    return sendJson(res, 200, { devices: devices.list(), online: onlineDevices(), ...modelsPayload(), defaultModel: config.models.default });
  }
  if (route === 'model' && m === 'POST') {
    const { model } = await readBody(req);
    router.select(model); broadcast('models.update', modelsPayload());
    return sendJson(res, 200, modelsPayload());
  }
  if (parts[0] === 'devices') {
    if (parts.length === 1 && m === 'POST') return sendJson(res, 201, devices.add(await readBody(req)));
    const id = parts[1];
    if (parts.length === 2 && m === 'PATCH') return sendJson(res, 200, devices.update(id, await readBody(req)));
    if (parts.length === 2 && m === 'DELETE') { devices.remove(id); return sendJson(res, 200, { ok: true }); }
    if (parts[2] === 'token' && m === 'POST') return sendJson(res, 200, { token: devices.issueToken(id) });
    if (parts[2] === 'token' && m === 'DELETE') { devices.revokeToken(id); return sendJson(res, 200, { ok: true }); }
  }
  return sendJson(res, 404, { error: 'unknown admin route' });
}

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws') return socket.destroy();
  const device = devices.authenticate(url.searchParams.get('device'), url.searchParams.get('token'));
  if (!device) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, device));
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n! Port ${PORT} is busy: Jarvis is probably already running in another window.`);
    console.error('  Close that window (or press Ctrl+C in it), then start again.\n');
    process.exit(1);
  }
  throw e;
});
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Jarvis hub on http://localhost:${PORT}  ·  face: /face/  ·  admin: /admin/`);
  console.log(`Models: ${router.list().map((x) => `${x.id}${x.available ? '' : ' (not set up)'}`).join(', ')}`);
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === 'change-me') console.warn(`! Set ADMIN_PASSWORD in ${ENV_FILE} to use the admin panel.`);
  else if (fs.existsSync(ENV_FILE)) console.log(`Admin password: read from ${ENV_FILE} (saved ${fs.statSync(ENV_FILE).mtime.toLocaleString('en-IN')})`);
});
