import { test, assert, equal, near, rng } from './harness.js';
import * as D from '../js/state/document.js';
import { Store } from '../js/state/store.js';
import { fromText, toText, fromFile, toFile } from '../js/state/format.js';
import { pinAt, wirePath } from '../js/editor/routing.js';
import { LIBRARY } from '../js/components/library.js';
import { MODELS } from '../simulation/models.js';
import { compile } from '../simulation/compile.js';
import { Solver } from '../simulation/solver.js';
import { referenceRun } from '../simulation/reference.js';

const pin = (part, p) => ({ part, pin: p });
const key = (doc) => JSON.stringify(D.toNetlist(doc));
/** IN - R - OUT with C to ground. */
const rc = () => {
  const d = D.newDoc('RC'), i = D.addPart(d, 'IN', 0, 0), r = D.addPart(d, 'R', 100, 0), o = D.addPart(d, 'OUT', 300, 0), c = D.addPart(d, 'C', 200, 60, 1), g = D.addPart(d, 'GND', 200, 120);
  D.addWire(d, pin(i, 0), pin(r, 0)); const w = D.addWire(d, pin(r, 1), pin(o, 0));
  D.addWire(d, D.resolveEnd(d, { wire: w, x: 200, y: 0 }), pin(c, 0)); D.addWire(d, pin(c, 1), pin(g, 0)); D.normalize(d);
  return { d, i, r, o, c, g };
};

test('library and electrical models agree on terminals', () => {
  for (const [k, l] of Object.entries(LIBRARY)) if (!l.alias && k !== 'GND') equal(l.terminals.length, MODELS[k].terminals, k);
});

test('wiring produces the expected netlist', () => {
  const { d, i, r, o, c } = rc(), n = Object.fromEntries(D.toNetlist(d).components.map((x) => [x.id, x.nodes]));
  equal(n[i][0], n[r][0]); equal(n[r][1], n[o][0]); equal(n[r][1], n[c][0]); equal(n[c][1], '0'); assert(n[r][0] !== n[r][1]); equal(Object.keys(d.junctions).length, 1, 'junctions');
  assert(compile(D.toNetlist(d)).program);
});

test('crossing wires stay separate', () => {
  const d = D.newDoc(), a = D.addPart(d, 'R', 0, 0), b = D.addPart(d, 'R', 200, 0), e = D.addPart(d, 'R', 100, -60, 1), f = D.addPart(d, 'R', 100, 60, 1);
  D.addWire(d, pin(a, 1), pin(b, 0)); D.addWire(d, pin(e, 1), pin(f, 0)); D.normalize(d);
  const n = D.toNetlist(d).components; assert(n[0].nodes[1] !== n[2].nodes[1]); equal(n[0].nodes[1], n[1].nodes[0]); equal(n[2].nodes[1], n[3].nodes[0]);
});

test('moving, rotating and flipping never change the circuit', () => {
  const { d } = rc(), k = key(d), p = compile(D.toNetlist(d)).program.key, r = rng(5), ids = Object.keys(d.components);
  for (let i = 0; i < 300; i++) {
    const pick = ids.filter(() => r() < 0.4), x = r();
    if (x < 0.7) D.moveItems(d, pick, Math.round(r() * 20 - 10) * 10, Math.round(r() * 20 - 10) * 10); else D.turnItems(d, pick, x > 0.85);
    D.normalize(d); equal(key(d), k, `after move ${i}`);
    for (const w of Object.values(d.wires)) { const q = wirePath(d, w); for (let j = 1; j < q.length; j++) assert(q[j].x === q[j - 1].x || q[j].y === q[j - 1].y, 'diagonal wire'); }
  }
  equal(compile(D.toNetlist(d)).program.key, p, 'compiled program');
});

test('rotated pins land where expected', () => {
  const d = D.newDoc(), id = D.addPart(d, 'POT', 100, 100, 1), p = pinAt(d.components[id], 0), w = pinAt(d.components[id], 1); equal(`${p.x},${p.y}`, '100,70'); equal(`${w.x},${w.y}`, '130,100');
});

test('dropping a part on a wire inserts it in series', () => {
  const d = D.newDoc(), i = D.addPart(d, 'IN', 0, 0), o = D.addPart(d, 'OUT', 300, 0); D.addWire(d, pin(i, 0), pin(o, 0));
  const c = D.addPart(d, 'C', 150, 0); D.attachPins(d, c); const n = D.toNetlist(d).components; equal(n[0].nodes[0], n[2].nodes[0]); equal(n[2].nodes[1], n[1].nodes[0]); assert(n[2].nodes[0] !== n[2].nodes[1], 'shorted'); equal(Object.keys(d.wires).length, 2, 'wires');
});

test('pins dropped on pins connect, and pulling them apart keeps the wire', () => {
  const d = D.newDoc(), a = D.addPart(d, 'R', 0, 0), b = D.addPart(d, 'R', 60, 0); D.attachPins(d, b); const k = key(d); let n = D.toNetlist(d).components; equal(n[0].nodes[1], n[1].nodes[0]); D.moveItems(d, [b], 50, 50); equal(key(d), k); assert(a);
});

test('replacing a part keeps the surrounding wires', () => {
  const { d, r } = rc(), before = key(d); D.removeItems(d, [r]); assert(!compile(D.toNetlist(d)).program, 'open circuit must not compile');
  const n = D.addPart(d, 'R', 100, 0); D.attachPins(d, n); const c = D.toNetlist(d).components, x = Object.fromEntries(c.map((q) => [q.type, q.nodes])); equal(x.IN[0], x.R[0]); equal(x.R[1], x.OUT[0]); equal(x.C[0], x.OUT[0]); assert(before);
});

test('deleting a branch wire removes its junction', () => {
  const { d, c } = rc(), w = D.wiresAt(d, pin(c, 0))[0]; D.removeItems(d, [w.id]); equal(Object.keys(d.junctions).length, 0, 'junctions'); assert(compile(D.toNetlist(d)).program);
});

test('copy and paste duplicates parts, wiring and numbering', () => {
  const { d, r, c } = rc(), ids = D.pasteItems(d, D.copyItems(d, [r, c]), 40, 200), parts = ids.filter((i) => d.components[i]); equal(parts.length, 2); equal(parts.map((i) => d.components[i].ref).sort().join(), 'C2,R2');
  const n = Object.fromEntries(D.toNetlist(d).components.map((x) => [x.ref, x.nodes])); equal(n.R2[1], n.C2[0], 'copied junction'); assert(n.R2[1] !== n.R1[1], 'copies must be separate');
});

test('random edits: undo returns to the start, redo returns to the end', () => {
  const s = new Store(rc().d), first = toText(s.doc), r = rng(11), keys = Object.keys(LIBRARY);
  for (let i = 0; i < 150; i++) s.edit((d) => {
    const ids = [...Object.keys(d.components), ...Object.keys(d.wires)], any = () => ids[Math.floor(r() * ids.length)], x = r(), g = () => Math.round(r() * 60 - 30) * 10;
    if (x < 0.35) D.attachPins(d, D.addPart(d, keys[Math.floor(r() * keys.length)], g(), g(), Math.floor(r() * 4)));
    else if (x < 0.6) { const p = () => { const c = Object.values(d.components); const q = c[Math.floor(r() * c.length)]; return q ? pin(q.id, Math.floor(r() * LIBRARY[q.type].terminals.length)) : D.resolveEnd(d, { x: g(), y: g() }); }; D.addWire(d, p(), p()); }
    else if (x < 0.8 && ids.length) D.moveItems(d, [any(), any()], g(), g()); else if (x < 0.9 && ids.length) D.turnItems(d, [any()]); else if (ids.length) D.removeItems(d, [any()]);
  });
  const last = toText(s.doc); compile(D.toNetlist(s.doc)); equal(toText(fromText(last)), last, 'save and load');
  while (s.past.length) s.undo(); equal(toText(s.doc), first, 'undo'); while (s.future.length) s.redo(); equal(toText(s.doc), last, 'redo');
});

test('one slider drag is one undo step', () => {
  const { d, c } = rc(), s = new Store(d); for (let i = 1; i < 20; i++) s.edit((x) => { x.components[c].params.c = i * 1e-9; }, 'c'); equal(s.past.length, 1); s.undo(); near(s.doc.components[c].params.c, 100e-9, 1e-15);
});

test('malformed project files are rejected with a message', () => {
  const good = () => toFile(rc().d), bad = (fn) => { const f = JSON.parse(JSON.stringify(good())); fn(f); try { fromFile(f); } catch (e) { assert(e.message.length > 10); return; } throw new Error(`accepted: ${fn}`); };
  fromFile(good());
  for (const t of ['', '{', 'null', '[]', '{"format":"other"}']) { let threw = false; try { fromText(t); } catch { threw = true; } assert(threw, t); }
  bad((f) => { f.version = 99; }); bad((f) => { f.components[0].type = 'BOMB'; }); bad((f) => { f.components[0].type = '__proto__'; }); bad((f) => { f.components[1].params.r = 'x'; }); bad((f) => { f.components[1].x = null; });
  bad((f) => { f.wires[0].a = { part: 'c999', pin: 0 }; }); bad((f) => { f.wires[0].a.pin = 7; }); bad((f) => { f.components[1].id = f.components[0].id; }); bad((f) => { delete f.wires; });
});

const list = await fetch(new URL('../examples/index.json', import.meta.url)).then((r) => (r.ok ? r.json() : [])).catch(() => []);
for (const e of list) test(`example: ${e.name}`, async () => {
  const doc = fromText(await (await fetch(new URL(`../examples/${e.file}`, import.meta.url))).text()), { program, issues } = compile(D.toNetlist(doc)), odd = issues.filter((i) => i.code !== 'no-ground');
  assert(program, issues.map((i) => i.message).join()); equal(odd.map((i) => i.message).join(), '', 'issues');
  for (const j of Object.values(doc.junctions)) assert(D.wiresAt(doc, { junction: j.id }).length > 2, 'loose wire');
  const fs = 192000, n = 1500, x = Float64Array.from({ length: n }, (_, i) => 0.3 * Math.sin(i * 0.0036) + 0.1 * Math.sin(i * 0.031)), y = new Float64Array(n), s = new Solver(program, fs); s.process(x, y, n);
  const ref = referenceRun(program, x, fs); let a = 0, b = 0, peak = 0; for (let i = 0; i < n; i++) { a += (y[i] - ref[i]) ** 2; b += ref[i] ** 2; peak = Math.max(peak, Math.abs(y[i])); }
  assert(Math.sqrt(a / b) < 1e-3, `error ${Math.sqrt(a / b)}`); equal(s.failures, 0, 'Newton failures'); assert(peak > 0.005, 'silent'); return `peak ${peak.toFixed(2)} V, error ${Math.sqrt(a / b).toExponential(0)}`;
});
