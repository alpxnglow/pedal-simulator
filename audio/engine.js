// Web Audio graph and the main-thread side of the audio engine.
//
//   source -> input level -> [circuit worklet] -> wet, dry (volts)
//   wet/dry -> mix -> volts to full scale -> DC block -> speaker filter -> volume -> limiter -> out
import { compile } from '../simulation/compile.js';
import { DEFAULTS } from '../simulation/models.js';

export const VOLTS_TO_FULL_SCALE = 0.5; // 1 V peak plays at -6 dBFS
const RAMP = 0.012;

const dryProgram = (input) => compile({ components: [
  { id: 'in', ref: 'IN', type: 'IN', nodes: ['a'], params: { ...DEFAULTS.IN, ...input, source: 'pickup' } },
  { id: 'out', ref: 'OUT', type: 'OUT', nodes: ['a'], params: { load: 1e6 } }] }).program;

export class AudioEngine {
  constructor() {
    this.ctx = null; this.playing = false; this.program = null; this.dryKey = null; this.circuit = null;
    this.signal = { kind: 'guitar', pattern: 'riff', tempo: 112, intensity: 0.7, freq: 220, level: 1 };
    this.mix = { bypass: false, wet: 1, volume: 0.7, speaker: true };
    this.oversample = 4; this.renderId = 0; this.waiting = new Map();
    this.onstats = this.oncapture = this.onlimit = () => {};
  }

  /** Must first be called from a user gesture. */
  async start(ctx = new AudioContext({ latencyHint: 'interactive' })) {
    this.ctx = ctx;
    await ctx.audioWorklet.addModule(new URL('./processor.js', import.meta.url));
    const gain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const biquad = (type, f, q, db = 0) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = db; return b; };
    const chain = (...n) => { n.reduce((a, b) => (a.connect(b), b)); return n[n.length - 1]; };
    this.input = gain(this.signal.level);
    this.circuit = new AudioWorkletNode(ctx, 'circuit', { numberOfInputs: 1, numberOfOutputs: 2, outputChannelCount: [1, 1], channelCount: 1, channelCountMode: 'explicit' });
    this.circuit.port.onmessage = ({ data }) => { if (data.type === 'stats') this.onstats(data); else if (data.type === 'capture') this.oncapture(data.buffer); };
    this.circuit.onprocessorerror = () => this.onstats({ crashed: true });
    this.limiter = new AudioWorkletNode(ctx, 'limiter', { outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    this.limiter.port.onmessage = ({ data }) => this.onlimit(data);
    this.wetGain = gain(1); this.dryGain = gain(0); const sum = gain(VOLTS_TO_FULL_SCALE);
    this.input.connect(this.circuit);
    this.circuit.connect(this.wetGain, 0); this.circuit.connect(this.dryGain, 1);
    this.wetGain.connect(sum); this.dryGain.connect(sum);
    this.wetTap = ctx.createAnalyser(); this.dryTap = ctx.createAnalyser();
    for (const a of [this.wetTap, this.dryTap]) { a.fftSize = 8192; a.smoothingTimeConstant = 0.75; }
    this.circuit.connect(this.wetTap, 0); this.circuit.connect(this.dryTap, 1);
    const dc = biquad('highpass', 8, 0.707); sum.connect(dc);
    // Rough guitar-speaker response. A listening aid, not a model of a specific cabinet.
    this.spkOn = gain(0); this.spkOff = gain(1); this.volume = gain(0);
    chain(dc, biquad('highpass', 80, 0.8), biquad('peaking', 2600, 0.9, 4), biquad('lowpass', 4800, 0.54), biquad('lowpass', 4800, 1.31), this.spkOn, this.volume);
    chain(dc, this.spkOff, this.volume); chain(this.volume, this.limiter, ctx.destination);
    this.dryKey = null; this.applyMix(true);
    this.circuit.port.postMessage({ type: 'oversample', factor: this.oversample });
    if (this.program) this.circuit.port.postMessage({ type: 'program', program: this.program });
    this.setDry(this.dryInput || {});
    await this.applySignal();
  }

  async play() {
    if (!this.ctx) await this.start();
    this.playing = true;
    await this.ctx.resume();
    this.applyMix();
  }
  async pause() {
    if (!this.ctx) return;
    this.playing = false; this.applyMix();
    await new Promise((r) => setTimeout(r, 70));
    if (!this.playing) await this.ctx.suspend(); // the loop resumes where it stopped
  }

  /** Send a compiled circuit. Value-only changes glide, anything else crossfades. */
  setCircuit(program) {
    const same = this.program && program && this.program.key === program.key;
    if (same && program.values.every((v, i) => v === this.program.values[i])) return 'none';
    this.program = program;
    if (this.circuit) this.circuit.port.postMessage(same ? { type: 'values', values: program.values, stateDc: program.stateDc, junctionDc: program.junctionDc } : { type: 'program', program });
    return same ? 'values' : 'program';
  }

  /** Bypass path: the same pickup into a standard 1 MOhm input. Test signals pass straight through. */
  setDry(input) {
    this.dryInput = input;
    const pickup = input.source === 'pickup', key = pickup ? JSON.stringify(input) : 'direct';
    if (!this.circuit || key === this.dryKey) return;
    this.dryKey = key; this.circuit.port.postMessage({ type: 'dry', program: pickup ? dryProgram(input) : null });
  }

  setOversample(factor) { this.oversample = factor; this.circuit?.port.postMessage({ type: 'oversample', factor }); }
  setMix(m) { Object.assign(this.mix, m); this.applyMix(); }
  applyMix(now = false) {
    if (!this.ctx) return;
    const m = this.mix, w = m.bypass ? 0 : m.wet, set = (g, v) => (now ? (g.gain.value = v) : g.gain.setTargetAtTime(v, this.ctx.currentTime, RAMP));
    set(this.wetGain, w); set(this.dryGain, 1 - w); set(this.spkOn, m.speaker ? 1 : 0); set(this.spkOff, m.speaker ? 0 : 1);
    set(this.volume, this.playing ? m.volume * m.volume * 2 : 0);
  }

  async setSignal(s) {
    const old = { ...this.signal }; Object.assign(this.signal, s);
    if (!this.ctx) return;
    this.input.gain.setTargetAtTime(this.signal.level, this.ctx.currentTime, RAMP);
    const n = this.signal;
    if (this.osc && n.kind === old.kind && n.freq !== old.freq) { this.osc.frequency.setTargetAtTime(n.freq, this.ctx.currentTime, 0.01); return; }
    const keys = n.kind === 'guitar' ? ['kind', 'pattern', 'tempo', 'intensity'] : ['kind'];
    if (keys.some((k) => n[k] !== old[k])) await this.applySignal();
  }

  async applySignal() {
    const { ctx, signal: s } = this, id = ++this.renderId; let node, amp = 1, osc = null;
    const wave = { sine: 'sine', square: 'square', triangle: 'triangle' }[s.kind];
    if (wave) { node = osc = ctx.createOscillator(); node.type = wave; node.frequency.value = s.freq; amp = 0.2; }
    else {
      const data = s.kind === 'guitar' ? await this.render(s, id) : s.kind === 'noise' ? noise(ctx.sampleRate) : sweep(ctx.sampleRate);
      if (id !== this.renderId) return; // a newer request replaced this one
      const buf = ctx.createBuffer(1, data.length, ctx.sampleRate); buf.copyToChannel(data, 0);
      node = ctx.createBufferSource(); node.buffer = buf; node.loop = true;
    }
    const g = ctx.createGain(), t = ctx.currentTime; g.gain.value = 0; g.gain.setTargetAtTime(amp, t, RAMP);
    node.connect(g).connect(this.input); node.start();
    const old = this.source; this.source = { node, g }; this.osc = osc;
    if (old) { old.g.gain.cancelScheduledValues(t); old.g.gain.setTargetAtTime(0, t, RAMP); old.node.stop(t + 0.15); old.node.onended = () => old.g.disconnect(); }
  }

  render(s, id) {
    if (!this.worker) {
      this.worker = new Worker(new URL('./guitar-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => { this.waiting.get(data.id)?.(data.samples); this.waiting.delete(data.id); };
    }
    return new Promise((r) => { this.waiting.set(id, r); this.worker.postMessage({ id, pattern: s.pattern, tempo: s.tempo, intensity: s.intensity, sampleRate: this.ctx.sampleRate }); });
  }

  /** Ask for the latest n samples of input and output. The reply arrives in oncapture. */
  capture(buffer) { this.circuit?.port.postMessage({ type: 'capture', buffer }, [buffer]); }
}

/** Repeatable white noise, 0.2 V peak. */
export function noise(fs) { let s = 12345; return Float32Array.from({ length: fs * 4 }, () => { s = (Math.imul(s, 1664525) + 1013904223) | 0; return s / 2147483648 * 0.2; }); }
/** 20 Hz to 20 kHz logarithmic sweep over 8 s, 0.2 V peak, faded at the loop point. */
export function sweep(fs) {
  const T = 8, n = fs * T, k = Math.log(1000), f = fs * 0.01;
  return Float32Array.from({ length: n }, (_, i) => 0.2 * Math.min(1, i / f, (n - i) / f) * Math.sin(2 * Math.PI * 20 * T / k * (Math.exp(i / n * k) - 1)));
}
