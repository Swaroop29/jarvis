// Model router: one interface over every provider, a current model you can switch
// in one tap, and an automatic fallback chain when a model fails or hits its limit.
import * as claudeCli from './providers/claude-cli.js';
import * as openai from './providers/openai-compat.js';
import * as gemini from './providers/gemini.js';
import * as mock from './providers/mock.js';
import { readJson, writeJson } from './config.js';

export class ModelRouter {
  constructor(getConfig) {
    this.getConfig = getConfig; // () => jarvis.yaml models section
    this.state = readJson('state.json', {});
  }

  catalog() { return this.getConfig().catalog ?? {}; }

  // Whether a model can be tried right now (CLI installed / key present).
  isAvailable(id) {
    const m = this.catalog()[id];
    if (!m) return false;
    if (m.provider === 'claude-cli') return claudeCli.isAvailable();
    if (m.keyEnv && !process.env[m.keyEnv]) return false;
    if (m.baseUrlEnv && !process.env[m.baseUrlEnv]) return false;
    return ['openai', 'gemini', 'mock'].includes(m.provider);
  }

  list() {
    return Object.entries(this.catalog()).map(([id, m]) => ({
      id, label: m.label ?? id, provider: m.provider, available: this.isAvailable(id),
    }));
  }

  current() {
    const cfg = this.getConfig();
    const pick = this.state.currentModel;
    return pick && this.catalog()[pick] ? pick : cfg.default;
  }

  select(id) {
    if (!this.catalog()[id]) throw new Error(`unknown model "${id}"`);
    this.state.currentModel = id;
    writeJson('state.json', this.state);
    return id;
  }

  // Try the current model, then the fallback chain. Returns { text, model, errors }.
  async complete({ system, messages }) {
    const cfg = this.getConfig();
    const order = [this.current(), ...(cfg.fallback ?? [])].filter((id, i, a) => a.indexOf(id) === i);
    const errors = [];
    for (const id of order) {
      if (!this.isAvailable(id)) { errors.push(`${id}: not set up`); continue; }
      try {
        const text = await this.call(id, { system, messages });
        return { text, model: id, errors };
      } catch (e) {
        errors.push(`${id}: ${e.message}`);
        console.warn(`[router] ${id} failed: ${e.message}`);
      }
    }
    throw Object.assign(new Error('No model could answer'), { errors });
  }

  call(id, { system, messages }) {
    const m = this.catalog()[id];
    switch (m.provider) {
      case 'claude-cli':
        return claudeCli.complete({ model: m.model, system, messages });
      case 'gemini':
        return gemini.complete({ apiKey: process.env[m.keyEnv], model: m.model, system, messages });
      case 'openai': {
        const base = m.baseUrl ?? `${process.env[m.baseUrlEnv]}${m.baseUrlSuffix ?? ''}`;
        return openai.complete({ baseUrl: base, apiKey: m.keyEnv ? process.env[m.keyEnv] : undefined, model: m.model, system, messages });
      }
      case 'mock':
        return mock.complete({ messages });
      default:
        throw new Error(`unknown provider ${m.provider}`);
    }
  }
}
