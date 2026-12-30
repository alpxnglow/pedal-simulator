import { test, assert, near, equal, db, tone, rng } from './harness.js';
import { parseNetlist } from '../simulation/text-netlist.js';
import { compile } from '../simulation/compile.js';
import { CircuitCore } from '../audio/core.js';
import { Resampler } from '../audio/oversample.js';
import { renderGuitar } from '../audio/guitar.js';
import { PATTERNS } from '../audio/patterns.js';
import { CIRCUITS } from './circuits.js';

const FS = 48000, prog = (t) => compile(parseNetlist(t)).program;
/** Run a core over a generated input. at = { blockIndex: fn(core) }. */
const run = (core, seconds, input, at = {}) => {
  const blocks = Math.ceil(seconds * FS / 128), wet = new Float32Array(blocks * 128), dry = new Float32Array(blocks * 128), x = new Float32Array(128);
  for (let b = 0; b < blocks; b++) {
    at[b]?.(core); for (let i = 0; i < 128; i++) x[i] = input(b * 128 + i);
    core.process(x, wet.subarray(b * 128, b * 128 + 128), dry.subarray(b * 128, b * 128 + 128), 128);
  }
  return { wet, dry };
};
const sine = (f, a) => (i) => a * Math.sin(2 * Math.PI * f * i / FS);
/** Largest second difference: large values are audible clicks. */
const rough = (x, from, to) => { let m = 0; for (let i = Math.max(2, from); i < to; i++) m = Math.max(m, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2])); return m; };

test('oversampling filters are flat to 18 kHz', () => {
  for (const os of [2, 4, 8]) for (const f of [50, 1000, 10000, 18000]) {
    const up = new Resampler(os, 128, 'up'), down = new Resampler(os, 128, 'down'), out = new Float32Array(12800), x = new Float32Array(128);
    for (let b = 0; b < 100; b++) { for (let i = 0; i < 128; i++) x[i] = sine(f, 1)(b * 128 + i); down.reduce(up.expand(x, 128), out.subarray(b * 128, b * 128 + 128), 128); }
    near(db(tone(out, f, FS, 1280)), 0, 0.05, `${os}x at ${f} Hz`);
  }
});

test('aliasing falls as oversampling rises', () => {
  const p = prog('IN a|R1 a b 2.2k|D1 b 0|D2 0 b|OUT b'), f = 4500;
  const alias = [1, 2, 4, 8].map((os) => {
    const c = new CircuitCore(FS, os); c.setProgram(p); const { wet } = run(c, 0.6, sine(f, 3)), s = 9600;
    // Harmonics above 24 kHz fold back: 7f, 9f and 11f land here.
    return db(Math.max(...[7, 9, 11].map((h) => { let g = (h * f) % FS; if (g > FS / 2) g = FS - g; return g < 20000 ? tone(wet, g, FS, s) : 0; })) / tone(wet, f, FS, s));
  });
  assert(alias[2] < alias[0] - 25 && alias[2] < -60, alias.join());
  return ['1x', '2x', '4x', '8x'].map((n, i) => `${n} ${alias[i].toFixed(0)} dB`).join(', ');
});

test('capacitor change during playback moves the cutoff as predicted, without a click', () => {
  const at = (c) => prog(`IN a|R1 a b 10k|C1 b 0 ${c}|OUT b load=1e12`), p = at('100n'), q = at('10n'), core = new CircuitCore(FS); core.setProgram(p);
  equal(p.key, q.key, 'program key');
  const f = 500, { wet } = run(core, 1.2, sine(f, 0.2), { 200: (c) => c.setValues(q) }), ch = 200 * 128;
  const g = (fc) => 1 / Math.hypot(1, f / fc);
  near(db(tone(wet.subarray(9600, ch), f, FS) / 0.2), db(g(159.155)), 0.05, 'before'); near(db(tone(wet.subarray(ch + 4800), f, FS) / 0.2), db(g(1591.55)), 0.05, 'after');
  const steady = rough(wet, ch + 9600, ch + 14400), change = rough(wet, ch - 10, ch + 4800); assert(change < steady * 1.5, `${change} vs ${steady}`);
  let i = ch; const peak = 0.2 * g(1591.55); while (Math.abs(wet[i]) < peak * 0.95) i++;
  return `cutoff 159 Hz to 1592 Hz, settled ${((i - ch) / FS * 1000).toFixed(0)} ms after the edit`;
});

test('pot, part swap and rewiring cause no clicks', () => {
  const pot = (x) => `IN a|POT1 0 b a 100k pos=${x}|OUT b`, clip = (d) => `IN a|R1 a b 2.2k|D1 b 0 ${d}|D2 0 b ${d}|OUT b`;
  const cases = [['pot', pot(0.9), (c) => c.setValues(prog(pot(0.1)))], ['silicon to LED', clip('1N4148'), (c) => c.setProgram(prog(clip('LED_red')))], ['rewire', clip('1N4148'), (c) => c.setProgram(prog('IN a|C1 a b 10n|R1 b 0 10k|OUT b'))], ['unplug', clip('1N4148'), (c) => c.setProgram(null)]];
  for (const [name, a, edit] of cases) {
    const core = new CircuitCore(FS); core.setProgram(prog(a)); const { wet } = run(core, 0.6, sine(110, 1.5), { 100: edit });
    const base = Math.max(rough(wet, 4800, 12000), rough(wet, 20000, 28000), rough(Float32Array.from({ length: 999 }, (_, i) => sine(110, 1.5)(i)), 2, 999));
    assert(rough(wet, 12700, 15000) < Math.max(base * 2.5, 0.004), `${name}: ${rough(wet, 12700, 15000)} vs ${base}`);
  }
});

test('rapid random edits stay bounded and fault-free', () => {
  const core = new CircuitCore(FS), r = rng(3), all = Object.values(CIRCUITS).map(prog); core.setProgram(all[0]); const at = {};
  for (let b = 5; b < 1500; b += 1 + Math.floor(r() * 12)) at[b] = (c) => { const x = r(); if (x < 0.7) c.setProgram(all[Math.floor(r() * all.length)]); else if (x < 0.85) c.setOversample([2, 4][Math.floor(r() * 2)]); else c.setProgram(null); };
  const { wet } = run(core, 4, (i) => sine(110, 0.4)(i) + sine(830, 0.2)(i), at);
  for (const v of wet) assert(Math.abs(v) < 10, `output ${v}`); equal(core.stats.faults, 0, 'faults');
});

test('NaN input is contained and playback recovers', () => {
  const core = new CircuitCore(FS); core.setProgram(prog(CIRCUITS['op-amp hard clipper']));
  const { wet } = run(core, 1, (i) => (i === 12000 ? NaN : sine(220, 0.2)(i)));
  for (const v of wet) assert(Number.isFinite(v), 'non-finite output'); assert(core.stats.faults > 0 && !core.halted); assert(tone(wet, 220, FS, 38400) > 0.05, 'recovers');
});

test('bypass equals a pickup into 1 MΩ', () => {
  const p = prog('IN a source=pickup|OUT a'), core = new CircuitCore(FS); core.setProgram(p); core.setDry(p);
  const { wet, dry } = run(core, 0.3, sine(700, 0.2)); for (let i = 5000; i < wet.length; i++) near(wet[i], dry[i], 1e-7);
});

test('a low-impedance input loads the pickup', () => {
  const level = (r, f) => { const c = new CircuitCore(FS); c.setProgram(prog(`IN a source=pickup|R1 a 0 ${r}|OUT a`)); return db(tone(run(c, 0.4, sine(f, 0.2)).wet, f, FS, 9600) / 0.2); };
  const loss = level('1M', 4000) - level('10k', 4000), low = level('1M', 100) - level('10k', 100); assert(loss > 15 && low < 6, `${loss} ${low}`);
  return `10 kΩ load: −${loss.toFixed(0)} dB at 4 kHz, −${low.toFixed(1)} dB at 100 Hz`;
});

test('guitar: tuning is within 3 cents on every string', () => {
  const open = [82.407, 110, 146.832, 195.998, 246.942, 329.628]; let worst = 0;
  for (let s = 0; s < 6; s++) for (const fret of [0, 12]) {
    const x = renderGuitar({ beats: 4, peak: 0.2, notes: [[0, s, fret, 0.8, 4]] }, { sampleRate: FS, tempo: 60 }), f0 = open[s] * 2 ** (fret / 12);
    let best = 0, cents = 0;
    for (let c = -20; c <= 20; c += 0.5) { const f = f0 * 2 ** (c / 1200); let re = 0, im = 0; for (let i = 0; i < 96000; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / 96000), p = 2 * Math.PI * f * i / FS; re += w * x[4800 + i] * Math.cos(p); im += w * x[4800 + i] * Math.sin(p); } const m = Math.hypot(re, im); if (m > best) { best = m; cents = c; } }
    worst = Math.max(worst, Math.abs(cents)); assert(Math.abs(cents) <= 3, `string ${s} fret ${fret}: ${cents} cents`);
  }
  return `worst ${worst} cents`;
});

test('guitar: every pattern is repeatable, seamless and calibrated', () => {
  const notes = [];
  for (const [id, p] of Object.entries(PATTERNS)) {
    const t0 = performance.now(), a = renderGuitar(p, { sampleRate: FS }), ms = performance.now() - t0, b = renderGuitar(p, { sampleRate: FS });
    assert(a.every((v, i) => v === b[i] && Number.isFinite(v)), `${id} differs between renders`); near(a.reduce((m, v) => Math.max(m, Math.abs(v)), 0), p.peak, 1e-6, `${id} peak`);
    // One more pass must sound the same: then the end of the loop leads into its start exactly.
    const c = renderGuitar(p, { sampleRate: FS, passes: 3 }); let diff = 0; for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i] - c[i])); assert(diff < p.peak * 2e-3, `${id} loop differs by ${diff / p.peak}`);
    notes.push(`${id} ${ms.toFixed(0)} ms`);
  }
  return notes.join(', ');
});

test('guitar: decays naturally and harder picking is brighter', () => {
  const note = (v) => renderGuitar({ beats: 4, peak: 0.2, notes: [[0, 1, 0, v, 4]] }, { sampleRate: FS, tempo: 60 });
  const rms = (x, a, b) => Math.sqrt(x.subarray(a * FS, b * FS).reduce((s, v) => s + v * v, 0) / ((b - a) * FS)), x = note(0.8);
  const drop = db(rms(x, 0.1, 0.4) / rms(x, 2.5, 2.8)); assert(drop > 8 && drop < 45, `decay ${drop} dB`);
  const bright = (y) => rms(y.map((v, i) => (i ? v - y[i - 1] : 0)), 0, 0.3) / rms(y, 0, 0.3), ratio = bright(note(1)) / bright(note(0.2)); assert(ratio > 1.4, `brightness ratio ${ratio}`);
  return `falls ${drop.toFixed(0)} dB in 2.4 s, brightness ratio ${ratio.toFixed(1)}`;
});
