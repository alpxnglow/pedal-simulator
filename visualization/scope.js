// Oscilloscope: input and output voltage on one shared scale.
import { INK, prepare, pointer } from './plot.js';
import { formatValue } from '../simulation/units.js';

const L = 54, B = 16;
export class Scope {
  constructor(canvas, readout) { this.canvas = canvas; this.readout = readout; this.p = pointer(canvas); this.range = 0.5; this.quiet = 0; this.spanMs = 20; }

  /** data = [input..., output...] in volts, or null when stopped. */
  draw(data, fs) {
    const { g, w, h } = prepare(this.canvas), H = h - B, W = w - L, mid = H / 2;
    const n = data ? data.length / 2 : 0, len = Math.min(n >> 1, Math.round(this.spanMs / 1000 * fs));
    if (data) {
      let m = 0; for (let i = 0; i < data.length; i++) m = Math.max(m, Math.abs(data[i]));
      const steps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50], want = steps.find((s) => s >= m * 1.05) || 100;
      if (want >= this.range) { this.range = want; this.quiet = 0; } else if (++this.quiet > 40) { this.range = want; this.quiet = 0; } // shrink slowly
    }
    const y = (v) => mid - v / this.range * (mid - 6);
    g.strokeStyle = INK.grid; g.fillStyle = INK.text; g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const f of [-1, -0.5, 0, 0.5, 1]) { const q = Math.round(y(f * this.range)) + 0.5; g.beginPath(); g.moveTo(L, q); g.lineTo(w, q); g.stroke(); if (f % 1 === 0) g.fillText(formatValue(f * this.range, 'V').replace('-', '−'), L - 6, Math.min(H - 6, Math.max(7, q))); }
    g.textBaseline = 'alphabetic';
    for (let i = 0; i <= 5; i++) { const x = Math.round(L + W * i / 5) - (i === 5 ? 1 : 0) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); g.textAlign = i === 5 ? 'right' : i ? 'center' : 'left'; g.fillText(`${this.spanMs * i / 5}${i === 5 ? ' ms' : ''}`, x, h - 3); }
    if (!data) { this.readout.textContent = ''; return; }

    // Trigger on the input's rising zero crossing with the steepest start, for a steady picture.
    let t = n - len, best = 0;
    for (let i = Math.max(1, n - 2 * len); i < n - len; i++) if (data[i - 1] < 0 && data[i] >= 0) { const s = data[Math.min(n - 1, i + 8)] - data[i - 1]; if (s > best * 1.02) { best = s; t = i; } }
    for (const [off, color] of [[0, INK.in], [n, INK.out]]) {
      g.strokeStyle = color; g.lineWidth = 1.6; g.beginPath();
      const per = len / W;
      if (per <= 2) for (let i = 0; i < len; i++) g.lineTo(L + i / per, y(data[off + t + i]));
      else for (let x = 0; x < W; x++) { let lo = Infinity, hi = -Infinity; for (let i = Math.floor(x * per); i < (x + 1) * per && i < len; i++) { const v = data[off + t + i]; if (v < lo) lo = v; if (v > hi) hi = v; } g.lineTo(L + x, y(hi)); g.lineTo(L + x, y(lo)); }
      g.stroke();
    }
    if (this.p.x !== null && this.p.x > L) {
      const i = Math.min(len - 1, Math.round((this.p.x - L) / W * len)); g.strokeStyle = INK.cross; g.lineWidth = 1; g.beginPath(); g.moveTo(this.p.x + 0.5, 0); g.lineTo(this.p.x + 0.5, H); g.stroke();
      this.readout.textContent = `${(i / fs * 1000).toFixed(1)} ms  in ${data[t + i].toFixed(2)} V  out ${data[n + t + i].toFixed(2)} V`;
    } else this.readout.textContent = '';
  }
}
