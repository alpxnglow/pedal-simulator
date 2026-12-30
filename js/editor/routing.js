// Wire geometry. Wires store only their two ends and optional bend points;
// right-angle paths are derived here, so moving a part never edits its wiring.
import { LIBRARY } from '../components/library.js';

const ROT = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]];
/** Part-local vector to schematic direction. */
export function turn(c, x, y) { const [a, b, d, e] = ROT[c.rot]; if (c.flip) x = -x; return { x: a * x + b * y, y: d * x + e * y }; }
export function pinAt(c, i) {
  const t = LIBRARY[c.type].terminals[i], p = turn(c, t.x, t.y), d = turn(c, t.dx, t.dy);
  return { x: c.x + p.x, y: c.y + p.y, dx: d.x, dy: d.y };
}
export function boxOf(c) {
  const [x, y, w, h] = LIBRARY[c.type].box, a = turn(c, x, y), b = turn(c, x + w, y + h);
  return { x: c.x + Math.min(a.x, b.x), y: c.y + Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}
export function endAt(doc, end) { return end.junction ? doc.junctions[end.junction] : end.part ? pinAt(doc.components[end.part], end.pin) : end; }

const same = (a, b) => a.x === b.x && a.y === b.y;
/** Drop repeated points and points in the middle of straight runs. */
export function simplify(p) {
  const o = [];
  for (const q of p) {
    if (o.length && same(o[o.length - 1], q)) continue;
    const a = o[o.length - 2], b = o[o.length - 1];
    if (a && ((a.x === b.x && b.x === q.x && (q.y - b.y) * (b.y - a.y) >= 0) || (a.y === b.y && b.y === q.y && (q.x - b.x) * (b.x - a.x) >= 0))) o.pop();
    o.push({ x: q.x, y: q.y });
  }
  return o;
}
const crosses = (a, b, r) => Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.w && Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.h;

/** Best right-angle route from a to b among a handful of simple shapes. */
function route(a, b, boxes, manual) {
  if (same(a, b) || (manual && (a.x === b.x || a.y === b.y))) return [a, b];
  const snap = (v) => Math.round(v / 10) * 10, tries = [[]];
  const sa = a.dx || a.dy ? { x: a.x + a.dx * 20, y: a.y + a.dy * 20 } : a, sb = b.dx || b.dy ? { x: b.x + b.dx * 20, y: b.y + b.dy * 20 } : b;
  tries.push([{ x: b.x, y: a.y }], [{ x: a.x, y: b.y }]);
  for (const mx of [snap((a.x + b.x) / 2), sa.x, sb.x, Math.min(a.x, b.x) - 40, Math.max(a.x, b.x) + 40]) tries.push([{ x: mx, y: a.y }, { x: mx, y: b.y }]);
  for (const my of [snap((a.y + b.y) / 2), sa.y, sb.y, Math.min(a.y, b.y) - 40, Math.max(a.y, b.y) + 40]) tries.push([{ x: a.x, y: my }, { x: b.x, y: my }]);
  tries.push([sa, { x: sb.x, y: sa.y }, sb], [sa, { x: sa.x, y: sb.y }, sb]);
  let best = null, cost = Infinity;
  for (const t of tries) {
    const p = simplify([a, ...t, b]); let k = p.length * 14, ok = true;
    for (let i = 1; i < p.length; i++) {
      const u = p[i - 1], v = p[i]; if (u.x !== v.x && u.y !== v.y) { ok = false; break; }
      k += Math.abs(u.x - v.x) + Math.abs(u.y - v.y);
      for (const r of boxes) if (crosses(u, v, r)) k += 400;
    }
    if (!ok) continue;
    const back = (e, q) => (e.dx || e.dy) && (q.x - e.x) * e.dx + (q.y - e.y) * e.dy <= 0;
    if (back(a, p[1])) k += 150; if (back(b, p[p.length - 2])) k += 150;
    if (k < cost) { cost = k; best = p; }
  }
  return best;
}

/** Full right-angle path of a wire ({ a, b, pts }). */
export function wirePath(doc, wire, boxes = Object.values(doc.components).map(boxOf)) {
  const stops = [endAt(doc, wire.a), ...(wire.pts || []), endAt(doc, wire.b)], out = [];
  for (let i = 1; i < stops.length; i++) out.push(...route(stops[i - 1], stops[i], boxes, stops.length > 2));
  return simplify(out);
}

/** Closest point on a path: { d, x, y, seg }. */
export function nearest(path, x, y) {
  let best = { d: Infinity };
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], px = Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), x)), py = Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), y));
    const d = Math.hypot(px - x, py - y); if (d < best.d) best = { d, x: px, y: py, seg: i - 1 };
  }
  return best;
}
