# Jarvis

A personal assistant whose brain and face live on an always-on old Android phone (a Vivo 1726),
with every other device as a spoke. Design: see the "Jarvis — HLD & LLD Design Doc".

**Phase 1 (this version):** the hub, the animated Jarvis face, an on-device "Hey Jarvis" wake word,
streamed spoken replies in English / Hindi / Hinglish, follow-up listening, a device registry with an admin panel, and a model
switcher (Claude via your Pro login by default, free models as fallback).

## What's inside

```text
apps/hub/src/server.js        HTTP + WebSocket gateway, admin API
apps/hub/src/devices.js       device registry (config/devices.yaml + secret tokens in data/)
apps/hub/src/router.js        model router with fallback chain
apps/hub/src/brain.js         persona, quick local answers, model switching by voice
apps/hub/src/providers/       claude-cli, gemini, openai-compatible (Groq/OpenRouter/Ollama), mock
apps/hub/public/face/         the Jarvis screen (open on the Vivo / any browser)
apps/hub/public/admin/        admin panel: devices, pairing links, model choice
config/jarvis.yaml            settings: name, city, languages, models, sync
config/devices.yaml           which devices may connect (edit here, on GitHub, or in admin)
config/persona.md             how Jarvis talks
scripts/setup-termux.sh       one-time setup on the Vivo
scripts/smoke-test.js         end-to-end test (npm test)
start-windows.bat             double-click to run on the laptop
```

## Try it on the Windows laptop first

1. Install **Node.js LTS** from nodejs.org.
2. Double-click `start-windows.bat`. The first run creates `.env` and opens it: set `ADMIN_PASSWORD`, save, run it again.
3. The admin panel opens at http://localhost:8787/admin/. Sign in.
4. Press **Pair** on "Windows laptop", copy the link, open it in **Chrome**, and tap the screen.
5. Say "Hey Jarvis, what's the time?" or type a question.
6. Optional: copy `config/jarvis.local.example.yaml` to `config/jarvis.local.yaml` and set your name
   and city (with latitude and longitude) for greetings and weather. It reloads without a restart.

To use Claude (your Pro plan, no API cost): install Claude Code
(`irm https://claude.ai/install.ps1 | iex` in PowerShell), run `claude` once and log in.
Until then, pick **Test echo** in the Brain menu, or add a free Gemini key to `.env`.

## Move it to the Vivo (always on)

1. Factory reset the Vivo, connect it to Wi-Fi, keep it on the charger.
2. Install **Termux** and **Termux:Boot** from F-Droid (the Play Store Termux is outdated). Open Termux:Boot once.
3. In Termux: `pkg install git`, `git clone <your repo url> jarvis`, `cd jarvis`, `bash scripts/setup-termux.sh`.
4. Install Claude Code for Termux using the guide at github.com/ferrumclaudepilgrim/claude-code-android, then run `claude` once and log in.
5. Start: `bash ~/.termux/boot/start-jarvis.sh &` (it also starts by itself after every reboot).
6. In Chrome on the Vivo, open http://localhost:8787/admin/, pair **desk-vivo**, open the link, tap the screen.
7. Vivo settings: allow Termux autostart, background activity, and no battery optimisation for Termux and Chrome.

## Talking to Jarvis

- Say **"Hey Jarvis"**, wait for the chime, then speak. Or tap the glowing core, or type.
- The wake word runs on the device itself (openWakeWord in the browser), so it listens without gaps and
  needs no internet. Only the command after it uses Chrome's speech recognition.
- **Follow-up:** after an answer Jarvis keeps listening for about 6 seconds (status "Go on…"), so you
  can carry on without the wake word. Turn it off in Settings → Wake word.
- **Interrupt:** say "Hey Jarvis" while it is talking, or tap the core or the mic. To just silence it,
  say or type "stop", or press Esc.
- **Languages:** reply language follows yours; say "switch to English" or "Hindi mein bolo" to change.
  Sentences that mix Hindi and English are spoken with the right voice for each part.
- Time, date, weather and greetings are answered instantly without calling a model.
- Claude's replies are streamed: Jarvis starts speaking at the first sentence.
- Settings (gear icon): wake sensitivity with a live meter, chime, follow-up, voice and speed,
  core look (Aurora orb, Holo sphere, HUD rings), keep screen on, lighter animation for older phones. Speed mode (Brain card) sends short questions to Haiku.

The wake-word models and the browser ONNX runtime are downloaded by `npm install` (or `npm run wake-files`)
into `apps/hub/public/wake/` and `apps/hub/public/vendor/`. They are not stored in this repo: the
openWakeWord pre-trained models are licensed CC BY-NC-SA 4.0 (personal, non-commercial use). If they are
missing, Jarvis falls back to Chrome's speech recognition listening for "Jarvis".

## Adding or removing devices

- **Admin panel:** Add device → Pair → open the link once on that device. Disable or Remove cuts it off immediately.
- **GitHub:** edit `config/devices.yaml` (set `enabled: false` or delete the entry). With `sync.gitPullMinutes` set in `jarvis.yaml`, the Vivo pulls the change and applies it. New devices still need a pairing link from the admin panel.
- Tokens are never stored in the repo; only their hashes, in `data/` on the hub.

## Switching the brain

- Tap the **Brain** menu on the Jarvis screen or in the admin panel, or say "Jarvis, use haiku / sonnet / opus / gemini / local".
- Order of fallbacks is in `config/jarvis.yaml`. Free keys go in `.env`: `GEMINI_API_KEY` (Google AI Studio), `GROQ_API_KEY`, `OPENROUTER_API_KEY`. `OLLAMA_URL` points at Ollama on the laptop.
- Model ids change over time; edit them in `jarvis.yaml`.

## Public repo: keeping secrets out

This repo is public. Nothing secret or personal belongs in it.

| Put it in | What | Committed? |
| --- | --- | --- |
| `.env` | admin password, API keys | Never (gitignored) |
| `config/jarvis.local.yaml` | your name, city, email addresses | Never (gitignored); copy from `jarvis.local.example.yaml` |
| `data/` on the hub | device token hashes, logins, memory | Never (gitignored) |
| `config/*.yaml` | generic defaults, device list | Yes: no secrets, and device names are kept generic |

Safety nets: run `bash scripts/install-hooks.sh` once per clone and every commit is scanned for keys,
passwords, emails and forbidden files (`scripts/check-secrets.js`). GitHub runs the same scan plus the
tests on every push (`.github/workflows/checks.yml`). If a secret ever does get pushed, rotate it
right away: deleting the commit is not enough once it is public.

Device names in `devices.yaml` are visible to anyone, so keep them generic ("Brother's phone", not a
name or phone number). Knowing a device id does not let anyone connect; that needs its token.

## Notes and limits

- Voice input uses Chrome's speech recognition (online, free). It needs `localhost` or HTTPS, which is why the Vivo opens `http://localhost:8787`. For the iPhone, use Tailscale with HTTPS (Phase 4).
- The Vivo runs Android 8.1 and Chrome 138, which no longer get security updates: keep it on home Wi-Fi and don't open other sites on it.
- Claude Code on Android uses a community workaround; if an update breaks it, Jarvis falls back to the free models.

## Troubleshooting

- **New admin password not accepted:** edit `.env` (not `.env.example`), check it isn't saved as
  `.env.txt` (File Explorer → View → Show → File name extensions), then restart. The startup log prints
  "Admin password: read from …" so you can see which file was used.
- **"Port 8787 is busy":** Jarvis is already running in another window. Close it or use that one.
- **English words spelled out letter by letter:** a Windows Hindi voice is speaking English. Use Chrome
  (its Google Hindi voice reads English fine), or pick a voice in Settings → Voice.
- **"Hey Jarvis" not heard:** watch the meter in Settings → Wake word and lower the sensitivity a little,
  and check Chrome has microphone permission. Run `npm run wake-files` if the wake files are missing.
- **Replies only say "Test mode":** the brain is set to Test echo, or Claude Code isn't logged in.
  Run `claude` once in a terminal and pick a model in the Brain menu.

## Test

`npm test` runs the end-to-end check: admin login, add/pair/disable/remove a device, live reload of
`devices.yaml`, replies through the router, local time answers, and model switching.
