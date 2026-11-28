// Claude through your Pro/Max login, via the Claude Code CLI in print mode.
// No API key: run `claude` once on the hub and log in. Tools are blocked; the brain only talks.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config.js';

const SANDBOX = path.join(DATA_DIR, 'brain-sandbox'); // empty working dir for the CLI
fs.mkdirSync(SANDBOX, { recursive: true });
const BLOCKED_TOOLS = ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Read', 'Glob', 'Grep',
  'WebFetch', 'WebSearch', 'Task', 'TodoWrite'].join(',');

let available;
export function isAvailable() {
  if (available === undefined) {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' });
    available = r.status === 0;
  }
  return available;
}

export async function complete({ model, system, messages, timeoutMs = 90_000 }) {
  if (!isAvailable()) throw new Error('Claude Code CLI not installed on the hub');
  // The CLI call is stateless, so recent turns are passed in the prompt.
  const history = messages.slice(0, -1)
    .map((m) => `${m.role === 'user' ? 'Owner' : 'Jarvis'}: ${m.content}`).join('\n');
  const last = messages.at(-1).content;
  const convo = history ? `Conversation so far:\n${history}\n\nOwner: ${last}` : `Owner: ${last}`;
  // Everything goes through stdin, so quotes and newlines are safe on Windows too.
  const prompt = `<jarvis_instructions>\n${system}\n</jarvis_instructions>\n\n${convo}\n\nReply as Jarvis with the spoken reply only.`;

  const args = ['-p', '--model', model, '--output-format', 'json',
    '--disallowedTools', BLOCKED_TOOLS, '--max-turns', '1'];

  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd: SANDBOX, shell: process.platform === 'win32' });
    child.stdin.end(prompt);
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Claude CLI timed out')); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const json = JSON.parse(out);
        if (json.is_error) return reject(new Error(json.result || 'Claude CLI error (limit reached or not logged in?)'));
        resolve(String(json.result ?? '').trim());
      } catch {
        reject(new Error(`Claude CLI exited ${code}: ${(err || out).slice(0, 300)}`));
      }
    });
  });
}
