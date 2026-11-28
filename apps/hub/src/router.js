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

  // Speed mode: short questions go to the quick model (e.g. Haiku) when it is available.
  speedMode() { return Boolean(this.state.speedMode); }
  setSpeedMode(on) { this.state.speedMode = Boolean(on); writeJson('state.json', this.state); }

  pickOrder(messages) {
    const cfg = this.getConfig();
    const first = [this.current()];
    const words = String(messages.at(-1)?.content ?? '').split(/\s+/).filter(Boolean).length;
    if (this.speedMode() && cfg.quick && words <= 12 && this.isAvailable(cfg.quick)) first.unshift(cfg.quick);
    return [...first, ...(cfg.fallback ?? [])].filter((id, i, a) => a.indexOf(id) === i);
  }

  // Try the current model, then the fallback chain. Returns { text, model, errors }.
  // onDelta streams text as it arrives; onReset is called if a model failed after streaming some text.
  async complete({ system, messages, onDelta, onReset }) {
    const errors = [];
    for (const id of this.pickOrder(messages)) {
      if (!this.isAvailable(id)) { errors.push(`${id}: not set up`); continue; }
      let streamed = false;
      try {
        const text = await this.call(id, { system, messages, onDelta: onDelta && ((t) => { streamed = true; onDelta(t); }) });
        return { text, model: id, errors };
      } catch (e) {
        errors.push(`${id}: ${e.message}`);
        console.warn(`[router] ${id} failed: ${e.message}`);
        if (streamed) onReset?.();
      }
    }
    throw Object.assign(new Error('No model could answer'), { errors });
  }

  call(id, { system, messages, onDelta }) {
    const m = this.catalog()[id];
    switch (m.provider) {
      case 'claude-cli':
        return claudeCli.complete({ model: m.model, system, messages, onDelta });
      case 'gemini':
        return gemini.complete({ apiKey: process.env[m.keyEnv], model: m.model, system, messages });
      case 'openai': {
        const base = m.baseUrl ?? `${process.env[m.baseUrlEnv]}${m.baseUrlSuffix ?? ''}`;
        return openai.complete({ baseUrl: base, apiKey: m.keyEnv ? process.env[m.keyEnv] : undefined, model: m.model, system, messages });
      }
      case 'mock':
        return mock.complete({ messages, onDelta });
      default:
        throw new Error(`unknown provider ${m.provider}`);
    }
  }
}
