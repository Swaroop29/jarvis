/* Runs the "Hey Jarvis" detector off the main thread. Receives 16 kHz float audio, posts scores and wakes. */
importScripts('/vendor/ort/ort.wasm.min.js', 'oww-core.js');
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = '/vendor/ort/';

let det = null, busy = false, queue = [], queued = 0;
let threshold = 0.5, cooldownUntil = 0, lastPost = 0, peak = 0;

async function drain() {
  if (busy || !det) return;
  busy = true;
  try {
    while (queue.length) {
      // If the device falls behind, drop old audio rather than lag further (keeps it real-time on slow phones).
      if (queued > 16000) { while (queued > 4000) queued -= queue.shift().length; }
      const a = queue.shift(); queued -= a.length;
      const scores = await det.process(a);
      for (const s of scores) {
        peak = Math.max(peak, s);
        const now = Date.now();
        if (s >= threshold && now > cooldownUntil) {
          cooldownUntil = now + 2000;
          postMessage({ type: 'wake', score: s });
        }
      }
      if (Date.now() - lastPost > 150) { postMessage({ type: 'score', score: peak }); peak = 0; lastPost = Date.now(); }
    }
  } catch (e) {
    postMessage({ type: 'error', message: String(e && e.message || e) });
  } finally { busy = false; }
}

onmessage = async (ev) => {
  const m = ev.data;
  if (m.type === 'init') {
    try {
      det = await OWW.createDetector(ort, (n) => ort.InferenceSession.create(`/wake/models/${n}.onnx`, { executionProviders: ['wasm'] }));
      postMessage({ type: 'ready' });
    } catch (e) { postMessage({ type: 'error', message: String(e && e.message || e) }); }
  } else if (m.type === 'audio') {
    const a = new Float32Array(m.samples.length);
    for (let i = 0; i < a.length; i++) a[i] = m.samples[i] * 32767; // int16 scale, as the models expect
    queue.push(a); queued += a.length; drain();
  } else if (m.type === 'threshold') {
    threshold = m.value;
  } else if (m.type === 'reset' && det) {
    queue = []; queued = 0; await det.reset();
  }
};
