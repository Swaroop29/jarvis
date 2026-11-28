// The brain: instant local answers (time, date, weather, greetings, model switching)
// and everything else via the model router, streamed back sentence by sentence.
import { readPersona } from './config.js';
import { getWeather, describeWeather } from './weather.js';

const MAX_TURNS = 10; // remembered exchanges per owner (short-term only for now)

const MODEL_ALIASES = {
  opus: 'claude-opus', sonnet: 'claude-sonnet', haiku: 'claude-haiku', claude: 'claude-sonnet',
  gemini: 'gemini-flash', groq: 'groq-llama', llama: 'groq-llama', openrouter: 'openrouter-free',
  local: 'ollama-local', ollama: 'ollama-local', laptop: 'ollama-local', test: 'mock', mock: 'mock',
};

export function detectLang(text) {
  return /[ऀ-ॿ]/.test(text) ? 'hi-IN' : 'en-IN';
}

const strip = (s) => s.toLowerCase().replace(/^(?:hey\s+|ok\s+)?jarvis[\s,.!?]*/, '').replace(/[?.!]+$/, '').trim();
const RE = {
  time: /^(?:what(?:'s| is)?\s+(?:the\s+)?time(?:\s+is\s+it)?(?:\s+now)?|time|time kya hai|kitne baje(?:\s+hain)?|कितने बजे(?:\s+हैं)?|टाइम क्या है)$/i,
  date: /^(?:what(?:'s| is)?\s+(?:the\s+)?(?:date|day)(?:\s+today)?|what day is it(?:\s+today)?|today'?s date|aaj kya date hai|aaj kaun sa din hai|आज कौन सा दिन है|आज क्या तारीख है)$/i,
  weather: /^(?:(?:what(?:'s| is)?|how(?:'s| is)?)\s+(?:the\s+)?weather(?:\s+(?:like\s+)?(?:today|now|outside))?(?:\s+like)?|weather|mausam kaisa hai|aaj ka mausam(?:\s+kaisa hai)?|मौसम कैसा है|आज का मौसम कैसा है)$/i,
  hello: /^(?:hi|hello|hey|namaste|नमस्ते|good (?:morning|afternoon|evening))$/i,
};

// Splits streamed text into speakable sentences (Hindi danda included).
export function sentenceSplitter(onSentence) {
  let buf = '';
  return {
    push(t) {
      buf += t;
      let m;
      // A sentence ends at . ! ? or । followed by a space; very short ones ("Okay.") join the next.
      while ((m = buf.match(/^([\s\S]{11,}?[.!?।]+["')\]]?)\s+/))) {
        onSentence(m[1].trim()); buf = buf.slice(m[0].length);
      }
    },
    flush() { if (buf.trim()) onSentence(buf.trim()); buf = ''; },
    reset() { buf = ''; },
  };
}

export class Brain {
  constructor({ router, getConfig }) {
    this.router = router;
    this.getConfig = getConfig;
    this.history = new Map(); // owner -> [{role, content}]
  }

  async local(clean, lang) {
    const cfg = this.getConfig();
    const tz = cfg.owner?.timezone;
    const q = strip(clean);

    // "Jarvis, use haiku" / "switch to gemini"
    const sw = q.match(/\b(?:use|switch to|change to)\s+(?:the\s+)?([a-z]+)(?:\s+model)?\b/);
    if (sw && MODEL_ALIASES[sw[1]]) {
      const id = MODEL_ALIASES[sw[1]];
      this.router.select(id);
      const label = cfg.models.catalog[id]?.label ?? id;
      const ok = this.router.isAvailable(id);
      return { text: ok ? `Switched to ${label}.` : `Switched to ${label}, but it isn't set up yet, so I'll use the fallback models.`, modelChanged: id };
    }
    if (RE.time.test(q)) {
      const t = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: tz });
      return { text: lang === 'hi-IN' ? `अभी ${t} बजे हैं।` : `It's ${t}.` };
    }
    if (RE.date.test(q)) {
      const d = new Date().toLocaleDateString(lang === 'hi-IN' ? 'hi-IN' : 'en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz });
      return { text: lang === 'hi-IN' ? `आज ${d} है।` : `Today is ${d}.` };
    }
    if (RE.weather.test(q)) {
      const w = await getWeather(cfg.location);
      if (w) return { text: describeWeather(w, cfg.location?.city, lang) };
    }
    if (RE.hello.test(q)) {
      const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: tz }));
      const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
      return { text: lang === 'hi-IN' ? `नमस्ते ${cfg.owner?.name ?? ''}, बताइए क्या करूँ?` : `${part}, ${cfg.owner?.name ?? 'Boss'}. How can I help?` };
    }
    return null;
  }

  // onSentence(text) is called as each sentence of a model reply is ready; onReset() if a
  // model failed mid-stream and the fallback starts over.
  async handle({ text, owner = 'me', onSentence, onReset }) {
    const cfg = this.getConfig();
    const clean = text.trim();
    const lang = detectLang(clean);

    const quick = await this.local(clean, lang);
    if (quick) return { ...quick, lang: detectLang(quick.text), model: 'local' };

    const hist = this.history.get(owner) ?? [];
    const now = new Date().toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: cfg.owner.timezone });
    const system = `${readPersona(cfg.owner.name)}\n\nCurrent date and time: ${now}. Location: ${cfg.location.city}.`;
    const messages = [...hist, { role: 'user', content: clean }];

    let sent = 0;
    const splitter = sentenceSplitter((s) => { sent++; onSentence?.(s); });
    try {
      const { text: reply, model } = await this.router.complete({
        system, messages,
        onDelta: onSentence ? (t) => splitter.push(t) : undefined,
        onReset: () => { splitter.reset(); sent = 0; onReset?.(); },
      });
      if (onSentence) {
        if (sent === 0) { splitter.reset(); } else splitter.flush(); // non-streaming models: face speaks the whole reply
      }
      hist.push({ role: 'user', content: clean }, { role: 'assistant', content: reply });
      this.history.set(owner, hist.slice(-MAX_TURNS * 2));
      return { text: reply, lang: detectLang(reply), model, streamed: sent };
    } catch (e) {
      console.warn('[brain] all models failed:', e.errors ?? e.message);
      if (sent) onReset?.();
      return { text: "I can't reach any of my models right now. Check the admin panel's model status.", lang: 'en-IN', model: 'none', error: true };
    }
  }

  forget(owner = 'me') { this.history.delete(owner); }
}
