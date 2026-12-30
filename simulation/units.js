// Engineering notation: "4.7k", "47n", "1M", "10u", "4k7", "220 pF", "2.2 kΩ".
const SCALE = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, '': 1, R: 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };

/** Returns a number, or NaN when the text is not a value. */
export function parseValue(text) {
  const s = String(text).trim().replace(/\s+/g, '').replace(',', '.').replace(/meg/i, 'M').replace(/(ohms?|Ω|Ω|Hz|F|H|V|A|s)$/i, '');
  let m = /^([+-]?\d+)([pnuµμmRkKMG])(\d+)$/.exec(s); // 4k7
  if (m) return Number(`${m[1]}.${m[3]}`) * SCALE[m[2]];
  m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([fpnuµμmRkKMG]?)$/.exec(s);
  return m ? Number(m[1]) * SCALE[m[2]] : NaN;
}

const STEPS = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']];

export function formatValue(v, unit = '', digits = 3) {
  if (!Number.isFinite(v)) return '–';
  if (v === 0) return unit ? `0 ${unit}` : '0';
  const a = Math.abs(v);
  let [scale, prefix] = STEPS.find(([s]) => a >= s * 0.99999) || STEPS[STEPS.length - 1];
  let n = Number((v / scale).toPrecision(digits));
  if (Math.abs(n) >= 1000 && scale < 1e9) { const i = STEPS.findIndex(([s]) => s === scale); [scale, prefix] = STEPS[i - 1]; n = Number((v / scale).toPrecision(digits)); }
  return `${n}${prefix || unit ? ' ' : ''}${prefix}${unit}`;
}
