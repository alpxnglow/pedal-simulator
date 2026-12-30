// Holds the current document, selection and undo history, and notifies listeners.
import { clone, normalize } from './document.js';

const LIMIT = 200;

export class Store {
  constructor(doc) { this.doc = doc; this.selection = new Set(); this.past = []; this.future = []; this.base = null; this.mergeKey = null; this.mergeTime = 0; this.listeners = new Set(); this.dirty = false; }
  on(fn) { this.listeners.add(fn); }
  emit(what) { for (const f of this.listeners) f(what); }

  /** One undoable edit. Edits sharing a key within a second (a slider drag) merge into one step. */
  edit(fn, key = null) {
    const now = performance.now(), merge = key && key === this.mergeKey && now - this.mergeTime < 1000;
    const next = clone(this.doc), result = fn(next); normalize(next);
    if (!merge) this.push(this.doc);
    this.mergeKey = key; this.mergeTime = now; this.set(next); return result;
  }
  push(doc) { this.past.push(doc); if (this.past.length > LIMIT) this.past.shift(); this.future = []; }
  set(doc) { this.doc = doc; this.dirty = true; for (const id of this.selection) if (!this.has(id)) this.selection.delete(id); this.emit('doc'); }
  has(id) { return this.doc.components[id] || this.doc.wires[id] || this.doc.junctions[id]; }

  // Dragging: begin, any number of live() calls computed from the starting document, then commit or cancel.
  begin() { this.base = this.doc; }
  live(fn) { const next = clone(this.base); fn(next); this.set(next); }
  commit(fn) { const base = this.base; this.base = null; this.mergeKey = null; if (this.doc === base) return; const next = clone(this.doc); fn?.(next); normalize(next); this.push(base); this.set(next); }
  cancel() { if (this.base) { const b = this.base; this.base = null; this.set(b); } }

  undo() { if (!this.past.length || this.base) return; this.future.push(this.doc); this.mergeKey = null; this.set(this.past.pop()); }
  redo() { if (!this.future.length || this.base) return; this.past.push(this.doc); this.mergeKey = null; this.set(this.future.pop()); }
  load(doc) { this.past = []; this.future = []; this.base = null; this.mergeKey = null; this.selection.clear(); this.set(doc); this.dirty = false; this.emit('load'); }
  select(ids, add = false) { if (!add) this.selection.clear(); for (const id of ids) this.selection.add(id); this.emit('selection'); }
  toggle(id) { if (!this.selection.delete(id)) this.selection.add(id); this.emit('selection'); }
}
