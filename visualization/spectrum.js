// Spectrum of input and output voltage. 0 dB is a 1 V sine wave.
import { INK, prepare, pointer } from './plot.js';
import { formatValue } from '../simulation/units.js';

const L = 34, B = 16, TOP = 10, LOW = -90, F0 = 20, F1 = 20000, WINDOW = 7.5; // Blackman window loss in dB
export class Spectrum {
  constructor(canvas, readout) { this.canvas = canvas; this.readout = readout; this.p = pointer(canvas); this.buf = null; }
  draw(taps, fs) {
    const { g, w, h } = prepare(this.canvas), H = h - B, W = w - L, y = (d) => H * (TOP - Math.max(LOW, Math.min(TOP, d))) / (TOP - LOW), x = (f) => L + W * Math.log(f / F0) / Math.log(F1 / F0);
    g.strokeStyle = INK.grid; g.fillStyle = INK.text; g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const d of [0, -30, -60, -90]) { const q = Math.round(y(d)) - (d === LOW ? 1 : 0) + 0.5; g.beginPath(); g.moveTo(L, q); g.lineTo(w, q); g.stroke(); g.fillText(String(d).replace('-', '−'), L - 6, Math.min(q, H - 5)); }
    g.textBaseline = 'alphabetic';
    for (const f of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) { const q = Math.round(x(f)) - (f === F1 ? 1 : 0) + 0.5; g.beginPath(); g.moveTo(q, 0); g.lineTo(q, H); g.stroke(); if ([20, 100, 1000, 10000].includes(f)) { g.textAlign = f === 20 ? 'left' : 'center'; g.fillText(f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`, q, h - 3); } }
    if (!taps) { this.readout.textContent = ''; return; }
    const bins = taps[0].frequencyBinCount, df = fs / 2 / bins; if (!this.buf || this.buf[0].length !== bins) this.buf = [new Float32Array(bins), new Float32Array(bins)];
    const read = (b, f, half) => { let m = -200; const a = Math.max(1, Math.floor((f - half) / df)), z = Math.min(bins - 1, Math.ceil((f + half) / df)); for (let i = a; i <= z; i++) m = Math.max(m, b[i]); return m + WINDOW; };
    taps.forEach((t, k) => {
      const b = this.buf[k]; t.getFloatFrequencyData(b); g.strokeStyle = k ? INK.out : INK.in; g.lineWidth = 1.6; g.beginPath();
      for (let q = 0; q <= W; q += 1.5) { const f = F0 * Math.pow(F1 / F0, q / W), f2 = F0 * Math.pow(F1 / F0, (q + 1.5) / W); let v;
        if (f2 - f < df) { const i = f / df, j = Math.min(bins - 2, Math.floor(i)); v = b[j] + (b[j + 1] - b[j]) * (i - j) + WINDOW; } else v = read(b, (f + f2) / 2, (f2 - f) / 2);
        g.lineTo(L + q, y(Number.isFinite(v) ? v : LOW)); }
      g.stroke();
    });
    if (this.p.x !== null && this.p.x > L) {
      const f = F0 * Math.pow(F1 / F0, (this.p.x - L) / W), half = Math.max(df, f * 0.01), fmt = (v) => (v < LOW ? 'below −90' : v.toFixed(0).replace('-', '−')); g.strokeStyle = INK.cross; g.lineWidth = 1; g.beginPath(); g.moveTo(this.p.x + 0.5, 0); g.lineTo(this.p.x + 0.5, H); g.stroke();
      this.readout.textContent = `${formatValue(f, 'Hz')}  in ${fmt(read(this.buf[0], f, half))} dB  out ${fmt(read(this.buf[1], f, half))} dB`;
    } else this.readout.textContent = '';
  }
}
