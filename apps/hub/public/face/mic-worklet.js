/* Microphone tap: resamples to 16 kHz mono and posts 80 ms blocks, plus a loudness level for the UI. */
class MicTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000; // global `sampleRate` of the AudioContext
    this.pos = 0;
    this.out = new Float32Array(1280);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let sum = 0;
    for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
    // Linear-interpolation resampler. Index 0 is the last sample of the previous block,
    // so no samples are lost between blocks (ratio is 1 when the context already runs at 16 kHz).
    const len = ch.length, prev = this.prev || 0;
    const get = (k) => (k === 0 ? prev : ch[k - 1]);
    while (this.pos + 1 <= len) {
      const i = Math.floor(this.pos), f = this.pos - i;
      this.out[this.n++] = get(i) * (1 - f) + get(i + 1) * f;
      if (this.n === this.out.length) {
        this.port.postMessage({ samples: this.out, level: Math.sqrt(sum / len) }, [this.out.buffer]);
        this.out = new Float32Array(1280); this.n = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= len;
    this.prev = ch[len - 1];
    return true;
  }
}
registerProcessor('mic-tap', MicTap);
