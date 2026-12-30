// Dry electric guitar by extended Karplus-Strong synthesis.
//
// Each string is a pair of delay loops (two vibration planes with slightly
// different pitch and decay). In every loop: fractional delay for tuning, a
// one-zero filter for frequency-dependent decay, and allpass filters for the
// stiffness of wound strings. A pluck injects a rectangular velocity pulse
// whose width is the pick position, softened by picking strength. The pickup
// is a comb filter at its position along the string.
//
// The result is the voltage induced in the pickup coil. The coil's own
// resonance belongs to the circuit (see the IN model), so it is not added here.

/** Tone settings, collected here for tuning by ear. */
export const TONE = {
  open: [40, 45, 50, 55, 59, 64],               // MIDI notes, standard tuning
  sustain: [7.5, 7, 6.5, 5.5, 4.8, 4.2],         // seconds to -60 dB at the fundamental
  brightSustain: [0.75, 0.8, 0.9, 1.0, 1.1, 1.1], // the same at 3 kHz
  stiffness: [0.34, 0.28, 0.2, 0.08, 0, 0],     // allpass coefficient, wound strings are stiffer
  stringLevel: [1.0, 0.96, 0.92, 0.95, 0.88, 0.85],
  pickPosition: 0.17, pickupPosition: 0.13,
  detuneCents: 0.7, planeMix: 0.32, planeDecay: 0.55,
  pickSoft: 1400, pickHard: 9500,               // brightness of the lightest and hardest stroke, Hz
  scrape: 0.05, mutedSustain: 0.38, mutedBright: 0.07, releaseSeconds: 0.09,
  timingJitter: 0.004, velocityJitter: 0.05,
};

const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** One delay loop. */
class Loop {
  constructor(fs) { this.fs = fs; this.size = 4096; this.buf = new Float64Array(this.size); this.w = 0; this.x1 = 0; this.ax = 0; this.ay = 0; this.sx = new Float64Array(4); this.sy = new Float64Array(4); this.N = 100; this.c = 0; this.g = 0; this.b = 0; this.a = 0; }

  tune(f, t60, t60Bright, a) {
    const { fs } = this, w = 2 * Math.PI * f / fs, wb = 2 * Math.PI * Math.min(3000, fs / 4) / fs;
    // One-zero loss filter g*((1-b) + b z^-1): choose b for the 3 kHz decay.
    const g = Math.pow(10, -3 / (f * t60)), h = Math.min(1, Math.pow(10, -3 / (f * t60Bright)) / g);
    const prod = Math.min(0.25, (1 - h * h) / (2 * (1 - Math.cos(wb))));
    const b = (1 - Math.sqrt(1 - 4 * prod)) / 2;
    const lossDelay = Math.atan2(b * Math.sin(w), 1 - b + b * Math.cos(w)) / w;
    // Phase delay of (−a + z^-1)/(1 − a z^-1), used for stiffness.
    const apDelay = (k) => (w + 2 * Math.atan2(k * Math.sin(w), 1 - k * Math.cos(w))) / w;
    const total = fs / f - lossDelay - (a ? 4 * apDelay(-a) : 0);
    this.N = Math.floor(total - 0.4); const frac = total - this.N;           // 0.4 .. 1.4 samples
    this.c = Math.sin((1 - frac) * w / 2) / Math.sin((1 + frac) * w / 2);    // tuning allpass
    this.g = g; this.b = b; this.a = a;
  }

  step(input, damp) {
    const { buf, size } = this;
    let v = buf[(this.w - this.N + size) & (size - 1)];
    const y = this.c * v + this.ax - this.c * this.ay; this.ax = v; this.ay = y; v = y;
    if (this.a) for (let k = 0; k < 4; k++) { const o = this.a * v + this.sx[k] - this.a * this.sy[k]; this.sx[k] = v; this.sy[k] = o; v = o; }
    const l = this.g * damp * ((1 - this.b) * v + this.b * this.x1); this.x1 = v;
    const out = l + input;
    buf[this.w] = out; this.w = (this.w + 1) & (size - 1);
    return out;
  }
}

/** Render one string for the whole take, adding into out. */
function renderString(out, events, s, fs) {
  const A = new Loop(fs), B = new Loop(fs), T = TONE;
  const line = new Float64Array(4096); let lp = 0;
  let e = -1, ev = null, exc = null, damp = 1, comb = 10, n = 0;
  const next = () => events[e + 1];
  const end = events.length ? out.length : 0;
  for (let i = events.length ? events[0].at : 0; i < end; i++) {
    const up = next();
    // The pick or finger stops the old vibration just before the next pluck.
    if (up && i >= up.at - Math.round(fs * 0.004)) damp = 0.72;
    if (up && i >= up.at) {
      ev = up; e++; n = 0; damp = 1;
      const f = 440 * Math.pow(2, (T.open[s] + ev.fret - 69) / 12);
      const t60 = ev.muted ? T.mutedSustain : T.sustain[s] * Math.pow(0.97, ev.fret), br = ev.muted ? T.mutedBright : T.brightSustain[s], stiff = -T.stiffness[s];
      A.tune(f, t60, br, stiff); B.tune(f * Math.pow(2, T.detuneCents / 1200), t60 * T.planeDecay, br * 0.8, stiff);
      comb = fs / f * T.pickupPosition;
      const period = fs / f, width = period * T.pickPosition, r = random(ev.seed), len = Math.ceil(period);
      const cut = T.pickSoft * Math.pow(T.pickHard / T.pickSoft, ev.vel) * (ev.muted ? 0.6 : 1), k = 1 - Math.exp(-2 * Math.PI * cut / fs);
      exc = new Float64Array(len + 200); let y1 = 0, y2 = 0;
      for (let j = 0; j < exc.length; j++) {
        const edge = Math.min(1, Math.max(0, width - j)); // fractional pulse width
        const raw = (j < len ? edge - width / period : 0) + (j < width ? T.scrape * (r() * 2 - 1) * ev.vel : 0);
        y1 += k * (raw - y1); y2 += k * (y1 - y2); exc[j] = y2 * ev.vel * T.stringLevel[s];
      }
    }
    if (ev && i >= ev.off && damp === 1) damp = Math.pow(10, -3 / (T.releaseSeconds * fs / (A.N + 1)));
    const x = exc && n < exc.length ? exc[n] : 0; n++;
    const v = A.step(x, damp) * (1 - T.planeMix) + B.step(x, damp) * T.planeMix;
    line[lp] = v;
    const d = lp - comb, di = Math.floor(d), fr = d - di;
    out[i] += v - (line[(di + 4096) & 4095] * (1 - fr) + line[(di + 4097) & 4095] * fr);
    lp = (lp + 1) & 4095;
  }
}

/**
 * Render a seamless loop in volts. Deterministic: equal arguments give equal samples.
 * The phrase is played `passes` times and the last kept, so ringing strings carry
 * over the loop point.
 */
export function renderGuitar(pattern, { sampleRate, tempo = pattern.tempo, intensity = 0.7, passes = 2 }) {
  const beat = 60 / tempo, frames = Math.round(pattern.beats * beat * sampleRate), out = new Float64Array(frames * passes);
  const strings = [[], [], [], [], [], []];
  pattern.notes.forEach(([t, s, fret, vel, dur, muted = false, late = 0], idx) => {
    const r = random(1000 + idx * 7919), jitter = (r() - 0.5) * 2 * TONE.timingJitter;
    const at = Math.max(0, t * beat + late + (t === 0 ? 0 : jitter)), v = Math.min(1, Math.max(0.05, vel * (1 + (r() - 0.5) * 2 * TONE.velocityJitter) * intensity / 0.7));
    // The extra pass lies beyond the end; it only triggers the damping before the loop point.
    for (let pass = 0; pass <= passes; pass++) strings[s].push({ at: Math.round(at * sampleRate) + pass * frames, off: Math.round((at + dur * beat) * sampleRate) + pass * frames, fret, vel: v, muted, seed: idx * 31 + 5 });
  });
  strings.forEach((ev, s) => renderString(out, ev.sort((a, b) => a.at - b.at), s, sampleRate));
  const loop = Float32Array.from(out.subarray(frames * (passes - 1)));
  let peak = 0; for (const v of loop) peak = Math.max(peak, Math.abs(v));
  const scale = pattern.peak * (intensity / 0.7) / (peak || 1);
  for (let i = 0; i < loop.length; i++) loop[i] *= scale;
  return loop;
}
