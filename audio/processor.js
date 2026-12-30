// AudioWorklet wrappers around CircuitCore and the output limiter.
import { CircuitCore } from './core.js';

const clock = globalThis.performance?.now ? () => performance.now() : () => Date.now();
const RING = 16384;

class CircuitProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.core = new CircuitCore(sampleRate, 4);
    this.wanted = 4;
    this.ringIn = new Float32Array(RING); this.ringOut = new Float32Array(RING); this.pos = 0;
    this.peakIn = 0; this.peakOut = 0; this.count = 0; this.busy = 0; this.busyFrames = 0; this.load = 0; this.hot = 0;
    this.silence = new Float32Array(128);
    this.port.onmessage = ({ data: m }) => {
      if (m.type === 'program') this.core.setProgram(m.program);
      else if (m.type === 'values') this.core.setValues(m);
      else if (m.type === 'dry') this.core.setDry(m.program);
      else if (m.type === 'oversample') { this.wanted = m.factor; this.hot = 0; this.core.setOversample(m.factor); }
      else if (m.type === 'capture') this.capture(m.buffer);
    };
  }

  /** Fill the caller's buffer with the latest input and output volts and hand it back. */
  capture(buffer) {
    const all = new Float32Array(buffer), n = all.length / 2;
    let p = (this.pos - n + RING) % RING;
    for (let i = 0; i < n; i++) { all[i] = this.ringIn[p]; all[n + i] = this.ringOut[p]; p = p + 1 === RING ? 0 : p + 1; }
    this.port.postMessage({ type: 'capture', buffer }, [buffer]);
  }

  process(inputs, outputs) {
    const t0 = clock(), x = inputs[0][0] || this.silence, wet = outputs[0][0], dry = outputs[1][0], n = wet.length;
    this.core.process(x, wet, dry, n);
    let pi = this.peakIn, po = this.peakOut, p = this.pos;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(dry[i]), b = Math.abs(wet[i]); if (a > pi) pi = a; if (b > po) po = b;
      this.ringIn[p] = dry[i]; this.ringOut[p] = wet[i]; p = p + 1 === RING ? 0 : p + 1;
    }
    this.peakIn = pi; this.peakOut = po; this.pos = p; this.count += n;
    this.busy += clock() - t0; this.busyFrames += n;
    if (this.busyFrames >= sampleRate) {
      this.load = this.busy / 1000 / (this.busyFrames / sampleRate); this.busy = 0; this.busyFrames = 0;
      // Sustained overload: halve the oversampling and report it.
      this.hot = this.load > 0.7 ? this.hot + 1 : 0;
      if (this.hot >= 2 && this.core.os > 1) { this.core.setOversample(this.core.os / 2); this.hot = 0; }
    }
    if (this.count >= sampleRate / 20) {
      const s = this.core.stats;
      this.port.postMessage({ type: 'stats', peakIn: pi, peakOut: po, load: this.load, failures: s.failures, faults: s.faults, halted: this.core.halted, oversample: this.core.os, reduced: this.core.os < this.wanted });
      s.failures = 0; s.faults = 0; this.peakIn = this.peakOut = 0; this.count = 0;
    }
    return true;
  }
}
registerProcessor('circuit', CircuitProcessor);

/** Protects ears and speakers. Sits after every measurement point. */
class LimiterProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.n = Math.round(sampleRate * 0.0015); this.delay = new Float32Array(this.n); this.p = 0;
    this.gain = 1; this.hold = 0; this.min = 1; this.count = 0;
    this.attack = 1 - Math.exp(-6 / this.n); this.release = 1 - Math.exp(-1 / (sampleRate * 0.12));
  }
  process([input], [output]) {
    const x = input[0], y = output[0], CEIL = 0.89; // -1 dBFS
    if (!x) { y.fill(0); return true; }
    for (let i = 0; i < y.length; i++) {
      const v = Number.isFinite(x[i]) ? x[i] : 0, a = Math.abs(v), want = a > CEIL ? CEIL / a : 1;
      if (this.want === undefined || want <= this.want || this.hold === 0) { this.want = want; this.hold = want < 1 ? this.n * 2 : 0; } else this.hold--;
      this.gain += (this.want - this.gain) * (this.want < this.gain ? this.attack : this.release);
      const o = this.delay[this.p] * this.gain; this.delay[this.p] = v; this.p = this.p + 1 === this.n ? 0 : this.p + 1;
      y[i] = o > 0.99 ? 0.99 : o < -0.99 ? -0.99 : o;
      if (this.gain < this.min) this.min = this.gain;
    }
    this.count += y.length;
    if (this.count > sampleRate / 10) { this.port.postMessage(this.min); this.min = 1; this.count = 0; }
    return true;
  }
}
registerProcessor('limiter', LimiterProcessor);
