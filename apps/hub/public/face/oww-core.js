/* openWakeWord pipeline in plain JS (port of openwakeword/utils.py AudioFeatures + Model.predict).
   16 kHz mono audio -> mel spectrogram -> speech embeddings -> wake word score (0..1).
   Used by wake-worker.js in the browser and by scripts/test-wake.js in Node. */
(function (root) {
  const CHUNK = 1280;            // 80 ms of audio per step
  const MEL_CONTEXT = 160 * 3;   // extra samples the mel model needs on the left
  const MEL_WINDOW = 76;         // mel frames per embedding
  const MEL_MAX = 10 * 97;       // keep ~10 s of mel frames
  const FEAT_WINDOW = 16;        // embeddings per prediction
  const FEAT_MAX = 120;

  async function createDetector(ort, load) {
    // load(name) -> Promise<ort.InferenceSession>
    const [mel, emb, ww] = await Promise.all([load('melspectrogram'), load('embedding_model'), load('hey_jarvis_v0.1')]);
    const T = (data, dims) => new ort.Tensor('float32', data, dims);

    let raw = new Float32Array(0);      // recent samples (int16 scale)
    let melFrames = [];                 // array of Float32Array(32)
    let feats = [];                     // array of Float32Array(96)
    let pending = new Float32Array(0);  // samples not yet processed
    let predictions = 0;

    async function melspec(samples) {
      const out = await mel.run({ [mel.inputNames[0]]: T(samples, [1, samples.length]) });
      const t = out[mel.outputNames[0]]; // [1, 1, frames, 32]
      const n = t.dims[2], frames = [];
      for (let i = 0; i < n; i++) {
        const f = new Float32Array(32);
        for (let j = 0; j < 32; j++) f[j] = t.data[i * 32 + j] / 10 + 2;
        frames.push(f);
      }
      return frames;
    }
    async function embed(frames76) {
      const buf = new Float32Array(MEL_WINDOW * 32);
      frames76.forEach((f, i) => buf.set(f, i * 32));
      const out = await emb.run({ [emb.inputNames[0]]: T(buf, [1, MEL_WINDOW, 32, 1]) });
      return Float32Array.from(out[emb.outputNames[0]].data); // 96
    }
    async function score() {
      const buf = new Float32Array(FEAT_WINDOW * 96);
      feats.slice(-FEAT_WINDOW).forEach((f, i) => buf.set(f, i * 96));
      const out = await ww.run({ [ww.inputNames[0]]: T(buf, [1, FEAT_WINDOW, 96]) });
      return out[ww.outputNames[0]].data[0];
    }

    // Same warm-up as the Python library: features from 4 s of low noise.
    async function reset() {
      raw = new Float32Array(0); pending = new Float32Array(0); predictions = 0;
      melFrames = Array.from({ length: MEL_WINDOW }, () => new Float32Array(32).fill(1));
      feats = [];
      const noise = new Float32Array(16000 * 4);
      for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(Math.random() * 2000) - 1000;
      const m = await melspec(noise);
      for (let i = 0; i + MEL_WINDOW <= m.length; i += 8) feats.push(await embed(m.slice(i, i + MEL_WINDOW)));
    }

    // Feed int16-scale samples; returns the scores of every completed 80 ms step.
    async function process(samples) {
      const joined = new Float32Array(pending.length + samples.length);
      joined.set(pending); joined.set(samples, pending.length);
      const scores = [];
      let off = 0;
      for (; off + CHUNK <= joined.length; off += CHUNK) {
        const chunk = joined.subarray(off, off + CHUNK);
        const r = new Float32Array(Math.min(raw.length + CHUNK, 16000 * 10));
        const keep = r.length - CHUNK;
        r.set(raw.subarray(raw.length - keep)); r.set(chunk, keep); raw = r;
        const ctx = raw.subarray(Math.max(0, raw.length - CHUNK - MEL_CONTEXT));
        melFrames.push(...(await melspec(Float32Array.from(ctx))));
        if (melFrames.length > MEL_MAX) melFrames = melFrames.slice(-MEL_MAX);
        feats.push(await embed(melFrames.slice(-MEL_WINDOW)));
        if (feats.length > FEAT_MAX) feats = feats.slice(-FEAT_MAX);
        let s = await score();
        predictions++;
        if (predictions < 5) s = 0; // first predictions are unreliable (as in Python)
        scores.push(s);
      }
      pending = joined.slice(off);
      return scores;
    }

    await reset();
    return { process, reset, CHUNK };
  }

  root.OWW = { createDetector };
})(typeof self !== 'undefined' ? self : globalThis);
