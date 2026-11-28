// Downloads the "Hey Jarvis" wake-word models and the in-browser ONNX runtime into
// apps/hub/public (gitignored). Runs automatically after `npm install`; safe to re-run.
// Models: openWakeWord by David Scripka (code Apache-2.0, pre-trained models CC BY-NC-SA 4.0,
// i.e. personal, non-commercial use). They are downloaded, never committed to this repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'apps/hub/public');
const OWW = 'https://github.com/dscripka/openWakeWord/releases/download/v0.5.1';
const ORT_VERSION = '1.20.1';
const ORT = [`https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist`, `https://unpkg.com/onnxruntime-web@${ORT_VERSION}/dist`];

const FILES = [
  ...['melspectrogram.onnx', 'embedding_model.onnx', 'hey_jarvis_v0.1.onnx']
    .map((f) => ({ dest: `wake/models/${f}`, urls: [`${OWW}/${f}`] })),
  ...['ort.wasm.min.js', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']
    .map((f) => ({ dest: `vendor/ort/${f}`, urls: ORT.map((b) => `${b}/${f}`) })),
];

let failed = 0;
for (const f of FILES) {
  const dest = path.join(PUB, f.dest);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) continue;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let ok = false;
  for (const url of f.urls) {
    try {
      const r = await fetch(url, { redirect: 'follow' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
      console.log(`  ✓ ${f.dest}`); ok = true; break;
    } catch (e) { console.warn(`  ! ${url}: ${e.message}`); }
  }
  if (!ok) failed++;
}
if (failed) console.warn(`\n${failed} wake-word file(s) missing: Jarvis falls back to Chrome's speech wake word. Re-run: npm run wake-files`);
else console.log('Wake word files ready ("Hey Jarvis").');
