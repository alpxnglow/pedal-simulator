// 2x half-band FIR stages. Every other coefficient is zero, so a filter of
// 4m-1 taps costs 2m multiplies. Cascade stages for 4x and 8x.

function halfband(m) {
  // Kaiser-windowed sinc, beta 8 (about 80 dB stop-band). Returns the 2m non-zero side taps.
  const N = 4 * m - 1, c = 2 * m - 1, beta = 8;
  const i0 = (x) => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; };
  const taps = new Float64Array(2 * m); let sum = 0;
  for (let q = 0; q < 2 * m; q++) {
    const d = 2 * q - c;
    taps[q] = Math.sin(Math.PI * d / 2) / (Math.PI * d) * i0(beta * Math.sqrt(1 - (d / ((N + 1) / 2)) ** 2)) / i0(beta);
    sum += taps[q];
  }
  for (let q = 0; q < 2 * m; q++) taps[q] *= 0.5 / sum; // unity gain at DC
  return taps;
}

class Upsample2 {
  constructor(m, max) { this.m = m; this.t = halfband(m).map((v) => 2 * v); this.h = 2 * m; this.buf = new Float64Array(this.h + max); }
  process(x, y, n) {
    const { buf, h, t, m } = this;
    for (let i = 0; i < n; i++) buf[h + i] = x[i];
    for (let i = 0; i < n; i++) {
      let s = 0; const p = h + i;
      for (let q = 0; q < m; q++) s += t[q] * (buf[p - q] + buf[p - h + 1 + q]);
      y[2 * i] = s; y[2 * i + 1] = buf[p - m + 1];
    }
    buf.copyWithin(0, n, n + h);
  }
}

class Downsample2 {
  constructor(m, max) { this.m = m; this.t = halfband(m); this.h = 2 * m; this.even = new Float64Array(this.h + max); this.odd = new Float64Array(this.h + max); }
  /** x holds 2n samples, y receives n. */
  process(x, y, n) {
    const { even, odd, h, t, m } = this;
    for (let i = 0; i < n; i++) { even[h + i] = x[2 * i]; odd[h + i] = x[2 * i + 1]; }
    for (let i = 0; i < n; i++) {
      let s = 0; const p = h + i;
      for (let q = 0; q < m; q++) s += t[q] * (odd[p - q] + odd[p - h + 1 + q]);
      y[i] = s + 0.5 * even[p - m + 1];
    }
    even.copyWithin(0, n, n + h); odd.copyWithin(0, n, n + h);
  }
}

const TAPS = [16, 6, 4]; // the stage nearest the audio rate needs the steepest filter

export class Resampler {
  /** factor 1, 2, 4 or 8; max = largest block at the base rate. */
  constructor(factor, max, Stage) {
    this.up = Stage === 'up'; this.stages = []; this.bufs = [];
    for (let f = 1, k = 0; f < factor; f *= 2, k++) {
      this.stages.push(new (this.up ? Upsample2 : Downsample2)(TAPS[k], max * f));
      this.bufs.push(new Float64Array(max * f * 2));
    }
  }
  /** Up: n base samples in. Returns the high-rate buffer. */
  expand(x, n) { let cur = x; this.stages.forEach((s, k) => { s.process(cur, this.bufs[k], n << k); cur = this.bufs[k]; }); return cur; }
  /** Down: writes n base samples into y. */
  reduce(x, y, n) {
    if (!this.stages.length) { for (let i = 0; i < n; i++) y[i] = x[i]; return; }
    let cur = x;
    for (let k = this.stages.length - 1; k >= 0; k--) { const out = k ? this.bufs[k - 1] : y; this.stages[k].process(cur, out, n << k); cur = out; }
  }
}
