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
// .env wins over variables already set in the shell, so editing .env and restarting always works.
// Handles Notepad quirks: a BOM at the start, trailing spaces, and quotes around values.
export const ENV_FILE = path.join(ROOT, '.env');
if (fs.existsSync(ENV_FILE)) {
  const text = fs.readFileSync(ENV_FILE, 'utf8').replace(/^﻿/, '');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function deepMerge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) out[k] = isObj(v) && isObj(base[k]) ? deepMerge(base[k], v) : v;
  return out;
}

// Reads config/<name>, then merges config/<name minus .yaml>.local.yaml on top if it exists.
// The .local.yaml files are gitignored: personal details (your city, name, email
// addresses) go there, so the public repo only holds generic defaults.
export function readYaml(name) {
  const base = YAML.parse(fs.readFileSync(path.join(CONFIG_DIR, name), 'utf8')) ?? {};
  const localFile = path.join(CONFIG_DIR, name.replace(/\.yaml$/, '.local.yaml'));
  if (!fs.existsSync(localFile)) return base;
  return deepMerge(base, YAML.parse(fs.readFileSync(localFile, 'utf8')) ?? {});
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
  for (const file of [name, name.replace(/\.yaml$/, '.local.yaml')]) {
    fs.watchFile(path.join(CONFIG_DIR, file), { interval: 2000 }, (cur, prev) => {
      if (cur.mtimeMs !== prev.mtimeMs) {
        try { onChange(); } catch (e) { console.error(`[config] reload of ${file} failed:`, e.message); }
      }
    });
  }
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
