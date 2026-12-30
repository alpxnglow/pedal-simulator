// Minimal test harness: no dependencies, results are rendered in the page.
const tests = [];
export const test = (name, fn) => tests.push({ name, fn });
export const assert = (cond, msg = 'assertion failed') => { if (!cond) throw new Error(msg); };
export const near = (actual, expected, tol, what = 'value') => {
  if (!(Math.abs(actual - expected) <= tol)) throw new Error(`${what}: got ${actual}, expected ${expected} ± ${tol}`);
};
export const equal = (a, b, what = 'value') => { if (a !== b) throw new Error(`${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); };
export const db = (x) => 20 * Math.log10(x);
export const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** Complex amplitude of frequency f in x, over a whole number of cycles. */
export function tone(x, f, fs, start = 0) {
  const cycles = Math.floor((x.length - start) * f / fs), n = Math.round(cycles * fs / f);
  let re = 0, im = 0;
  for (let i = 0; i < n; i++) { const p = 2 * Math.PI * f * i / fs, w = 1 - Math.cos(2 * Math.PI * i / n); re += w * x[start + i] * Math.cos(p); im += w * x[start + i] * Math.sin(p); }
  return 2 * Math.hypot(re, im) / n;
}

export async function run(root) {
  let failed = 0;
  const q = new URLSearchParams(location.search), filter = q.get('only'), [part, parts] = (q.get('part') || '1/1').split('/').map(Number);
  const list = tests.filter((t, i) => (!filter || t.name.includes(filter)) && i % parts === part - 1);
  for (const t of list) {
    const row = document.createElement('div'), t0 = performance.now();
    try { const note = await t.fn(); row.className = 'pass'; row.textContent = `PASS  ${t.name}${note ? `  [${note}]` : ''}`; }
    catch (e) { failed++; row.className = 'fail'; row.textContent = `FAIL  ${t.name}\n      ${e.message}\n${(e.stack || '').split('\n').slice(1, 4).join('\n')}`; }
    row.textContent += `  ${(performance.now() - t0).toFixed(0)} ms`;
    root.append(row);
    await new Promise((r) => setTimeout(r));
  }
  const s = document.createElement('h2');
  s.id = 'summary'; s.textContent = `${list.length - failed} passed, ${failed} failed`;
  root.prepend(s);
  document.title = s.textContent;
}
