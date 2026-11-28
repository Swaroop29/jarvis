# Notes for Claude working in this repo

Jarvis is a personal assistant. An old Android phone (Vivo 1726, Android 8.1, 4 GB RAM, Helio P22)
is the always-on hub and display, running the Node hub in Termux. Every other device is a spoke:
the owner's Windows laptop, their iPhone (not always on), and their brother's Android phones
(connected with his consent). Read README.md for setup and the file map.

## Rules

- **This repo is public.** Never commit secrets or personal data: passwords and API keys go in
  `.env`; name, city and email addresses go in `config/*.local.yaml`; runtime state goes in `data/`.
  All three are gitignored. Run `node scripts/check-secrets.js` before every commit.
- Commits are authored by the owner. Do not add Co-Authored-By or other Claude attribution lines.
- No paid APIs. The brain uses the owner's Claude Pro plan through the Claude Code CLI
  (`claude -p`), with free fallbacks (Gemini free tier, Groq, OpenRouter free, local Ollama).
  Voice is free: the browser's built-in speech recognition and text-to-speech.
- Plain Node.js ES modules, no build step (it must run in Termux on Android 8.1). Keep dependencies minimal.
- Never add features that handle payments, banking, UPI, passwords or OTPs.
- Run `npm test` (secret scan plus end-to-end smoke test) before committing.

## Status

- Phase 1 done: hub, WebSocket gateway, device registry and admin panel, model router,
  Jarvis face with wake word, English/Hindi/Hinglish.
- Done: on-device "Hey Jarvis" wake word (apps/hub/public/face/oww-core.js, wake-worker.js, mic-worklet.js;
  files fetched by scripts/get-wake-files.js), streamed Claude replies, instant local answers, new face UI.
- Next: test on the Windows laptop, then set up the Vivo (`scripts/setup-termux.sh`).
- Phase 2: Gmail and Google Calendar (owner will provide the accounts), WhatsApp, Marathi and Kannada.
