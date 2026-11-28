// Loads .env, config/*.yaml and data/state.json, and reloads YAML when it changes
// (on disk, from the admin panel, or from a git pull of edits made on GitHub).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const CONFIG_DIR = path.join(ROOT, 'config');
export const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// --- .env (tiny parser, no dependency) ---
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

export function readYaml(name) {
  return YAML.parse(fs.readFileSync(path.join(CONFIG_DIR, name), 'utf8')) ?? {};
}

export function writeYaml(name, value, header = '') {
  const file = path.join(CONFIG_DIR, name);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, header + YAML.stringify(value));
  fs.renameSync(tmp, file);
}

export function readPersona(ownerName) {
  return fs.readFileSync(path.join(CONFIG_DIR, 'persona.md'), 'utf8').replaceAll('{{owner}}', ownerName);
}

// Poll-based watcher: reliable on Android/Termux where inotify can be flaky.
export function watchConfig(name, onChange) {
  fs.watchFile(path.join(CONFIG_DIR, name), { interval: 2000 }, (cur, prev) => {
    if (cur.mtimeMs !== prev.mtimeMs) {
      try { onChange(); } catch (e) { console.error(`[config] reload of ${name} failed:`, e.message); }
    }
  });
}

// --- small JSON state store in data/ (never committed) ---
export function readJson(name, fallback) {
  const file = path.join(DATA_DIR, name);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function writeJson(name, value) {
  const file = path.join(DATA_DIR, name);
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2));
  fs.renameSync(file + '.tmp', file);
}
