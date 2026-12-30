// Reference solver for tests: full nodal equations, Newton on every unknown,
// no reduction and no shared matrix code. Slow on purpose.

function gauss(A, b) {
  const n = b.length;
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let r = k + 1; r < n; r++) if (Math.abs(A[r][k]) > Math.abs(A[p][k])) p = r;
    [A[k], A[p]] = [A[p], A[k]]; [b[k], b[p]] = [b[p], b[k]];
    for (let r = k + 1; r < n; r++) {
      const f = A[r][k] / A[k][k];
      if (f) { for (let c = k; c < n; c++) A[r][c] -= f * A[k][c]; b[r] -= f * b[k]; }
    }
  }
  for (let k = n - 1; k >= 0; k--) { for (let c = k + 1; c < n; c++) b[k] -= A[k][c] * b[c]; b[k] /= A[k][k]; }
  return b;
}

export function referenceRun(program, input, sampleRate) {
  const T = 1 / sampleRate, { prims, junctions, values, nodeCount } = program;
  const branches = prims.filter((q) => q.k === 'V' || q.k === 'U').length, size = nodeCount + branches;
  // Row and column 0 are ground, forced to zero volts.
  let y = new Array(size).fill(0);
  for (let i = 0; i < nodeCount; i++) y[i] = program.nodeDc[i];
  let k = 0;
  const mem = prims.map((q) => {
    if (q.k === 'C') return { v: y[q.a] - y[q.b], i: 0, k: k++ };
    if (q.k === 'L') return { v: 0, i: program.stateDc[k++] };
    return null;
  });
  const guess = Array.from(program.junctionDc), out = new Float64Array(input.length);
  for (let t = 0; t < input.length; t++) {
    for (let it = 0; it < 200; it++) {
      const A = Array.from({ length: size }, () => new Array(size).fill(0)), b = new Array(size).fill(0);
      const g2 = (a, c, g) => { A[a][a] += g; A[c][c] += g; A[a][c] -= g; A[c][a] -= g; };
      const src = (a, c, i) => { b[a] -= i; b[c] += i; }; // i flows a -> c inside the part
      for (let i = 1; i < nodeCount; i++) A[i][i] += 1e-12;
      let br = nodeCount;
      prims.forEach((q, i) => {
        const v = values[i], m = mem[i];
        if (q.k === 'R') g2(q.a, q.b, 1 / v);
        else if (q.k === 'G') { A[q.a][q.c] += v; A[q.a][q.d] -= v; A[q.b][q.c] -= v; A[q.b][q.d] += v; }
        else if (q.k === 'C') { const g = v / (q.theta * T); g2(q.a, q.b, g); src(q.a, q.b, -g * m.v - (1 - q.theta) / q.theta * m.i); }
        else if (q.k === 'L') { const g = T / (2 * v); g2(q.a, q.b, g); src(q.a, q.b, g * m.v + m.i); }
        else { A[q.a][br] += 1; A[q.b][br] -= 1; A[br][q.a] += 1; A[br][q.b] -= 1; A[br][br] -= q.rs; b[br] = q.k === 'U' ? input[t] : v; br++; }
      });
      junctions.forEach((q, j) => {
        const e = Math.exp(Math.min(guess[j] / q.nvt, 80)), i0 = q.is * (e - 1), g = q.is * e / q.nvt;
        // i = i0 + g*(Vc - Vd - offset - guess)
        A[q.a][q.c] += g; A[q.a][q.d] -= g; A[q.b][q.c] -= g; A[q.b][q.d] += g;
        src(q.a, q.b, i0 - g * (guess[j] + q.offset));
      });
      A[0].fill(0); A[0][0] = 1; b[0] = 0;
      y = gauss(A, b);
      let worst = 0;
      junctions.forEach((q, j) => {
        let d = y[q.c] - y[q.d] - q.offset - guess[j];
        worst = Math.max(worst, Math.abs(d));
        // Simple bounded step, deliberately different from the fast solver.
        const lim = 3 * q.nvt; if (guess[j] + d > 0) d = Math.max(-lim, Math.min(lim, d));
        guess[j] += d;
      });
      if (worst < 1e-9) break;
    }
    prims.forEach((q, i) => {
      const m = mem[i]; if (!m) return;
      const v = y[q.a] - y[q.b], val = values[i];
      if (q.k === 'C') m.i = val / (q.theta * T) * (v - m.v) - (1 - q.theta) / q.theta * m.i;
      else m.i += T / (2 * val) * (v + m.v);
      m.v = v;
    });
    out[t] = y[program.outputs[0]];
  }
  return out;
}
