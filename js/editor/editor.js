// Interactive schematic canvas: drawing, hit testing and pointer gestures.
// All changes go through the store; this file holds no circuit state.
import { LIBRARY, template, symbolOf } from '../components/library.js';
import * as D from '../state/document.js';
import { pinAt, boxOf, wirePath, nearest } from './routing.js';

const GRID = 10, snap = (v) => Math.round(v / GRID) * GRID;
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const line = (p) => p.map((q, i) => `${i ? 'L' : 'M'}${q.x} ${q.y}`).join('');

export class Editor {
  constructor(svg, store, { hint, onwire }) {
    this.svg = svg; this.store = store; this.hint = hint; this.onwire = onwire;
    this.view = { x: 0, y: 0, k: 1.4 }; this.marks = {}; this.wheelPans = false;
    this.mode = null; this.wireTool = false; this.wiring = null; this.placing = null; this.hover = null; this.clip = null; this.mouse = { x: 0, y: 0 };
    svg.innerHTML = '<defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r=".8" fill="#343a40"/><circle cx="20" cy="0" r=".8" fill="#343a40"/><circle cx="0" cy="20" r=".8" fill="#343a40"/><circle cx="20" cy="20" r=".8" fill="#343a40"/></pattern></defs><g id="world"><rect class="grid" x="-6000" y="-6000" width="12000" height="12000"/><g id="items"></g><g id="over"></g></g>';
    this.world = svg.querySelector('#world'); this.items = svg.querySelector('#items'); this.over = svg.querySelector('#over');
    svg.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', () => this.cancel());
    svg.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    svg.addEventListener('dblclick', () => { if (this.wiring) this.finishWire({ x: snap(this.mouse.x), y: snap(this.mouse.y) }); });
    svg.addEventListener('contextmenu', (e) => { e.preventDefault(); this.cancel(); });
    svg.addEventListener('auxclick', (e) => e.preventDefault());
    store.on((what) => { if (what === 'load') { this.cancel(); this.fit(); } this.schedule(); });
  }
  get doc() { return this.store.doc; }
  schedule() { if (!this.pending) { this.pending = true; requestAnimationFrame(() => { this.pending = false; this.render(); }); } }

  // ---- view
  toWorld(e) { const r = this.svg.getBoundingClientRect(); return { x: (e.clientX - r.left - this.view.x) / this.view.k, y: (e.clientY - r.top - this.view.y) / this.view.k }; }
  toScreen(p) { const r = this.svg.getBoundingClientRect(); return { x: p.x * this.view.k + this.view.x + r.left, y: p.y * this.view.k + this.view.y + r.top }; }
  zoom(f, cx, cy) {
    const r = this.svg.getBoundingClientRect(), v = this.view, x = cx ?? r.width / 2, y = cy ?? r.height / 2, k = Math.min(5, Math.max(0.25, v.k * f));
    v.x = x - (x - v.x) * k / v.k; v.y = y - (y - v.y) * k / v.k; v.k = k; this.schedule();
  }
  wheel(e) {
    e.preventDefault();
    const r = this.svg.getBoundingClientRect(), unit = e.deltaMode === 1 ? 33 : 1;
    if (this.wheelPans && !e.ctrlKey) { this.view.x -= e.deltaX * unit; this.view.y -= e.deltaY * unit; this.schedule(); }
    else this.zoom(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0016)), e.clientX - r.left, e.clientY - r.top);
  }
  fit() {
    const b = Object.values(this.doc.components).map(boxOf), r = this.svg.getBoundingClientRect(); if (!r.width) return;
    for (const w of Object.values(this.doc.wires)) for (const p of wirePath(this.doc, w)) b.push({ x: p.x, y: p.y, w: 0, h: 0 });
    if (!b.length) { this.view = { k: 1.4, x: r.width / 2, y: r.height / 2 }; this.schedule(); return; }
    const x0 = Math.min(...b.map((q) => q.x)) - 30, x1 = Math.max(...b.map((q) => q.x + q.w)) + 30, y0 = Math.min(...b.map((q) => q.y)) - 25, y1 = Math.max(...b.map((q) => q.y + q.h)) + 25;
    const top = 44, k = Math.min(2, r.width / (x1 - x0), (r.height - top - 24) / (y1 - y0));
    this.view = { k, x: (r.width - (x0 + x1) * k) / 2, y: top + (r.height - top - 24 - (y0 + y1) * k) / 2 }; this.schedule();
  }

  // ---- hit testing
  hit(p, { parts = true } = {}) {
    const d = this.doc, tol = 9 / this.view.k; let best = null, dist = tol;
    for (const c of Object.values(d.components)) LIBRARY[c.type].terminals.forEach((_, i) => { const q = pinAt(c, i), r = Math.hypot(q.x - p.x, q.y - p.y); if (r < dist) { dist = r; best = { part: c.id, pin: i, x: q.x, y: q.y }; } });
    for (const j of Object.values(d.junctions)) { const r = Math.hypot(j.x - p.x, j.y - p.y); if (r < dist) { dist = r; best = { junction: j.id, x: j.x, y: j.y }; } }
    if (best) return best;
    if (parts) for (const c of Object.values(d.components).reverse()) { const b = boxOf(c); if (p.x >= b.x - 3 && p.x <= b.x + b.w + 3 && p.y >= b.y - 3 && p.y <= b.y + b.h + 3) return { body: c.id }; }
    for (const w of Object.values(d.wires)) { const path = wirePath(d, w), n = nearest(path, p.x, p.y); if (n.d < dist) { dist = n.d; best = { wire: w.id, x: snap(n.x), y: snap(n.y), seg: n.seg, path }; } }
    return best;
  }

  // ---- gestures
  down(e) {
    this.svg.focus({ preventScroll: true });
    const p = this.toWorld(e); this.start = { cx: e.clientX, cy: e.clientY, p, vx: this.view.x, vy: this.view.y, moved: false };
    if (e.button === 1 || (e.button === 0 && this.space)) { this.mode = 'pan'; this.svg.classList.add('pan'); e.preventDefault(); return; }
    if (e.button !== 0) return;
    if (this.placing) { this.drop(p); return; }
    if (this.wiring) { this.mode = 'wire'; return; } // handled on release
    const h = this.hit(p);
    if (h && (h.part || h.junction || (this.wireTool && h.wire))) { this.beginWire(h); return; }
    if (this.wireTool) { this.beginWire({ x: snap(p.x), y: snap(p.y) }); return; }
    const id = h && (h.body || h.wire), add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!id) { this.mode = 'box'; this.add = add; if (!add) this.store.select([]); return; }
    if (add) { this.store.toggle(id); return; }
    if (!this.store.selection.has(id)) this.store.select([id]);
    this.store.begin(); this.mode = h.wire && this.store.selection.size === 1 ? 'segment' : 'drag'; this.grab = h;
  }
  move(e) {
    const p = this.toWorld(e); this.mouse = p;
    if (this.mode && this.start && !this.start.moved && Math.hypot(e.clientX - this.start.cx, e.clientY - this.start.cy) > 3) this.start.moved = true;
    if (this.placing) { this.placing.shown = this.inside(e); this.placing.x = snap(p.x); this.placing.y = snap(p.y); this.schedule(); return; }
    if (this.mode === 'pan') { this.view.x = this.start.vx + e.clientX - this.start.cx; this.view.y = this.start.vy + e.clientY - this.start.cy; this.schedule(); return; }
    if (this.mode === 'box') { this.box = { x: Math.min(p.x, this.start.p.x), y: Math.min(p.y, this.start.p.y), w: Math.abs(p.x - this.start.p.x), h: Math.abs(p.y - this.start.p.y) }; this.schedule(); return; }
    if (this.mode === 'drag' && this.start.moved) {
      const dx = snap(p.x - this.start.p.x), dy = snap(p.y - this.start.p.y);
      if (dx !== this.dx || dy !== this.dy) { this.dx = dx; this.dy = dy; const ids = [...this.store.selection]; this.store.live((d) => D.moveItems(d, ids, dx, dy)); }
      return;
    }
    if (this.mode === 'segment' && this.start.moved) {
      const { path, seg, wire } = this.grab, a = path[seg], b = path[seg + 1], vertical = a.x === b.x && a.y !== b.y;
      const dx = vertical ? snap(p.x - this.start.p.x) : 0, dy = vertical ? 0 : snap(p.y - this.start.p.y);
      if (dx !== this.dx || dy !== this.dy) { this.dx = dx; this.dy = dy; this.store.live((d) => { if (dx || dy) d.wires[wire].pts = [...path.slice(1, seg), { x: a.x + dx, y: a.y + dy }, { x: b.x + dx, y: b.y + dy }, ...path.slice(seg + 2, -1)].map((q) => ({ x: q.x, y: q.y })); }); }
      return;
    }
    if (this.wiring) { this.wiring.to = this.snapTo(p); this.schedule(); return; }
    if (!this.mode && e.target instanceof Node && this.svg.contains(e.target)) this.setHover(this.hit(p));
  }
  up(e) {
    const p = this.toWorld(e), mode = this.mode; this.mode = null; this.svg.classList.remove('pan'); this.dx = this.dy = undefined;
    if (this.placing) { if (this.placing.dragged && this.placing.from && Math.hypot(e.clientX - this.placing.from.x, e.clientY - this.placing.from.y) > 6) { if (this.inside(e)) this.drop(p); else this.cancel(); } else this.placing.dragged = false; return; }
    if (mode === 'box') {
      const b = this.box; this.box = null;
      if (b && this.start.moved) {
        const inside = (q) => q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h, d = this.doc;
        const ids = Object.values(d.components).filter((c) => { const r = boxOf(c); return r.x < b.x + b.w && r.x + r.w > b.x && r.y < b.y + b.h && r.y + r.h > b.y; }).map((c) => c.id);
        for (const w of Object.values(d.wires)) if (wirePath(d, w).every(inside)) ids.push(w.id);
        for (const j of Object.values(d.junctions)) if (inside(j)) ids.push(j.id);
        this.store.select(ids, this.add);
      }
      this.schedule(); return;
    }
    if (mode === 'drag' || mode === 'segment') { const ids = [...this.store.selection].filter((i) => this.doc.components[i]), moved = this.start.moved; this.store.commit((d) => { if (moved && mode === 'drag') for (const id of ids) D.attachPins(d, id); }); return; }
    if (this.wiring && (mode === 'wire' || mode === 'wire-start')) {
      const t = this.snapTo(p), real = t.part || t.junction || t.wire;
      if (mode === 'wire-start' && !this.start.moved) return; // a click: keep drawing, clicks add corners
      if (real || mode === 'wire-start') this.finishWire(t); else this.addCorner(t);
    }
  }
  inside(e) { const r = this.svg.getBoundingClientRect(); return e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom; }

  // ---- wiring
  snapTo(p) { return this.hit(p, { parts: false }) || { x: snap(p.x), y: snap(p.y) }; }
  beginWire(from) { this.wiring = { from, pts: [], to: from }; this.mode = 'wire-start'; this.setHover(null); this.svg.classList.add('wiring'); this.schedule(); }
  addCorner(t) { const w = this.wiring, last = w.pts[w.pts.length - 1]; if (last && last.x === t.x && last.y === t.y) this.finishWire(t); else w.pts.push({ x: t.x, y: t.y }); this.schedule(); }
  finishWire(to) {
    const { from, pts } = this.wiring; this.stopWire();
    if (from.x === to.x && from.y === to.y && !pts.length) return;
    const last = pts[pts.length - 1], bends = last && last.x === to.x && last.y === to.y ? pts.slice(0, -1) : pts;
    this.store.edit((d) => { const a = D.resolveEnd(d, from), b = D.resolveEnd(d, to); D.addWire(d, a, b, bends); });
  }
  stopWire() { this.wiring = null; this.svg.classList.remove('wiring'); this.schedule(); }
  setWireTool(on) { this.wireTool = on; this.onwire?.(on); if (!on && this.wiring) this.stopWire(); this.schedule(); }

  // ---- placing parts
  beginPlace(key, e) { this.cancel(); const t = template(key); this.placing = { key, ...t, id: 'ghost', ref: '', rot: 0, flip: false, x: 0, y: 0, shown: false, dragged: true, from: { x: e.clientX, y: e.clientY } }; this.schedule(); }
  drop(p) {
    const g = this.placing; this.placing = null;
    const id = this.store.edit((d) => { const n = D.addPart(d, g.key, snap(p.x), snap(p.y), g.rot, {}, g.flip); D.attachPins(d, n); return n; });
    this.store.select([id]); this.svg.focus({ preventScroll: true });
  }

  /** Abandon the gesture in progress. Returns true if there was one. */
  cancel() {
    const busy = this.placing || this.wiring || this.mode;
    this.placing = null; this.box = null; if (this.wiring) this.stopWire();
    if (this.mode === 'drag' || this.mode === 'segment') this.store.cancel();
    this.mode = null; this.svg.classList.remove('pan'); this.schedule(); return !!busy;
  }

  // ---- commands
  rotate(flip = false) {
    if (this.placing) { if (flip) this.placing.flip = !this.placing.flip; else this.placing.rot = (this.placing.rot + 1) % 4; this.schedule(); return; }
    const ids = [...this.store.selection]; if (ids.some((i) => this.doc.components[i])) this.store.edit((d) => D.turnItems(d, ids, flip));
  }
  remove() { const ids = [...this.store.selection]; if (ids.length) { this.store.edit((d) => D.removeItems(d, ids)); this.store.select([]); } }
  copy() { const c = D.copyItems(this.doc, [...this.store.selection]); if (Object.keys(c.components).length) { this.clip = c; this.offset = 0; } }
  paste() { if (!this.clip) return; this.offset += 20; const o = this.offset, ids = this.store.edit((d) => D.pasteItems(d, this.clip, o, o)); this.store.select(ids); }
  duplicate() { const keep = this.clip, o = this.offset; this.clip = null; this.copy(); if (this.clip) this.paste(); this.clip = keep || this.clip; this.offset = keep ? o : this.offset; }
  selectAll() { this.store.select([...Object.keys(this.doc.components), ...Object.keys(this.doc.wires), ...Object.keys(this.doc.junctions)]); }
  nudge(dx, dy) { const ids = [...this.store.selection]; if (ids.length) this.store.edit((d) => D.moveItems(d, ids, dx * GRID, dy * GRID), 'nudge'); }

  setHover(h) {
    const id = h ? JSON.stringify([h.part, h.pin, h.junction, h.wire, h.body, h.seg]) : null; if (id === this.hoverId) return;
    this.hoverId = id; this.hover = h; const cl = this.svg.classList, c = h && this.doc.components[h.part || h.body];
    const s = h?.wire && h.path, vertical = s && s[h.seg].x === s[h.seg + 1].x;
    cl.toggle('pin', !!(h && (h.part || h.junction))); cl.toggle('over', !!h?.body); cl.toggle('col', !!(s && vertical)); cl.toggle('row', !!(s && !vertical));
    this.hint.textContent = h?.part ? `${c.ref}: ${LIBRARY[c.type].terminals[h.pin].name}. Drag to wire.` : h?.junction ? 'Drag to add a wire.' : h?.wire ? 'Drag to move this section. Drop a part on it to insert it.' : '';
    this.schedule();
  }

  // ---- drawing
  partSvg(c, cls = '') {
    const v = LIBRARY[c.type], b = boxOf({ ...c, x: 0, y: 0 }), value = v.value(c.params), tall = pinAt(c, 0).dy !== 0 && c.type !== 'OPAMP';
    let text = '';
    if (c.type === 'OPAMP') text = `<text class="ref" x="${b.x + b.w - 14}" y="${b.y + 10}">${esc(c.ref)}</text>`;
    else if (c.type === 'IN' || c.type === 'OUT') text = `<text class="ref" text-anchor="middle" x="${b.x + b.w / 2}" y="${b.y - 6}">${c.type === 'IN' ? 'Input' : 'Output'}</text>`;
    else if (c.type !== 'GND') {
      const pinsUp = c.type === 'POT' && (c.flip ? 4 - c.rot : c.rot) % 4;
      if (tall) { const left = c.type === 'POT' && pinAt({ ...c, x: 0, y: 0 }, 1).x > 0, x = left ? b.x - 4 : b.x + b.w + (c.type === 'D' && c.params.model.startsWith('LED') ? 13 : 5), an = left ? 'end' : 'start'; text = `<text class="ref" x="${x}" y="-2" text-anchor="${an}">${esc(c.ref)}</text><text x="${x}" y="11" text-anchor="${an}">${esc(value)}</text>`; }
      else if (c.type === 'POT') { const y = pinsUp === 2 ? b.y - 17 : b.y + b.h + 12; text = `<text class="ref" text-anchor="middle" y="${y}">${esc(c.ref)}</text><text text-anchor="middle" y="${y + 13}">${esc(value)}</text>`; }
      else text = `<text class="ref" text-anchor="middle" y="${b.y - 5}">${esc(c.ref)}</text><text text-anchor="middle" y="${b.y + b.h + 13}">${esc(value)}</text>`;
    }
    const sel = cls.includes('sel') ? `<rect class="halo" x="${b.x - 5}" y="${b.y - 5}" width="${b.w + 10}" height="${b.h + 10}" rx="4"/>` : '';
    return `<g class="part-${c.type} ${cls}" data-id="${c.id}" transform="translate(${c.x} ${c.y})">${sel}<g transform="rotate(${c.rot * 90})${c.flip ? ' scale(-1 1)' : ''}">${symbolOf(c)}</g>${text}</g>`;
  }
  render() {
    const d = this.doc, sel = this.store.selection, boxes = Object.values(d.components).map(boxOf), out = [];
    this.world.setAttribute('transform', `translate(${this.view.x} ${this.view.y}) scale(${this.view.k})`);
    let lit = null; const net = D.nets(d);
    const h = this.hover; if (h && (h.part ? d.components[h.part] : h.junction ? d.junctions[h.junction] : d.wires[h.wire])) lit = net.find(h.wire ? net.key(d.wires[h.wire].a) : net.key(h));
    const count = {};
    for (const w of Object.values(d.wires)) {
      for (const e of [w.a, w.b]) { const k = net.key(e); count[k] = (count[k] || 0) + 1; }
      out.push(`<path class="wire${lit && net.find(net.key(w.a)) === lit ? ' net' : ''}${sel.has(w.id) ? ' sel' : ''}" data-id="${w.id}" d="${line(wirePath(d, w, boxes))}"/>`);
    }
    for (const c of Object.values(d.components)) out.push(this.partSvg(c, `${sel.has(c.id) ? 'sel ' : ''}${this.marks[c.id] || ''}`));
    for (const c of Object.values(d.components)) LIBRARY[c.type].terminals.forEach((_, i) => { const n = count[`${c.id}.${i}`] || 0, p = pinAt(c, i); if (n > 1) out.push(`<circle class="dot" cx="${p.x}" cy="${p.y}" r="3.4"/>`); else if (!n) out.push(`<circle class="pin" cx="${p.x}" cy="${p.y}" r="2.6"/>`); });
    for (const j of Object.values(d.junctions)) out.push(count[j.id] > 1 ? `<circle class="dot" cx="${j.x}" cy="${j.y}" r="3.4"/>` : `<circle class="loose" cx="${j.x}" cy="${j.y}" r="3"/>`);
    this.items.innerHTML = out.join('');

    const o = [], ring = (p) => `<circle class="snap" cx="${p.x}" cy="${p.y}" r="7"/>`;
    if (this.box) o.push(`<rect class="box" x="${this.box.x}" y="${this.box.y}" width="${this.box.w}" height="${this.box.h}"/>`);
    if (this.wiring) {
      const w = this.wiring, end = (t) => (t.part ? pinAt(d.components[t.part], t.pin) : { x: t.x, y: t.y });
      if (!w.from.part || d.components[w.from.part]) { o.push(`<path class="preview" d="${line(wirePath(d, { a: end(w.from), b: end(w.to), pts: w.pts }, boxes))}"/>`); if (w.to.part || w.to.junction || w.to.wire) o.push(ring(w.to)); }
    } else if (h?.part && d.components[h.part]) o.push(ring(pinAt(d.components[h.part], h.pin))); else if (h?.junction && d.junctions[h.junction]) o.push(ring(d.junctions[h.junction]));
    const g = this.placing;
    if (g?.shown) { o.push(`<g class="ghost">${this.partSvg(g, 'sel')}</g>`); this.joins(g, o, ring); }
    if (this.mode === 'drag' && this.dx !== undefined) for (const id of sel) if (d.components[id]) this.joins(d.components[id], o, ring, id);
    this.over.innerHTML = o.join('');
  }
  /** Ring every free pin that would connect if the part were dropped here. */
  joins(c, o, ring, id = null) {
    const d = this.doc;
    LIBRARY[c.type].terminals.forEach((_, i) => {
      if (id && D.wiresAt(d, { part: id, pin: i }).length) return;
      const p = pinAt(c, i), at = (q) => q.x === p.x && q.y === p.y;
      const hit = Object.values(d.components).some((x) => x.id !== id && LIBRARY[x.type].terminals.some((__, k) => at(pinAt(x, k)))) || Object.values(d.junctions).some(at) || Object.values(d.wires).some((w) => nearest(wirePath(d, w), p.x, p.y).d === 0);
      if (hit) o.push(ring(p));
    });
  }
}
