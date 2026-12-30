// The schematic document and every operation on it. Pure data and functions,
// so all of it can be tested without the interface.
//
// doc = { name, about, components: {id: {id, type, ref, x, y, rot, flip, params}},
//         junctions: {id: {id, x, y}}, wires: {id: {id, a, b, pts}}, settings, nextId }
// A wire end is { part, pin } or { junction }. A junction with one wire is a loose end.
import { LIBRARY, template } from '../components/library.js';
import { pinAt, boxOf, wirePath, simplify } from '../editor/routing.js';

export const newDoc = (name = 'Untitled pedal') => ({ name, about: '', components: {}, junctions: {}, wires: {}, settings: {}, nextId: 1 });
export const clone = (d) => structuredClone(d);
const newId = (doc, p) => `${p}${doc.nextId++}`;
export const sameEnd = (a, b) => (a.junction ? a.junction === b.junction : a.part === b.part && a.pin === b.pin);
export const wiresAt = (doc, end) => Object.values(doc.wires).filter((w) => sameEnd(w.a, end) || sameEnd(w.b, end));

export function nextRef(doc, type) {
  const p = LIBRARY[type].prefix, used = new Set(Object.values(doc.components).map((c) => c.ref));
  if (type === 'GND') return 'GND';
  if ((type === 'IN' || type === 'OUT') && !used.has(p)) return p;
  let n = type === 'IN' || type === 'OUT' ? 2 : 1; while (used.has(p + n)) n++;
  return p + n;
}

export function addPart(doc, key, x, y, rot = 0, params = {}, flip = false) {
  const t = template(key), id = newId(doc, 'c');
  doc.components[id] = { id, type: t.type, ref: nextRef(doc, t.type), x, y, rot, flip, params: { ...t.params, ...params } };
  return id;
}

export function addWire(doc, a, b, pts = []) {
  if (sameEnd(a, b)) return null;
  const id = newId(doc, 'w'); doc.wires[id] = { id, a, b, pts }; return id;
}
export function addJunction(doc, x, y) { const id = newId(doc, 'j'); doc.junctions[id] = { id, x, y }; return id; }

/** Break a wire at a point on its path and return the new junction id. */
export function splitWire(doc, wireId, x, y, path = wirePath(doc, doc.wires[wireId])) {
  const w = doc.wires[wireId], j = addJunction(doc, x, y); let k = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y)) { k = i; break; }
  }
  delete doc.wires[wireId];
  addWire(doc, w.a, { junction: j }, path.slice(1, k)); addWire(doc, { junction: j }, w.b, path.slice(k, -1));
  return j;
}

/** Turn a drop target ({ part, pin } | { junction } | { wire, x, y } | { x, y }) into a wire end. */
export function resolveEnd(doc, t) {
  if (t.part) return { part: t.part, pin: t.pin };
  if (t.junction) return { junction: t.junction };
  if (t.wire) {
    // The wire may just have been split by the other end of the same new wire.
    const id = doc.wires[t.wire] ? t.wire : Object.values(doc.wires).find((w) => segmentAt(wirePath(doc, w), t.x, t.y))?.id;
    if (id) return { junction: splitWire(doc, id, t.x, t.y) };
  }
  return { junction: addJunction(doc, t.x, t.y) };
}

/** Remove leftovers: broken wires, unused junctions, and junctions that merely join two wires. */
export function normalize(doc) {
  for (let again = true; again;) {
    again = false;
    const at = {};
    for (const w of Object.values(doc.wires)) {
      const alive = (e) => (e.junction ? doc.junctions[e.junction] : doc.components[e.part]);
      if (!alive(w.a) || !alive(w.b) || sameEnd(w.a, w.b)) { delete doc.wires[w.id]; again = true; continue; }
      for (const e of [w.a, w.b]) if (e.junction) (at[e.junction] ||= []).push(w);
    }
    if (again) continue;
    for (const j of Object.values(doc.junctions)) {
      const l = at[j.id] || [];
      if (!l.length) { delete doc.junctions[j.id]; continue; }
      if (l.length === 2) {
        const [p, q] = l, end = { junction: j.id };
        const from = sameEnd(p.b, end) ? { e: p.a, pts: p.pts } : { e: p.b, pts: [...p.pts].reverse() }, to = sameEnd(q.a, end) ? { e: q.b, pts: q.pts } : { e: q.a, pts: [...q.pts].reverse() };
        const all = [...from.pts, { x: j.x, y: j.y }, ...to.pts];
        delete doc.wires[q.id]; delete doc.junctions[j.id];
        p.a = from.e; p.b = to.e; p.pts = all;
        const path = wirePath(doc, p); // keep only real corners
        p.pts = all.length > 1 || from.pts.length || to.pts.length ? simplify(path).slice(1, -1) : straight(doc, p, j) ? [] : all;
        again = true; break;
      }
    }
  }
  return doc;
}
/** True if removing the joint leaves the wire passing through the same point. */
function straight(doc, w, j) {
  const p = wirePath(doc, { ...w, pts: [] });
  return p.some((b, i) => i && ((p[i - 1].x === b.x && b.x === j.x && (j.y - b.y) * (j.y - p[i - 1].y) <= 0) || (p[i - 1].y === b.y && b.y === j.y && (j.x - b.x) * (j.x - p[i - 1].x) <= 0)));
}

const onSegment = (a, b, x, y) => (a.x === b.x && a.x === x && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y)) || (a.y === b.y && a.y === y && x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x));
const segmentAt = (path, x, y) => { for (let i = 1; i < path.length; i++) if (onSegment(path[i - 1], path[i], x, y)) return i; return 0; };

/** Connect a part's unwired pins to whatever they touch. Dropping a two-pin part on a wire inserts it in series. */
export function attachPins(doc, id) {
  const c = doc.components[id], pins = LIBRARY[c.type].terminals.length;
  // Wires normally route around parts; ignore this one to see where they ran before it arrived.
  const boxes = Object.values(doc.components).filter((o) => o.id !== id).map(boxOf), pathOf = (w) => wirePath(doc, w, boxes);
  const free = Array.from({ length: pins }, (_, i) => i).filter((pin) => !wiresAt(doc, { part: id, pin }).length);
  if (pins === 2 && free.length === 2) {
    const [p, q] = [pinAt(c, 0), pinAt(c, 1)];
    for (const w of Object.values(doc.wires)) {
      const path = pathOf(w), i = segmentAt(path, p.x, p.y), k = segmentAt(path, q.x, q.y);
      if (!i || i !== k) continue;
      const from = path[i - 1], pFirst = Math.hypot(p.x - from.x, p.y - from.y) < Math.hypot(q.x - from.x, q.y - from.y);
      delete doc.wires[w.id];
      addWire(doc, w.a, { part: id, pin: pFirst ? 0 : 1 }, path.slice(1, i)); addWire(doc, { part: id, pin: pFirst ? 1 : 0 }, w.b, path.slice(i, -1));
      normalize(doc); return;
    }
  }
  for (const pin of free) {
    const p = pinAt(c, pin), me = { part: id, pin }; let joined = false;
    for (const o of Object.values(doc.components)) if (o.id !== id) LIBRARY[o.type].terminals.forEach((_, i) => { const q = pinAt(o, i); if (!joined && q.x === p.x && q.y === p.y) { addWire(doc, me, { part: o.id, pin: i }); joined = true; } });
    if (joined) continue;
    let j = Object.values(doc.junctions).find((q) => q.x === p.x && q.y === p.y)?.id;
    if (!j) for (const w of Object.values(doc.wires)) { if (sameEnd(w.a, me) || sameEnd(w.b, me)) continue; const path = pathOf(w); if (segmentAt(path, p.x, p.y)) { j = splitWire(doc, w.id, p.x, p.y, path); break; } }
    if (!j) continue;
    for (const w of Object.values(doc.wires)) for (const k of ['a', 'b']) if (w[k].junction === j) w[k] = me;
    delete doc.junctions[j];
  }
  normalize(doc);
}

/** Delete parts, wires and junctions. Wires of a deleted part stay as loose ends unless they lead nowhere. */
export function removeItems(doc, ids) {
  const set = new Set(ids), touched = new Set();
  for (const w of Object.values(doc.wires)) {
    if (set.has(w.id) || (w.a.junction && set.has(w.a.junction)) || (w.b.junction && set.has(w.b.junction))) { delete doc.wires[w.id]; continue; }
    for (const k of ['a', 'b']) if (w[k].part && set.has(w[k].part)) touched.add(w.id);
  }
  const at = {};
  for (const id of touched) {
    const w = doc.wires[id];
    for (const k of ['a', 'b']) if (w[k].part && set.has(w[k].part)) { const key = `${w[k].part}.${w[k].pin}`, p = pinAt(doc.components[w[k].part], w[k].pin); at[key] ||= addJunction(doc, p.x, p.y); w[k] = { junction: at[key] }; }
  }
  for (const id of set) { delete doc.components[id]; delete doc.junctions[id]; }
  const loose = (e) => e.junction && wiresAt(doc, e).length === 1;
  for (const id of touched) { const w = doc.wires[id]; if (loose(w.a) && loose(w.b)) delete doc.wires[id]; }
  normalize(doc);
}

export function moveItems(doc, ids, dx, dy) {
  const set = new Set(ids);
  for (const id of set) { const o = doc.components[id] || doc.junctions[id]; if (o) { o.x += dx; o.y += dy; } }
  const inside = (e) => set.has(e.part || e.junction);
  for (const w of Object.values(doc.wires)) {
    if (set.has(w.id)) for (const e of [w.a, w.b]) if (e.junction && !set.has(e.junction) && wiresAt(doc, e).every((x) => set.has(x.id))) { const j = doc.junctions[e.junction]; j.x += dx; j.y += dy; set.add(e.junction); }
    if (inside(w.a) && inside(w.b)) for (const p of w.pts) { p.x += dx; p.y += dy; }
  }
}

/** Rotate or mirror parts around their common centre. */
export function turnItems(doc, ids, flip = false) {
  const parts = ids.map((i) => doc.components[i]).filter(Boolean); if (!parts.length) return;
  const snap = (v) => Math.round(v / 10) * 10, xs = parts.map((c) => c.x), ys = parts.map((c) => c.y), cx = snap((Math.min(...xs) + Math.max(...xs)) / 2), cy = snap((Math.min(...ys) + Math.max(...ys)) / 2);
  const map = flip ? (p) => { p.x = 2 * cx - p.x; } : (p) => { const x = p.x; p.x = cx - (p.y - cy); p.y = cy + (x - cx); };
  for (const c of parts) { map(c); if (flip) { c.flip = !c.flip; c.rot = (4 - c.rot) % 4; } else c.rot = (c.rot + 1) % 4; }
  const set = new Set(ids);
  for (const id of ids) if (doc.junctions[id]) map(doc.junctions[id]);
  for (const w of Object.values(doc.wires)) if (set.has(w.a.part || w.a.junction) && set.has(w.b.part || w.b.junction)) w.pts.forEach(map);
}

/** Selected parts with the wires between them, detached from the document. */
export function copyItems(doc, ids) {
  const set = new Set(ids), out = { components: {}, junctions: {}, wires: {} };
  for (const id of set) if (doc.components[id]) out.components[id] = clone(doc.components[id]);
  for (const w of Object.values(doc.wires)) {
    const ok = (e) => (e.part ? out.components[e.part] : wiresAt(doc, e).filter((x) => [x.a, x.b].some((q) => q.part && out.components[q.part])).length > 1);
    if (ok(w.a) && ok(w.b)) { out.wires[w.id] = clone(w); for (const e of [w.a, w.b]) if (e.junction) out.junctions[e.junction] = clone(doc.junctions[e.junction]); }
  }
  return out;
}
export function pasteItems(doc, clip, dx, dy) {
  const map = {}, ids = [];
  for (const c of Object.values(clip.components)) { const id = newId(doc, 'c'); map[c.id] = id; doc.components[id] = { ...clone(c), id, ref: nextRef(doc, c.type), x: c.x + dx, y: c.y + dy }; ids.push(id); }
  for (const j of Object.values(clip.junctions)) map[j.id] = addJunction(doc, j.x + dx, j.y + dy);
  const end = (e) => (e.junction ? { junction: map[e.junction] } : { part: map[e.part], pin: e.pin });
  for (const w of Object.values(clip.wires)) ids.push(addWire(doc, end(w.a), end(w.b), w.pts.map((p) => ({ x: p.x + dx, y: p.y + dy }))));
  normalize(doc);
  return ids.filter((i) => doc.components[i] || doc.wires[i]);
}

/** Group everything that is electrically joined. Returns find(key), keys being 'c1.0' or 'j2'. */
export function nets(doc) {
  const parent = new Map(), find = (x) => { while (parent.has(x)) x = parent.get(x); return x; }, join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(a, b); };
  const key = (e) => (e.junction ? e.junction : `${e.part}.${e.pin}`);
  for (const w of Object.values(doc.wires)) join(key(w.a), key(w.b));
  for (const c of Object.values(doc.components)) if (c.type === 'GND') join(`${c.id}.0`, 'ground');
  return { find, key };
}

/** Electrical view of the schematic. Contains no positions, so purely visual edits leave it identical. */
export function toNetlist(doc, { guitar = true } = {}) {
  const { find } = nets(doc), names = new Map([[find('ground'), '0']]), components = [];
  const byNumber = (a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1));
  for (const c of Object.values(doc.components).sort(byNumber)) {
    if (c.type === 'GND') continue;
    const nodes = LIBRARY[c.type].terminals.map((_, i) => { const r = find(`${c.id}.${i}`); if (!names.has(r)) names.set(r, `n${names.size}`); return names.get(r); });
    const params = { ...c.params };
    if (c.type === 'IN' && params.source === 'auto') params.source = guitar ? 'pickup' : 'ideal';
    components.push({ id: c.id, ref: c.ref, type: c.type, nodes, params });
  }
  return { components };
}
