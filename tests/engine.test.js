import { test, assert, near, equal, db, tone, rng } from './harness.js';
import { parseNetlist } from '../simulation/text-netlist.js';
import { compile, validate } from '../simulation/compile.js';
import { Solver } from '../simulation/solver.js';
import { referenceRun } from '../simulation/reference.js';
import { parseValue, formatValue } from '../simulation/units.js';
import { OPA, CIRCUITS } from './circuits.js';
import { DIODES, VT } from '../simulation/models.js';

const FS = 192000;
const build = (text) => { const r = compile(parseNetlist(text)); if (!r.program) throw new Error(r.issues.map((i) => i.message).join(' ')); return r.program; };
const drive = (prog, input, fs = FS) => { const s = new Solver(prog, fs), out = new Float64Array(input.length); s.process(input, out, input.length); out.solver = s; return out; };
const sine = (f, a, n, fs = FS) => Float64Array.from({ length: n }, (_, i) => a * Math.sin(2 * Math.PI * f * i / fs));
const LOAD = 'OUT b load=1e15';
/** Steady-state gain at f. */
const gain = (prog, f, fs = FS, amp = 1, settle = 0.03) => {
  const start = Math.round(settle * fs), n = start + Math.round(fs * Math.max(0.02, 12 / f));
  return tone(drive(prog, sine(f, amp, n, fs), fs), f, fs, start) / amp;
};

test('units: engineering notation', () => {
  for (const [t, v] of [['470', 470], ['4.7k', 4700], ['100k', 1e5], ['1M', 1e6], ['47n', 47e-9], ['10u', 1e-5], ['220p', 220e-12], ['4k7', 4700], ['10 µF', 1e-5], ['2.2 kΩ', 2200], ['1meg', 1e6]]) near(parseValue(t), v, v * 1e-9, t);
  assert(Number.isNaN(parseValue('abc')) && Number.isNaN(parseValue('')) && Number.isNaN(parseValue('4.7q')));
  equal(formatValue(4700, 'Ω'), '4.7 kΩ'); equal(formatValue(47e-9, 'F'), '47 nF'); equal(formatValue(1e6, 'Ω'), '1 MΩ'); equal(formatValue(999.9999, 'Ω'), '1 kΩ');
});

test('direct wire passes the signal unchanged', () => {
  const out = drive(build('IN a|OUT a'), sine(440, 1, 1000));
  sine(440, 1, 1000).forEach((v, i) => near(out[i], v, 1e-12));
});

test('equal divider gives half the input', () => {
  const out = drive(build(`IN a|R1 a b 10k|R2 b 0 10k|${LOAD}`), sine(440, 1, 2000));
  sine(440, 1, 2000).forEach((v, i) => near(out[i], v / 2, 1e-7)); // GMIN itself contributes 5e-9
});

// Trapezoidal integration maps analog frequency f to tan(pi f/fs)*fs/pi.
const warp = (f, fs) => Math.tan(Math.PI * f / fs) * fs / Math.PI;
const FREQS = [20, 100, 500, 1591.55, 5000, 10000];
for (const fs of [48000, 192000]) {
  test(`RC low-pass matches prediction at ${fs} Hz`, () => {
    const p = build(`IN a|R1 a b 10k|C1 b 0 10n|${LOAD}`), fc = 1 / (2 * Math.PI * 1e-4);
    for (const f of FREQS) near(db(gain(p, f, fs)), db(1 / Math.hypot(1, warp(f, fs) / fc)), 0.05, `${f} Hz dB`);
    return `${db(gain(p, fc, fs)).toFixed(3)} dB at ${fc.toFixed(1)} Hz`;
  });
  test(`RC high-pass matches prediction at ${fs} Hz`, () => {
    const p = build(`IN a|C1 a b 10n|R1 b 0 10k|${LOAD}`), fc = 1 / (2 * Math.PI * 1e-4);
    for (const f of FREQS) { const r = warp(f, fs) / fc; near(db(gain(p, f, fs)), db(r / Math.hypot(1, r)), 0.05, `${f} Hz dB`); }
  });
}

test('capacitor charges and discharges exponentially', () => {
  const p = build(`IN a|R1 a b 10k|C1 b 0 100n|${LOAD}`), n = 1000, tau = 1e-3 * FS;
  const out = drive(p, Float64Array.from({ length: 2 * n }, (_, i) => (i < n ? 1 : 0)));
  // The step is a half-sample ramp under trapezoidal integration.
  for (let i = 5; i < n; i += 50) near(out[i], 1 - Math.exp(-(i + 0.5) / tau), 1e-3, `charge ${i}`);
  for (let i = 5; i < n; i += 50) near(out[n + i], out[n - 1] * Math.exp(-(i + 0.5) / tau), 1e-3, `discharge ${i}`);
});

test('diode clipper matches bisection for every diode model', () => {
  let worst = 0;
  for (const [name, d] of Object.entries(DIODES)) {
    const p = build(`IN a|R1 a b 2.2k|D1 b 0 ${name.replace(' ', '_')}|${LOAD}`);
    for (const vin of [-3, -0.2, 0.1, 0.4, 0.7, 1.5, 4]) {
      const out = drive(p, new Float64Array(8).fill(vin))[7];
      let lo = -5, hi = 5; // junction voltage v: (vin - v - i*rs)/2200 = i(v)
      for (let k = 0; k < 100; k++) { const v = (lo + hi) / 2, i = d.is * (Math.exp(v / (d.n * VT)) - 1); if (vin - v - i * (2200 + d.rs) > 0) lo = v; else hi = v; }
      const i = d.is * (Math.exp(lo / (d.n * VT)) - 1), exact = lo + i * d.rs;
      worst = Math.max(worst, Math.abs(out - exact) / Math.abs(exact));
      near(out, exact, Math.abs(exact) * 1e-3, `${name} at ${vin} V`);
    }
  }
  return `worst relative error ${worst.toExponential(1)}`;
});

test('LED clips louder than silicon, silicon louder than germanium', () => {
  const peak = (m) => Math.max(...drive(build(`IN a|R1 a b 2.2k|D1 b 0 ${m}|D2 0 b ${m}|${LOAD}`), sine(440, 4, 2000)));
  const [ge, si, led] = ['1N34A', '1N4148', 'LED_red'].map(peak);
  assert(led > si * 1.5 && si > ge * 1.3, `${ge} ${si} ${led}`);
  return [ge, si, led].map((v) => v.toFixed(2) + ' V').join(' < ');
});

test('symmetric clipping makes odd harmonics, asymmetric makes even', () => {
  const run = (t) => { const o = drive(build(`IN a|R1 a b 2.2k|${t}|${LOAD}`), sine(500, 2, 19200)); return [1, 2, 3, 5].map((h) => tone(o, 500 * h, FS, 3840)); };
  const s = run('D1 b 0|D2 0 b'); assert(s[1] / s[0] < 1e-5 && s[2] / s[0] > 0.1 && s[3] / s[0] > 0.02, s.join());
  const a = run('D1 b 0'); assert(a[1] / a[0] > 0.1, a.join());
});

test('op-amp gain matches theory', () => {
  const buf = build(`${OPA}|IN i|C1 i p 1u|R1 p ref 1M|U1 p o o vcc 0|C2 o b 10u|${LOAD.replace('1e15', '100k')}`);
  near(db(gain(buf, 1000, FS, 0.5, 0.05)), 0, 0.1, 'buffer dB');
  const amp = build(`${OPA}|IN i|C1 i p 1u|R1 p ref 1M|U1 p m o vcc 0|R2 o m 100k|R3 m ref 10k|C2 o b 10u|OUT b load=100k`);
  // Finite open-loop gain: A = A0/(1 + jf/fp), closed loop 11/(1 + 11/A).
  for (const f of [100, 1000, 10000]) near(db(gain(amp, f, FS, 0.05, 0.1)), db(11 / Math.hypot(1, 11 * f / 3e6)), 0.1, `gain at ${f}`);
  const inv = build(`V1 p 0 12|V2 0 n 12|IN i|R1 i m 10k|R2 m b 47k|U1 0 m b p n|${LOAD}`);
  near(gain(inv, 1000, FS, 0.5), 4.7, 0.05, 'inverting gain');
});

test('op-amp output stays inside its supply rails and recovers', () => {
  const p = build('V1 vcc 0 9|V2 ref 0 4.5|IN i|C1 i p 1u|R1 p ref 1M|U1 p m b vcc 0|R2 b m 1M|R3 m ref 1k|OUT b load=1M');
  const out = drive(p, sine(440, 1, 8000)); const hi = Math.max(...out), lo = Math.min(...out);
  assert(hi < 9 && lo > 0 && hi > 7 && lo < 2, `${lo} to ${hi}`);
  equal(out.solver.failures, 0, 'Newton failures');
  return `${lo.toFixed(2)} V to ${hi.toFixed(2)} V on a 9 V supply`;
});

const pluck = (n) => Float64Array.from({ length: n }, (_, i) => 0.3 * Math.exp(-i / 9000) * (Math.sin(2 * Math.PI * 110 * i / FS) + 0.6 * Math.sin(2 * Math.PI * 331 * i / FS) + 0.3 * Math.sin(2 * Math.PI * 1470 * i / FS)));

for (const [name, text] of Object.entries(CIRCUITS)) {
  test(`fast solver equals reference solver: ${name}`, () => {
    const p = build(text), x = pluck(1500), a = drive(p, x), r = referenceRun(p, x, FS);
    let e = 0, s = 0; for (let i = 0; i < x.length; i++) { e += (a[i] - r[i]) ** 2; s += r[i] ** 2; }
    const err = Math.sqrt(e / s); assert(err < 1e-3, `relative RMS error ${err}`);
    equal(a.solver.failures, 0, 'Newton failures');
    return `error ${err.toExponential(1)}, ${(a.solver.jn.iterations / x.length).toFixed(1)} iterations per sample`;
  });
}

test('circuits start at rest without a thump', () => {
  for (const [name, text] of Object.entries(CIRCUITS)) { const o = drive(build(text), new Float64Array(4800)); near(Math.max(...o.map(Math.abs)), Math.abs(o[0]), 1e-4, name); }
});

test('44.1, 48 and 96 kHz agree at 4x oversampling', () => {
  const lin = build(CIRCUITS['RC low-pass']), clip = build(CIRCUITS['op-amp hard clipper']);
  for (const f of [200, 1000, 4000]) {
    const l = [44100, 48000, 96000].map((fs) => db(gain(lin, f, fs * 4))); near(Math.max(...l) - Math.min(...l), 0, 0.05, `linear ${f}`);
    const c = [44100, 48000, 96000].map((fs) => db(gain(clip, f, fs * 4, 0.2, 0.1))); near(Math.max(...c) - Math.min(...c), 0, 0.1, `clipper ${f}`);
  }
});

test('value change keeps capacitor voltage continuous', () => {
  const p = build('IN a|R1 a b 10k|C1 b 0 100n|OUT b'), s = new Solver(p, FS), x = new Float64Array(500).fill(1), o = new Float64Array(500);
  s.process(x, o, 500); const before = o[499], v = Float64Array.from(s.values);
  v[p.prims.findIndex((q) => q.k === 'C')] = 10e-9; s.setValues(v); s.process(x, o, 500);
  assert(Math.abs(o[0] - before) < 0.01, `${before} -> ${o[0]}`); assert(o[499] > 0.9);
});

test('validation explains broken circuits', () => {
  const code = (t) => validate(parseNetlist(t)).issues.map((i) => i.code);
  assert(code('R1 a 0 1k').includes('no-input')); assert(code('IN a|R1 a 0 1k').includes('no-output'));
  assert(code('IN a|R1 a 0 1k|OUT b').includes('unwired'));
  assert(code('IN a|V1 a 0 9|OUT a').includes('source-loop')); assert(code('IN a|OUT a|V1 c 0 9|V2 c 0 5').includes('source-loop'));
  assert(code('IN a|OUT a|V1 c c 9|R1 c 0 1').includes('short'));
  assert(code('IN a|R1 a b 0|OUT b').includes('bad-value'));
  assert(code('IN a|OUT a|R1 a c 1k|R2 x y 1k').includes('idle'));
  assert(code('IN a|R1 a b 1k|U1 b o o p 0|OUT o').includes('no-supply'));
  for (const good of ['IN a|OUT a', 'IN a|C1 a b 1n|OUT b', 'IN a|D1 a b|OUT b', 'IN a|R1 a b 1k|OUT b|R3 b c 1k']) assert(validate(parseNetlist(good)).ok, good);
});

test('loose parts do not change the compiled circuit', () => {
  equal(build('IN a|R1 a b 1k|C1 b 0 1n|OUT b|R2 b c 1k|C2 c d 1n').key, build('IN a|R1 a b 1k|C1 b 0 1n|OUT b').key);
});

for (const seed of [7, 8]) test(`200 random circuits never crash or diverge, set ${seed - 6}`, () => {
  const r = rng(seed), pick = (a) => a[Math.floor(r() * a.length)], input = sine(330, 2, 600);
  let ran = 0, fails = 0, recovered = 0, samples = 0;
  for (let c = 0; c < 200; c++) {
    const node = () => pick(['i', 'o', 'n1', 'n2', 'n3', 'n4', '0', 'vcc', 'ref']), log = (a, b) => (a * Math.pow(b / a, r())).toExponential(2);
    const lines = ['IN i source=' + pick(['ideal', 'pickup']), 'OUT o', 'V1 vcc 0 9', 'V2 ref 0 4.5'];
    const count = 4 + Math.floor(r() * 12);
    for (let k = 0; k < count; k++) lines.push(pick([
      () => `R${k} ${node()} ${node()} ${log(1, 1e7)}`, () => `R${k} ${node()} ${node()} ${log(100, 1e6)}`, () => `C${k} ${node()} ${node()} ${log(1e-12, 1e-4)}`,
      () => `D${k} ${node()} ${node()} ${pick(['1N4148', '1N34A', 'LED_red'])}`, () => `POT${k} ${node()} ${node()} ${node()} ${log(1e3, 1e6)} pos=${r()}`,
      () => `U${k} ${node()} ${node()} ${pick(['o', 'n1', 'n2'])} vcc 0`])());
    const { program } = compile(parseNetlist(lines.join('|'))); if (!program) continue;
    const o = drive(program, input); ran++; fails += o.solver.failures; recovered += o.solver.jn.recoveries; samples += input.length;
    for (const v of o) if (!(Math.abs(v) < 100)) throw new Error(`output ${v}, ${o.solver.failures} failures, in ${lines.join('|')}`);
  }
  assert(ran > 100, `only ${ran} solvable`); assert(fails / samples < 0.002, `${fails} of ${samples} samples unconverged`);
  return `${ran} solvable, ${fails} of ${samples} samples unconverged, ${recovered} recovered`;
});
