// The brain: quick local intents (time, model switching) and everything else via the model router.
import { readPersona } from './config.js';

const MAX_TURNS = 10; // remembered exchanges per owner (short-term only in Phase 1)

const MODEL_ALIASES = {
  opus: 'claude-opus', sonnet: 'claude-sonnet', haiku: 'claude-haiku', claude: 'claude-sonnet',
  gemini: 'gemini-flash', groq: 'groq-llama', llama: 'groq-llama', openrouter: 'openrouter-free',
  local: 'ollama-local', ollama: 'ollama-local', laptop: 'ollama-local', test: 'mock', mock: 'mock',
};

export function detectLang(text) {
  return /[ऀ-ॿ]/.test(text) ? 'hi-IN' : 'en-IN';
}

export class Brain {
  constructor({ router, getConfig }) {
    this.router = router;
    this.getConfig = getConfig;
    this.history = new Map(); // owner -> [{role, content}]
  }

  async handle({ text, owner = 'me' }) {
    const cfg = this.getConfig();
    const clean = text.trim();
    const lang = detectLang(clean);

    // "Jarvis, use haiku" / "switch to gemini"
    const sw = clean.toLowerCase().match(/\b(?:use|switch to|change to)\s+(?:the\s+)?([a-z]+)(?:\s+model)?\b/);
    if (sw && MODEL_ALIASES[sw[1]]) {
      const id = MODEL_ALIASES[sw[1]];
      this.router.select(id);
      const label = cfg.models.catalog[id]?.label ?? id;
      const ok = this.router.isAvailable(id);
      return { text: ok ? `Switched to ${label}.` : `Switched to ${label}, but it isn't set up yet, so I'll use the fallback models.`, lang, model: 'local', modelChanged: id };
    }

    // Time and date answered locally: instant, and works with no model at all.
    if (/^(?:(?:jarvis,?\s*)?(?:what(?:'s| is)?\s+(?:the\s+)?time(?:\s+is\s+it)?(?:\s+now)?|time))\s*\??$|\btime kya\b|kitne baje|कितने बजे|टाइम क्या/i.test(clean)) {
      const t = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: cfg.owner.timezone });
      return { text: lang === 'hi-IN' ? `अभी ${t} बजे हैं।` : `It's ${t}.`, lang, model: 'local' };
    }

    const hist = this.history.get(owner) ?? [];
    const now = new Date().toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: cfg.owner.timezone });
    const system = `${readPersona(cfg.owner.name)}\n\nCurrent date and time: ${now}. Location: ${cfg.location.city}.`;
    const messages = [...hist, { role: 'user', content: clean }];

    try {
      const { text: reply, model } = await this.router.complete({ system, messages });
      hist.push({ role: 'user', content: clean }, { role: 'assistant', content: reply });
      this.history.set(owner, hist.slice(-MAX_TURNS * 2));
      return { text: reply, lang: detectLang(reply), model };
    } catch (e) {
      console.warn('[brain] all models failed:', e.errors ?? e.message);
      return { text: "I can't reach any of my models right now. Check the admin panel's model status.", lang: 'en-IN', model: 'none', error: true };
    }
  }

  forget(owner = 'me') { this.history.delete(owner); }
}
