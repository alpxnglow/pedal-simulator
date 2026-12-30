// Runs compiled circuits on audio blocks: oversampling, live value changes,
// crossfades between circuits and fault handling. Free of Web Audio so the
// tests and the worklet share it. All signals here are volts.
import { Solver } from '../simulation/solver.js';
import { Resampler } from './oversample.js';

export const BLOCK = 128;
const SUB = 16;              // base-rate samples between coefficient updates while a value moves
const FADE_SECONDS = 0.03;
const SMOOTH_SECONDS = 0.007; // time constant; a change is about 95% complete after 20 ms

/** Labels each state so stored charge can follow a part into the next circuit. */
function stateKeys(program) {
  const seen = {};
  return program.prims.filter((q) => q.k === 'C' || q.k === 'L').map((q) => { const k = q.id + q.k; seen[k] = (seen[k] || 0) + 1; return k + seen[k]; });
}

class Voice {
  constructor(program, rate) {
    this.program = program; this.solver = new Solver(program, rate);
    this.keys = stateKeys(program);
    this.target = Float64Array.from(program.values); this.now = Float64Array.from(program.values);
    this.moving = false;
    this.last = 0; this.prev = 0; // final two output samples, for smoothing value changes
  }
  setTarget(m) { this.target.set(m.values); this.program.stateDc = m.stateDc; this.program.junctionDc = m.junctionDc; this.moving = true; }
  /** Capacitor volts and inductor amps. */
  state() { const s = this.solver, { red } = s; s.decode(); return Float64Array.from({ length: red.ns }, (_, k) => (this.program.prims[red.stateIdx[k]].k === 'C' ? s.v[k] : s.i[k])); }
  glide(k) {
    const { now, target } = this; let moving = false;
    for (let i = 0; i < now.length; i++) {
      const a = now[i], b = target[i];
      if (a === b) continue;
      const next = a > 0 && b > 0 ? a * Math.pow(b / a, k) : a + (b - a) * k;
      if (Math.abs(next - b) <= 1e-4 * Math.abs(b) + 1e-15) now[i] = b; else { now[i] = next; moving = true; }
    }
    this.moving = moving;
    this.solver.setValues(now);
  }
}

export class CircuitCore {
  constructor(sampleRate, oversample = 4) {
    this.fs = sampleRate;
    this.cur = null; this.next = null; this.pending = null; this.dry = null;
    this.fade = 0; this.faults = 0; this.faultClock = 0; this.halted = false; this.gain = 1;
    this.stats = { failures: 0, faults: 0 };
    this.build(oversample);
  }

  build(os) {
    this.os = os;
    this.up = new Resampler(os, BLOCK, 'up'); this.downWet = new Resampler(os, BLOCK, 'down'); this.downDry = new Resampler(os, BLOCK, 'down');
    this.a = new Float64Array(BLOCK * os); this.b = new Float64Array(BLOCK * os); this.d = new Float64Array(BLOCK * os);
  }

  setOversample(os) {
    if (os === this.os) return;
    const move = (v) => {
      if (!v || !v.solver) return v;
      const n = new Voice(v.program, this.fs * os), s = v.state();
      n.target.set(v.target); n.now.set(v.now); n.moving = v.moving; n.solver.values.set(v.now); n.solver.refactor(); n.solver.setPhysicalState(s); n.solver.jn.v.set(v.solver.jn.v);
      return n;
    };
    this.cur = move(this.cur); this.next = move(this.next); this.dry = move(this.dry);
    this.build(os);
  }

  /** Circuit heard in bypass. null passes the source straight through. */
  setDry(program) { this.dry = program ? new Voice(program, this.fs * this.os) : null; }

  /** null means there is nothing valid to play: fade to silence. */
  setProgram(program) {
    if (this.next || this.pending) { this.pending = { program }; if (this.next) return; }
    this.start(program); this.pending = null;
  }

  start(program) {
    this.halted = false; this.faults = 0;
    const v = program ? new Voice(program, this.fs * this.os) : { silent: true };
    if (program && this.cur && this.cur.solver) {
      // A capacitor keeps its charge if its resting voltage is the same in both
      // circuits. If the bias moved, start from the new resting point, which
      // avoids seconds of drift.
      const old = this.cur, s = old.state(), start = Float64Array.from(program.stateDc);
      v.keys.forEach((k, i) => { const j = old.keys.indexOf(k); if (j >= 0 && Math.abs(old.program.stateDc[j] - program.stateDc[i]) < 0.1) start[i] = s[j]; });
      v.solver.setPhysicalState(start);
    }
    this.next = v; this.fade = 0;
  }

  /** m = { values, stateDc, junctionDc } for the most recently sent program. */
  setValues(m) {
    if (this.pending) { if (this.pending.program) Object.assign(this.pending.program, m); return; }
    const v = this.next || this.cur;
    if (v && v.solver) v.setTarget(m);
  }

  run(voice, input, out, n) {
    if (!voice || voice.silent) { out.fill(0, 0, n * this.os); return; }
    if (!voice.moving) { const m = n * this.os; voice.solver.process(input, out, m); voice.last = out[m - 1]; voice.prev = out[m - 2]; return; }
    const step = SUB * this.os, k = 1 - Math.exp(-SUB / (this.fs * SMOOTH_SECONDS));
    for (let p = 0; p < n * this.os; p += step) {
      const len = Math.min(step, n * this.os - p), moved = voice.moving;
      if (moved) voice.glide(k);
      voice.solver.process(input.subarray(p, p + step), out.subarray(p, p + step), len);
      // Values move in small steps. Spread each resulting jump over the
      // sub-block so a fast pot sweep does not produce zipper noise.
      if (moved) {
        const jump = 2 * voice.last - voice.prev - out[p];
        for (let i = 0; i < len; i++) out[p + i] += jump * (1 - (i + 1) / len);
      }
      voice.last = out[p + len - 1]; voice.prev = out[p + len - 2];
    }
  }

  healthy(voice, out, n) {
    let bad = false;
    for (let i = 0; i < n; i++) if (!(Math.abs(out[i]) < 1e4)) { bad = true; break; }
    if (!bad) return;
    out.fill(0, 0, n); voice.solver.reset(); this.gain = 0;
    this.faults++; this.stats.faults++;
    if (this.faults >= 5) this.halted = true;
  }

  /** input, wet and dry are arrays of n <= 128 samples at the base rate, in volts. */
  process(input, wet, dry, n) {
    const { a, b, os } = this, m = n * os, x = this.up.expand(input, n);
    // One fault is forgiven every two seconds.
    this.faultClock += n; if (this.faultClock > this.fs * 2) { this.faultClock = 0; if (this.faults) this.faults--; }

    if (this.halted) a.fill(0, 0, m);
    else {
      this.run(this.cur, x, a, n); if (this.cur && this.cur.solver) this.healthy(this.cur, a, m);
      if (this.next) {
        this.run(this.next, x, b, n); if (this.next.solver) this.healthy(this.next, b, m);
        const df = 1 / (this.fs * os * FADE_SECONDS); let f = this.fade;
        for (let i = 0; i < m; i++) { f = Math.min(1, f + df); const w = f * f * (3 - 2 * f); a[i] += (b[i] - a[i]) * w; }
        this.fade = f;
        if (f >= 1) { this.cur = this.next; this.next = null; if (this.pending) { const p = this.pending; this.pending = null; this.start(p.program); } }
      }
      if (this.gain < 1) { const dg = 1 / (this.fs * os * 0.05); for (let i = 0; i < m; i++) { this.gain = Math.min(1, this.gain + dg); a[i] *= this.gain; } }
    }
    if (this.dry) { this.run(this.dry, x, this.d, n); this.downDry.reduce(this.d, dry, n); } else this.downDry.reduce(x, dry, n);
    this.downWet.reduce(a, wet, n);
    if (this.cur && this.cur.solver) { this.stats.failures += this.cur.solver.failures; this.cur.solver.failures = 0; }
  }
}
