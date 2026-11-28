// End-to-end smoke test: starts the hub on a spare port with a temp copy of config,
// signs in as admin, adds and pairs a device, talks to Jarvis over the gateway,
// switches models, then disables and removes the device.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-test-'));
for (const dir of ['apps', 'config', 'node_modules']) fs.cpSync(path.join(ROOT, dir), path.join(tmp, dir), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(tmp, 'package.json'));
fs.writeFileSync(path.join(tmp, 'config/jarvis.yaml'),
  fs.readFileSync(path.join(tmp, 'config/jarvis.yaml'), 'utf8').replace('default: claude-sonnet', 'default: mock').replace(/fallback: \[.*\]/, 'fallback: [mock]'));

// A fake `claude` CLI (not on Windows) to test streaming and the fallback for older CLI versions.
const fakeBin = path.join(tmp, 'bin');
const oldCliMarker = path.join(tmp, 'old-cli');
if (process.platform !== 'win32') {
  fs.mkdirSync(fakeBin);
  fs.writeFileSync(path.join(fakeBin, 'claude'), '#!/bin/sh\nexec node "$(dirname "$0")/fake-claude.cjs" "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(fakeBin, 'fake-claude.cjs'), `
const args = process.argv.slice(2), fs = require('fs');
if (args.includes('--include-partial-messages') && fs.existsSync(${JSON.stringify(oldCliMarker)})) {
  console.error("error: unknown option '--include-partial-messages'"); process.exit(1);
}
let input = ''; process.stdin.on('data', (d) => input += d).on('end', () => {
  const text = 'Streaming works fine today. Second sentence arrives next. Done!';
  if (args.includes('stream-json')) {
    for (const w of text.split(/(?<= )/)) console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: w } } }));
    console.log(JSON.stringify({ type: 'result', is_error: false, result: text }));
  } else console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Plain mode reply.' }));
});
`);
}

const PORT = 18787;
const base = `http://127.0.0.1:${PORT}`;
const hub = spawn('node', ['apps/hub/src/server.js'], { cwd: tmp, env: { ...process.env, PORT: String(PORT), ADMIN_PASSWORD: 'test-pass',
  PATH: process.platform === 'win32' ? process.env.PATH : `${fakeBin}${path.delimiter}${process.env.PATH}` } });
hub.stdout.on('data', (d) => process.stdout.write(`  hub | ${d}`));
hub.stderr.on('data', (d) => process.stdout.write(`  hub | ${d}`));

let failures = 0;
const check = (ok, name) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let cookie = '';
async function api(p, method = 'GET', body) {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
function openWs(device, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?device=${device}&token=${token}`);
    const inbox = [];
    ws.on('message', (m) => inbox.push(JSON.parse(m)));
    ws.on('open', () => resolve({ ws, inbox }));
    ws.on('error', reject);
  });
}
async function waitFor(inbox, type, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const i = inbox.findIndex((m) => m.type === type); if (i >= 0) return inbox.splice(i, 1)[0]; await sleep(50); }
  return null;
}

try {
  for (let i = 0; i < 50; i++) { try { await fetch(`${base}/api/health`); break; } catch { await sleep(100); } }
  check((await api('/api/admin/status')).status === 401, 'admin API refuses without login');
  check((await api('/api/admin/login', 'POST', { password: 'nope' })).status === 401, 'wrong password rejected');
  check((await api('/api/admin/login', 'POST', { password: 'test-pass' })).status === 200, 'admin login works');

  const add = await api('/api/admin/devices', 'POST', { id: 'test-phone', name: 'Test phone', owner: 'brother', kind: 'android', roles: ['window', 'sensor'] });
  check(add.status === 201, 'add device');
  check(fs.readFileSync(path.join(tmp, 'config/devices.yaml'), 'utf8').includes('test-phone'), 'device written to devices.yaml');
  const { json: { token } } = await api('/api/admin/devices/test-phone/token', 'POST');
  check(typeof token === 'string' && token.length > 20, 'pairing token issued');
  check(!fs.readFileSync(path.join(tmp, 'config/devices.yaml'), 'utf8').includes(token), 'token not stored in devices.yaml');

  const bad = await openWs('test-phone', 'wrong-token').then(() => true, () => false);
  check(!bad, 'gateway rejects a wrong token');

  const { ws, inbox } = await openWs('test-phone', token);
  const hello = await waitFor(inbox, 'hello.ok');
  check(hello?.data?.device?.id === 'test-phone', 'gateway hello for paired device');

  ws.send(JSON.stringify({ id: 'q1', type: 'chat.message', data: { text: 'Tell me about the stars' } }));
  const say = await waitFor(inbox, 'assistant.say');
  check(say?.data?.text?.includes('Tell me about the stars') && say.data.model === 'mock', 'brain replies through the router (mock model)');
  const chunks = inbox.filter((m) => m.type === 'assistant.chunk').map((m) => m.data.text);
  inbox.splice(0, inbox.length, ...inbox.filter((m) => m.type !== 'assistant.chunk'));
  check(chunks.length >= 2 && chunks.join(' ') === say.data.text && say.data.streamed === chunks.length, 'reply streamed sentence by sentence');

  ws.send(JSON.stringify({ type: 'chat.message', data: { text: 'Hey Jarvis, what day is it?' } }));
  check(/^Today is /.test((await waitFor(inbox, 'assistant.say'))?.data?.text ?? ''), 'date answered locally');
  ws.send(JSON.stringify({ type: 'chat.message', data: { text: 'hello' } }));
  const hi = await waitFor(inbox, 'assistant.say');
  check(hi?.data?.model === 'local' && /How can I help/.test(hi.data.text), 'greeting answered instantly');
  ws.send(JSON.stringify({ type: 'settings.set', data: { speedMode: true } }));
  check((await waitFor(inbox, 'models.update'))?.data?.speedMode === true, 'speed mode setting saved');

  ws.send(JSON.stringify({ type: 'chat.message', data: { text: 'what time is it' } }));
  const time = await waitFor(inbox, 'assistant.say');
  check(/^It's /.test(time?.data?.text ?? ''), 'time answered locally');

  ws.send(JSON.stringify({ type: 'chat.message', data: { text: 'Jarvis, use haiku' } }));
  const sw = await waitFor(inbox, 'assistant.say');
  const mu = await waitFor(inbox, 'models.update');
  check(/Switched to Claude Haiku/.test(sw?.data?.text ?? '') && mu?.data?.current === 'claude-haiku', 'voice model switch');
  if (process.platform !== 'win32') {
    ws.send(JSON.stringify({ type: 'chat.message', data: { text: 'How is the streaming?' } }));
    const st1 = await waitFor(inbox, 'assistant.say', 8000);
    const c1 = inbox.filter((m) => m.type === 'assistant.chunk').length;
    inbox.splice(0, inbox.length, ...inbox.filter((m) => m.type !== 'assistant.chunk'));
    check(st1?.data?.model === 'claude-haiku' && c1 === 3 && st1.data.streamed === 3, 'Claude CLI reply streamed (fake CLI)');
    fs.writeFileSync(oldCliMarker, '');
    ws.send(JSON.stringify({ type: 'chat.message', data: { text: 'And with an older CLI?' } }));
    const st2 = await waitFor(inbox, 'assistant.say', 8000);
    check(st2?.data?.text === 'Plain mode reply.' && st2.data.model === 'claude-haiku', 'older Claude CLI falls back to plain mode');
    inbox.splice(0, inbox.length, ...inbox.filter((m) => m.type !== 'assistant.chunk'));
  }
  ws.send(JSON.stringify({ type: 'model.select', data: { model: 'mock' } }));
  check((await waitFor(inbox, 'models.update'))?.data?.current === 'mock', 'one-tap model select');

  const closed = new Promise((r) => ws.on('close', (code) => r(code)));
  await api('/api/admin/devices/test-phone', 'PATCH', { enabled: false });
  check(await Promise.race([closed, sleep(4000).then(() => null)]) === 4003, 'disabling a device disconnects it');

  // Simulate an edit made on GitHub: change devices.yaml on disk directly.
  const f = path.join(tmp, 'config/devices.yaml');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/id: my-iphone[\s\S]*?enabled: true/, (m) => m.replace('enabled: true', 'enabled: false')));
  await sleep(3500);
  const st = await api('/api/admin/status');
  check(st.json.devices.find((d) => d.id === 'my-iphone')?.enabled === false, 'file edit (GitHub-style) picked up live');

  check((await api('/api/admin/devices/test-phone', 'DELETE')).status === 200, 'remove device');
  check(!(await api('/api/admin/status')).json.devices.some((d) => d.id === 'test-phone'), 'device gone after removal');

  const face = await fetch(`${base}/face/`);
  check(face.status === 200 && (await face.text()).includes('id="core"'), 'face page served');
  for (const f of ['face.js', 'wake-worker.js', 'mic-worklet.js', 'oww-core.js']) check((await fetch(`${base}/face/${f}`)).status === 200, `face/${f} served`);
  check((await fetch(`${base}/face/../../src/server.js`)).status === 404, 'no path traversal');
} catch (e) {
  console.error(e); failures++;
} finally {
  // Windows keeps the temp folder locked until the hub process has really exited.
  if (hub.exitCode === null && hub.signalCode === null) {
    const exited = new Promise((r) => hub.once('exit', r));
    hub.kill();
    await Promise.race([exited, sleep(5000)]);
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
}
