// Real-time circuit solver (nodal DK method).
//
// Modified nodal analysis gives S*y = rhs, where y holds node voltages and
// source currents. Reactive parts become companion models:
//
//   capacitor  i = G*v - s,  G = C/(theta*T),  s' = (G/theta)*v - ((1-theta)/theta)*s
//   inductor   i = G*v - s,  G = T/(2L),       s' = -2G*v + s
//
// theta = 0.5 is trapezoidal, 1 is backward Euler. S changes only when a part
// value changes, so S is factored then and the system is projected onto the
// few quantities needed for each sample (x = states s, u = input, i = junction currents):
//
//   v  = Pc x + Qc u + cc + Kc i(v)     junction voltages, solved by Newton
//   x' = A  x + B  u + ca + C  i
//   y  = Py x + Qy u + cy + Ky i        output voltage
import { luFactor, luSolve, solveInPlace } from './matrix.js';

export const GMIN = 1e-12; // tiny conductance from every node to ground; keeps floating nodes solvable
const EXP_LIMIT = 80;      // the exponential continues as a straight line above this

/** Projects the full MNA system onto states, junctions and outputs. */
export class Reduction {
  constructor(program) {
    this.p = program;
    const { prims, junctions, outputs, nodeCount } = program;
    this.branches = prims.filter((q) => q.k === 'V' || q.k === 'U');
    this.stateIdx = [];
    prims.forEach((q, i) => { if (q.k === 'C' || q.k === 'L') this.stateIdx.push(i); });
    const nodes = nodeCount - 1;
    const n = this.n = nodes + this.branches.length;
    const ns = this.ns = this.stateIdx.length, nj = this.nj = junctions.length, ny = this.ny = outputs.length;
    this.S = new Float64Array(n * n); this.perm = new Int32Array(n);
    this.rhs = new Float64Array(n); this.sol = new Float64Array(n);
    this.G = new Float64Array(ns); this.alpha = new Float64Array(ns); this.beta = new Float64Array(ns);
    this.Pc = new Float64Array(nj * ns); this.Qc = new Float64Array(nj); this.cc = new Float64Array(nj); this.Kc = new Float64Array(nj * nj);
    this.Ps = new Float64Array(ns * ns); this.Qs = new Float64Array(ns); this.cs = new Float64Array(ns); this.Ks = new Float64Array(ns * nj);
    this.Py = new Float64Array(ny * ns); this.Qy = new Float64Array(ny); this.cy = new Float64Array(ny); this.Ky = new Float64Array(ny * nj);
  }

  add(r, c, v) { if (r > 0 && c > 0) this.S[(r - 1) * this.n + c - 1] += v; }
  conduct(a, b, g) { this.add(a, a, g); this.add(b, b, g); this.add(a, b, -g); this.add(b, a, -g); }
  inject(node, v) { if (node > 0) this.rhs[node - 1] += v; }
  at(node) { return node > 0 ? this.sol[node - 1] : 0; }

  /** T = sample period in seconds, or 0 for DC (capacitors open, inductors shorted). */
  compute(values, T) {
    const { prims, junctions, nodeCount } = this.p, { n, ns, nj } = this;
    const nodes = nodeCount - 1;
    this.S.fill(0);
    for (let i = 1; i <= nodes; i++) this.add(i, i, GMIN);
    let br = nodes + 1, k = 0;
    for (let i = 0; i < prims.length; i++) {
      const q = prims[i], v = values[i];
      switch (q.k) {
        case 'R': this.conduct(q.a, q.b, 1 / v); break;
        case 'G': this.add(q.a, q.c, v); this.add(q.a, q.d, -v); this.add(q.b, q.c, -v); this.add(q.b, q.d, v); break;
        case 'C': {
          const g = T ? v / (q.theta * T) : 0;
          this.G[k] = g; this.alpha[k] = g / q.theta; this.beta[k] = -(1 - q.theta) / q.theta;
          this.conduct(q.a, q.b, g); k++; break;
        }
        case 'L': {
          const g = T ? T / (2 * v) : 1e4;
          this.G[k] = g; this.alpha[k] = -2 * g; this.beta[k] = 1;
          this.conduct(q.a, q.b, g); k++; break;
        }
        default: // V or U: Va - Vb - rs*i = E, with i flowing a -> b through the source
          this.add(q.a, br, 1); this.add(q.b, br, -1); this.add(br, q.a, 1); this.add(br, q.b, -1); this.add(br, br, -q.rs); br++;
      }
    }
    if (!luFactor(this.S, n, this.perm)) return false;

    for (let j = 0; j < ns; j++) {
      const q = prims[this.stateIdx[j]];
      this.rhs.fill(0); this.inject(q.a, 1); this.inject(q.b, -1);
      this.project(this.Pc, this.Ps, this.Py, j, ns);
    }
    for (let j = 0; j < nj; j++) {
      const q = junctions[j];
      this.rhs.fill(0); this.inject(q.a, -1); this.inject(q.b, 1);
      this.project(this.Kc, this.Ks, this.Ky, j, nj);
    }
    this.rhs.fill(0); br = nodes + 1;
    for (const q of this.branches) { if (q.k === 'U') this.rhs[br - 1] = 1; br++; }
    this.project(this.Qc, this.Qs, this.Qy, 0, 1);
    this.rhs.fill(0); br = nodes + 1;
    for (let i = 0; i < prims.length; i++) if (prims[i].k === 'V' || prims[i].k === 'U') { this.rhs[br - 1] = values[i]; br++; }
    this.project(this.cc, this.cs, this.cy, 0, 1);
    for (let j = 0; j < nj; j++) this.cc[j] -= junctions[j].offset;
    return true;
  }

  /** Solve for the current rhs and store one column of each projected matrix. */
  project(toJ, toS, toY, col, stride) {
    luSolve(this.S, this.n, this.perm, this.rhs, this.sol);
    const { prims, junctions, outputs } = this.p;
    for (let r = 0; r < this.nj; r++) toJ[r * stride + col] = this.at(junctions[r].c) - this.at(junctions[r].d);
    for (let r = 0; r < this.ns; r++) { const q = prims[this.stateIdx[r]]; toS[r * stride + col] = this.at(q.a) - this.at(q.b); }
    for (let r = 0; r < this.ny; r++) toY[r * stride + col] = this.at(outputs[r]);
  }
}

/** Newton solver for v = q + K*i(v). Junction-voltage limiting follows SPICE's pnjlim. */
export class Junctions {
  constructor(list) {
    const n = this.n = list.length;
    this.is = Float64Array.from(list, (j) => j.is);
    this.nvt = Float64Array.from(list, (j) => j.nvt);
    this.vcrit = Float64Array.from(list, (j) => j.nvt * Math.log(j.nvt / (Math.SQRT2 * j.is)));
    this.slew = Float64Array.from(list, (j) => j.slew || 0);
    this.v = new Float64Array(n); this.i = new Float64Array(n); this.g = new Float64Array(n);
    this.q = new Float64Array(n); this.J = new Float64Array(n * n); this.dv = new Float64Array(n);
    this.kmax = new Float64Array(n); this.active = new Int32Array(n); this.rhs = new Float64Array(n);
    // Last good solution, for recovery.
    this.v0 = new Float64Array(n); this.i0 = new Float64Array(n); this.q0 = new Float64Array(n); this.q1 = new Float64Array(n);
    this.iterations = 0; this.recoveries = 0;
  }

  /** Call whenever K changes. */
  prepare(K) {
    const { n } = this;
    for (let c = 0; c < n; c++) { let m = 0; for (let r = 0; r < n; r++) m = Math.max(m, Math.abs(K[r * n + c])); this.kmax[c] = m; }
  }

  /** Real-time entry point: solve for this.q, always leaving finite currents in this.i. */
  step(K, maxIter) {
    const { v, i, q, v0, i0, q0, q1, n } = this;
    let ok = this.solve(K, maxIter);
    if (!ok) {
      this.recoveries++;
      v.set(v0);
      ok = this.solve(K, 80, 0.75);
      if (!ok) {
        // Walk from the last good solution to the new one in small steps.
        v.set(v0); q1.set(q); ok = true;
        for (let k = 1; k <= 4 && ok; k++) {
          for (let j = 0; j < n; j++) q[j] = q0[j] + (q1[j] - q0[j]) * k / 4;
          ok = this.solve(K, 80, 0.75);
        }
        q.set(q1);
      }
    }
    if (ok) { for (let j = 0; j < n; j++) { v0[j] = v[j]; i0[j] = i[j]; q0[j] = q[j]; } }
    else { v.set(v0); i.set(i0); } // hold the previous currents for one sample
    return ok;
  }

  /**
   * Uses this.q and warm-starts from this.v. Leaves currents in this.i.
   * With slewDecay > 0, op-amp output nodes get a fading pseudo-capacitance.
   * Comparators and other positive-feedback circuits have an unstable solution
   * that plain Newton chases; this steers towards a stable one, as the real
   * part does while slewing. It alters the path only, never the solution.
   */
  solve(K, maxIter, slewDecay = 0) {
    let slew = slewDecay > 0 ? 3 : 0;
    const { n, is, nvt, vcrit, v, i, g, q, J, dv, kmax, active, rhs } = this;
    for (let it = 1; it <= maxIter; it++) {
      // Junctions that barely conduct leave the Jacobian column close to the
      // identity. Only the others ("active") need the matrix solve. This changes
      // the convergence path, not the solution.
      let na = 0;
      for (let j = 0; j < n; j++) {
        const a = v[j] / nvt[j];
        let e, de;
        if (a > EXP_LIMIT) { de = Math.exp(EXP_LIMIT); e = de * (1 + a - EXP_LIMIT); } else e = de = Math.exp(a);
        i[j] = is[j] * (e - 1); g[j] = is[j] * de / nvt[j];
        g[j] += slew * this.slew[j];
        if (g[j] * kmax[j] > 1e-6) active[na++] = j;
      }
      // F = v - q - K i,  J = I - K diag(g),  dv = -J^-1 F
      for (let r = 0, m = 0; r < n; r++) {
        let f = q[r] - v[r];
        for (let c = 0; c < n; c++) f += K[m++] * i[c];
        dv[r] = f;
      }
      if (na === 1) { const a = active[0]; rhs[0] = dv[a] / (1 - K[a * n + a] * g[a]); }
      else if (na === 2) {
        const a = active[0], b = active[1];
        const m00 = 1 - K[a * n + a] * g[a], m01 = -K[a * n + b] * g[b], m10 = -K[b * n + a] * g[a], m11 = 1 - K[b * n + b] * g[b];
        const det = m00 * m11 - m01 * m10;
        rhs[0] = (dv[a] * m11 - dv[b] * m01) / det; rhs[1] = (dv[b] * m00 - dv[a] * m10) / det;
      } else if (na) {
        for (let r = 0, m = 0; r < na; r++) {
          const row = active[r] * n;
          for (let c = 0; c < na; c++) { const j = active[c]; J[m++] = (r === c ? 1 : 0) - K[row + j] * g[j]; }
          rhs[r] = dv[active[r]];
        }
        if (!solveInPlace(J, rhs, na)) { this.iterations += it; return false; }
      }
      if (na < n) for (let c = 0; c < na; c++) { const j = active[c], w = g[j] * rhs[c]; for (let r = 0; r < n; r++) dv[r] += K[r * n + j] * w; }
      for (let c = 0; c < na; c++) dv[active[c]] = rhs[c];

      let done = true;
      const relax = it > 12 && !slewDecay ? 0.5 : 1;
      if (slew > 0) { done = slew < 1e-3; slew *= slewDecay; if (slew < 1e-9) slew = 0; }
      for (let j = 0; j < n; j++) {
        const old = v[j], w = nvt[j], d = dv[j];
        let next = old + d;
        if (next > vcrit[j] && Math.abs(d) > 2 * w) {
          if (old > 0) { const arg = 1 + d / w; next = arg > 0 ? old + w * Math.log(arg) : vcrit[j]; }
          else next = w * Math.log(next / w);
          done = false;
        } else if (!(Math.abs(d) <= 1e-6 + 1e-6 * Math.abs(next))) { done = false; next = old + d * relax; }
        dv[j] = next - old; v[j] = next;
      }
      if (done) {
        // First-order update keeps currents consistent with the final voltages.
        for (let j = 0; j < n; j++) i[j] += g[j] * dv[j];
        this.iterations += it;
        return true;
      }
    }
    this.iterations += maxIter;
    return false;
  }
}

/** Resting voltages with no signal. Returns null if the circuit is singular. */
export function dcOperatingPoint(program) {
  const red = new Reduction(program);
  if (!red.compute(program.values, 0)) return null;
  const jn = new Junctions(program.junctions), { nj, ns, n } = red;
  const load = (scale) => { for (let j = 0; j < nj; j++) { const off = program.junctions[j].offset; jn.q[j] = (red.cc[j] + off) * scale - off; } };
  let converged = true;
  jn.prepare(red.Kc);
  if (nj) {
    load(1); converged = jn.solve(red.Kc, 300);
    if (!converged) { jn.v.fill(0); converged = jn.solve(red.Kc, 600, 0.93); }
    if (!converged) { // ramp the supplies up from zero
      jn.v.fill(0); converged = true;
      for (let s = 0; s <= 50; s++) { load(s / 50); converged = jn.solve(red.Kc, 300, 0.9); }
    }
  }
  const stateV = new Float64Array(ns);
  for (let k = 0; k < ns; k++) {
    let s = red.cs[k];
    for (let j = 0; j < nj; j++) s += red.Ks[k * nj + j] * jn.i[j];
    stateV[k] = s;
  }
  // Inductors are described by current at DC: i = G*v through the 0.1 mOhm stand-in.
  red.stateIdx.forEach((pi, k) => { if (program.prims[pi].k === 'L') stateV[k] *= red.G[k]; });
  // Full node voltages for inspection.
  red.rhs.fill(0);
  let br = program.nodeCount;
  program.prims.forEach((q, i) => { if (q.k === 'V' || q.k === 'U') red.rhs[br++ - 1] = program.values[i]; });
  program.junctions.forEach((q, j) => { red.inject(q.a, -jn.i[j]); red.inject(q.b, jn.i[j]); });
  luSolve(red.S, n, red.perm, red.rhs, red.sol);
  const nodeV = new Float64Array(program.nodeCount);
  for (let i = 1; i < program.nodeCount; i++) nodeV[i] = red.sol[i - 1];
  for (const a of [stateV, nodeV, jn.v]) for (const x of a) if (!Number.isFinite(x)) return null;
  return { stateV, junctionV: jn.v, nodeV, converged };
}

export class Solver {
  constructor(program, sampleRate) {
    this.program = program;
    this.T = 1 / sampleRate;
    this.red = new Reduction(program);
    this.jn = new Junctions(program.junctions);
    const { ns, nj } = this.red;
    this.A = new Float64Array(ns * ns); this.B = new Float64Array(ns); this.ca = new Float64Array(ns); this.C = new Float64Array(ns * nj);
    this.x = new Float64Array(ns); this.xPrev = new Float64Array(ns);
    this.v = new Float64Array(ns); this.i = new Float64Array(ns); // physical state, used across value changes
    this.values = Float64Array.from(program.values);
    this.failures = 0; this.samples = 0; this.maxIter = 30;
    this.ok = this.refactor();
    this.reset();
  }

  refactor() {
    const { red } = this;
    if (!red.compute(this.values, this.T)) return false;
    this.jn.prepare(red.Kc);
    const { ns, nj, alpha, beta, Ps, Qs, cs, Ks } = red;
    for (let r = 0; r < ns; r++) {
      const a = alpha[r];
      for (let c = 0; c < ns; c++) this.A[r * ns + c] = a * Ps[r * ns + c];
      this.A[r * ns + r] += beta[r];
      this.B[r] = a * Qs[r]; this.ca[r] = a * cs[r];
      for (let c = 0; c < nj; c++) this.C[r * nj + c] = a * Ks[r * nj + c];
    }
    return true;
  }

  /** Go to the DC operating point. */
  reset() {
    this.setPhysicalState(this.program.stateDc);
    const { jn } = this;
    jn.v.set(this.program.junctionDc); jn.v0.set(jn.v);
    for (let j = 0; j < jn.n; j++) { jn.i[j] = jn.i0[j] = jn.is[j] * (Math.exp(Math.min(jn.v[j] / jn.nvt[j], EXP_LIMIT)) - 1); }
    for (let j = 0; j < jn.n; j++) { let k = 0; for (let c = 0; c < jn.n; c++) k += this.red.Kc[j * jn.n + c] * jn.i[c]; jn.q0[j] = jn.v[j] - k; }
  }

  /** stateDc holds volts for capacitors and amps for inductors. */
  setPhysicalState(s) {
    const { red } = this, { prims } = this.program;
    for (let k = 0; k < red.ns; k++) {
      const isC = prims[red.stateIdx[k]].k === 'C';
      this.v[k] = isC ? s[k] : 0; this.i[k] = isC ? 0 : s[k];
    }
    this.encode();
  }

  /** Physical v, i from the two most recent companion states. */
  decode() {
    const { red, x, xPrev } = this;
    for (let k = 0; k < red.ns; k++) {
      this.v[k] = (x[k] - red.beta[k] * xPrev[k]) / red.alpha[k];
      this.i[k] = red.G[k] * this.v[k] - xPrev[k];
    }
  }

  /** Companion states from physical v, i. xPrev is chosen so decode() round-trips. */
  encode() {
    const { red } = this;
    for (let k = 0; k < red.ns; k++) {
      this.xPrev[k] = red.G[k] * this.v[k] - this.i[k];
      this.x[k] = red.alpha[k] * this.v[k] + red.beta[k] * this.xPrev[k];
    }
  }

  /** Change part values while capacitor voltages and inductor currents stay continuous. */
  setValues(values) {
    this.decode();
    this.values.set(values);
    const ok = this.refactor();
    this.encode();
    return ok;
  }

  /** Process n samples: volts in, volts out. */
  process(input, output, n) {
    const { red, jn, A, B, ca, C } = this, { ns, nj, Pc, Qc, cc, Kc, Py, Qy, cy, Ky } = red;
    const cur = jn.i, q = jn.q;
    let { x, xPrev } = this;
    for (let t = 0; t < n; t++) {
      const u = input[t];
      if (nj) {
        for (let j = 0, m = 0; j < nj; j++) {
          let s = cc[j] + Qc[j] * u;
          for (let k = 0; k < ns; k++) s += Pc[m++] * x[k];
          q[j] = s;
        }
        if (!jn.step(Kc, this.maxIter)) this.failures++;
      }
      let y = cy[0] + Qy[0] * u;
      for (let k = 0; k < ns; k++) y += Py[k] * x[k];
      for (let j = 0; j < nj; j++) y += Ky[j] * cur[j];
      output[t] = y;
      for (let r = 0, m = 0, c = 0; r < ns; r++) {
        let s = ca[r] + B[r] * u;
        for (let k = 0; k < ns; k++) s += A[m++] * x[k];
        for (let j = 0; j < nj; j++) s += C[c++] * cur[j];
        xPrev[r] = s;
      }
      const t2 = x; x = xPrev; xPrev = t2;
    }
    this.x = x; this.xPrev = xPrev; this.samples += n;
  }
}
