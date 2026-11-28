// Claude through your Pro/Max login, via the Claude Code CLI in print mode.
// No API key: run `claude` once on the hub and log in. Tools are blocked; the brain only talks.
//
// Speed: the reply is streamed (stream-json), so Jarvis can start speaking at the first sentence,
// and the CLI is started without MCP servers, auto-update checks or other background traffic.
// If an older CLI rejects the newer flags, it falls back to the plain JSON mode automatically.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config.js';

const SANDBOX = path.join(DATA_DIR, 'brain-sandbox'); // empty working dir for the CLI
fs.mkdirSync(SANDBOX, { recursive: true });
const BLOCKED_TOOLS = ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Read', 'Glob', 'Grep',
  'WebFetch', 'WebSearch', 'Task', 'TodoWrite'].join(',');
const ENV = {
  ...process.env,
  DISABLE_AUTOUPDATER: '1',
  DISABLE_TELEMETRY: '1',
  DISABLE_ERROR_REPORTING: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
};

let available;
let streamingWorks = true; // set to false once if this CLI version rejects the streaming flags

export function isAvailable() {
  if (available === undefined) {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' });
    available = r.status === 0;
  }
  return available;
}

function buildPrompt(system, messages) {
  // The CLI call is stateless, so recent turns are passed in the prompt.
  const history = messages.slice(0, -1)
    .map((m) => `${m.role === 'user' ? 'Owner' : 'Jarvis'}: ${m.content}`).join('\n');
  const last = messages.at(-1).content;
  const convo = history ? `Conversation so far:\n${history}\n\nOwner: ${last}` : `Owner: ${last}`;
  return `<jarvis_instructions>\n${system}\n</jarvis_instructions>\n\n${convo}\n\nReply as Jarvis with the spoken reply only.`;
}

function run(args, prompt, timeoutMs, onLine) {
  return new Promise((resolve, reject) => {
    // Everything goes through stdin, so quotes and newlines are safe on Windows too.
    const child = spawn('claude', args, { cwd: SANDBOX, env: ENV, shell: process.platform === 'win32' });
    child.stdin.end(prompt);
    let out = '', err = '', buf = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Claude CLI timed out')); }, timeoutMs);
    child.stdout.on('data', (d) => {
      out += d;
      if (!onLine) return;
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) onLine(line); }
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (onLine && buf.trim()) onLine(buf.trim());
      resolve({ code, out, err });
    });
  });
}

const looksLikeFlagError = (s) => /unknown option|unrecognized|invalid (option|value)|requires --verbose|error: option/i.test(s);

async function completeStreaming({ model, prompt, timeoutMs, onDelta }) {
  const args = ['-p', '--model', model, '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--strict-mcp-config', '--disallowedTools', BLOCKED_TOOLS, '--max-turns', '1'];
  let result = null, streamed = '';
  const { code, out, err } = await run(args, prompt, timeoutMs, (line) => {
    let ev; try { ev = JSON.parse(line); } catch { return; }
    if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') {
      streamed += ev.event.delta.text; onDelta?.(ev.event.delta.text);
    } else if (ev.type === 'result') {
      result = ev;
    }
  });
  if (!result) {
    const msg = (err || out).slice(0, 300);
    if (code !== 0 && looksLikeFlagError(msg)) throw Object.assign(new Error(msg), { flagError: true });
    throw new Error(`Claude CLI exited ${code}: ${msg}`);
  }
  if (result.is_error) throw new Error(result.result || 'Claude CLI error (limit reached or not logged in?)');
  return String(result.result ?? streamed).trim();
}

async function completeJson({ model, prompt, timeoutMs }) {
  const args = ['-p', '--model', model, '--output-format', 'json', '--disallowedTools', BLOCKED_TOOLS, '--max-turns', '1'];
  const { code, out, err } = await run(args, prompt, timeoutMs);
  let json;
  try { json = JSON.parse(out); } catch { throw new Error(`Claude CLI exited ${code}: ${(err || out).slice(0, 300)}`); }
  if (json.is_error) throw new Error(json.result || 'Claude CLI error (limit reached or not logged in?)');
  return String(json.result ?? '').trim();
}

export async function complete({ model, system, messages, onDelta, timeoutMs = 90_000 }) {
  if (!isAvailable()) throw new Error('Claude Code CLI not installed on the hub');
  const prompt = buildPrompt(system, messages);
  if (streamingWorks) {
    try {
      return await completeStreaming({ model, prompt, timeoutMs, onDelta });
    } catch (e) {
      if (!e.flagError) throw e;
      streamingWorks = false; // older CLI: use plain JSON from now on
      console.warn('[claude-cli] streaming flags not supported by this CLI version; using plain mode');
    }
  }
  return completeJson({ model, prompt, timeoutMs });
}
