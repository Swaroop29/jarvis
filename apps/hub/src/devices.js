// Device registry: who may connect. Public info lives in config/devices.yaml
// (editable on GitHub); secret tokens live in data/device-secrets.json (never committed).
import crypto from 'node:crypto';
import { readYaml, writeYaml, readJson, writeJson, watchConfig } from './config.js';

const FILE = 'devices.yaml';
const SECRETS = 'device-secrets.json';
const HEADER = `# Devices allowed to connect to Jarvis.
# Edit here (or on GitHub, or in the admin panel). Removing a device or setting
# enabled: false disconnects it within seconds. Tokens are NOT stored here.
# roles: face, window, sensor, actuator · owner: whose feed (me / brother)

`;
const ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
const ROLES = ['face', 'window', 'sensor', 'actuator'];
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');

export class DeviceRegistry {
  constructor() {
    this.listeners = new Set();
    this.load();
    watchConfig(FILE, () => { this.load(); this.emit(); });
  }

  load() {
    const doc = readYaml(FILE);
    const list = Array.isArray(doc.devices) ? doc.devices : [];
    this.devices = list.filter((d) => d && ID_RE.test(String(d.id))).map((d) => ({
      id: String(d.id),
      name: String(d.name ?? d.id),
      owner: String(d.owner ?? 'me'),
      kind: String(d.kind ?? 'other'),
      roles: (Array.isArray(d.roles) ? d.roles : []).filter((r) => ROLES.includes(r)),
      enabled: d.enabled !== false,
    }));
    this.secrets = readJson(SECRETS, {});
  }

  onChange(fn) { this.listeners.add(fn); }
  emit() { for (const fn of this.listeners) fn(this.devices); }

  list() {
    return this.devices.map((d) => ({ ...d, paired: Boolean(this.secrets[d.id]) }));
  }

  get(id) { return this.devices.find((d) => d.id === id); }

  // Returns the device if id+token are valid and the device is enabled.
  authenticate(id, token) {
    const d = this.get(id);
    if (!d || !d.enabled || !token) return null;
    const expected = this.secrets[id];
    if (!expected) return null;
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(hash(token), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? d : null;
  }

  save() {
    writeYaml(FILE, { devices: this.devices }, HEADER);
    writeJson(SECRETS, this.secrets);
    this.emit();
  }

  add({ id, name, owner = 'me', kind = 'other', roles = ['window'] }) {
    id = String(id ?? '').trim().toLowerCase();
    if (!ID_RE.test(id)) throw new Error('id must be 2-40 chars: lowercase letters, digits, dashes');
    if (this.get(id)) throw new Error(`device "${id}" already exists`);
    this.devices.push({
      id, name: String(name || id), owner: String(owner), kind: String(kind),
      roles: roles.filter((r) => ROLES.includes(r)), enabled: true,
    });
    this.save();
    return this.get(id);
  }

  update(id, patch) {
    const d = this.get(id);
    if (!d) throw new Error('no such device');
    if (patch.name !== undefined) d.name = String(patch.name);
    if (patch.owner !== undefined) d.owner = String(patch.owner);
    if (patch.enabled !== undefined) d.enabled = Boolean(patch.enabled);
    if (Array.isArray(patch.roles)) d.roles = patch.roles.filter((r) => ROLES.includes(r));
    this.save();
    return d;
  }

  remove(id) {
    if (!this.get(id)) throw new Error('no such device');
    this.devices = this.devices.filter((d) => d.id !== id);
    delete this.secrets[id];
    this.save();
  }

  // Issues a fresh token (old one stops working). Returned once; only its hash is stored.
  issueToken(id) {
    if (!this.get(id)) throw new Error('no such device');
    const token = crypto.randomBytes(24).toString('base64url');
    this.secrets[id] = hash(token);
    this.save();
    return token;
  }

  revokeToken(id) {
    delete this.secrets[id];
    this.save();
  }
}
