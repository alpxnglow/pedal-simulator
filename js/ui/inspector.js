// Right-hand panel: properties of the selected part and circuit messages.
import { LIBRARY } from '../components/library.js';
import { DIODES } from '../../simulation/models.js';
import { parseValue, formatValue } from '../../simulation/units.js';
import { esc } from '../editor/editor.js';

const MODEL_KEYS = ['is', 'n', 'rs'];

export class Inspector {
  constructor(root, store, commands) {
    this.root = root; this.store = store; this.commands = commands; this.shape = null;
    store.on(() => this.update());
    root.addEventListener('input', (e) => { if (e.target.type === 'range') this.slide(e.target); });
    root.addEventListener('change', (e) => { if (e.target.type !== 'range') this.commit(e.target); });
    root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { this.commit(e.target); e.target.select?.(); } });
    root.addEventListener('click', (e) => { const c = e.target.closest('[data-cmd]'); if (c) commands[c.dataset.cmd](); });
  }
  part() { const ids = [...this.store.selection].filter((i) => this.store.doc.components[i]); return ids.length === 1 && this.store.selection.size === 1 ? this.store.doc.components[ids[0]] : null; }
  fields(c) { return LIBRARY[c.type].params.filter((p) => !p.when || p.when(c.params)); }

  update() {
    const c = this.part(), n = this.store.selection.size;
    const shape = c ? `${c.id}:${this.fields(c).map((f) => f.key)}` : n ? `many${n}` : `doc${this.store.doc.name}${this.store.doc.about}${Object.keys(this.store.doc.components).length > 0}`;
    if (shape !== this.shape) { this.shape = shape; this.root.innerHTML = c ? this.partHtml(c) : n ? this.manyHtml(n) : this.docHtml(); }
    if (c) this.sync(c);
  }
  docHtml() {
    const d = this.store.doc, empty = !Object.keys(d.components).length;
    return `<h2>${esc(d.name)}</h2>${d.about ? d.about.split('\n').map((t) => `<p>${esc(t)}</p>`).join('') : ''}<p>${empty ? 'Drag parts from the left onto the canvas. Start with an audio input and an audio output, then drag between terminals to wire them.' : 'Select a part to change its value. The sound follows as you edit.'}</p>`;
  }
  manyHtml(n) { const wire = n === 1; return `<h2>${wire ? 'Wire' : `${n} items selected`}</h2><div class="actions">${wire ? '' : '<button data-cmd="rotate">Rotate</button><button data-cmd="duplicate">Duplicate</button>'}<button data-cmd="remove">Delete</button></div>`; }
  partHtml(c) {
    const lib = LIBRARY[c.type], name = !['GND', 'IN', 'OUT'].includes(c.type);
    return `<h2>${esc(lib.name)}</h2><div class="actions"><button data-cmd="rotate">Rotate</button><button data-cmd="duplicate">Duplicate</button><button data-cmd="remove">Delete</button></div>
      ${name ? '<div class="prop"><label for="f-ref">Label</label><input id="f-ref" data-ref maxlength="12" spellcheck="false"></div>' : ''}
      ${this.fields(c).map((f) => `<div class="prop"><label for="f-${f.key}">${f.label}</label>${f.options ? `<select id="f-${f.key}" data-key="${f.key}">${f.options.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select>` : `<input id="f-${f.key}" class="num" data-key="${f.key}" spellcheck="false" autocomplete="off"><input type="range" data-key="${f.key}" min="0" max="1" step="${f.percent ? 0.01 : 0.001}" aria-label="${f.label}"><div class="err" hidden></div>`}</div>`).join('')}<p>${esc(lib.info)}</p>`;
  }
  sync(c) {
    const ref = this.root.querySelector('[data-ref]'); if (ref && ref !== document.activeElement) ref.value = c.ref;
    for (const f of this.fields(c)) for (const el of this.root.querySelectorAll(`[data-key="${f.key}"]`)) {
      const v = c.params[f.key];
      if (el.type === 'range') { if (!this.sliding) el.value = f.log ? Math.log(v / f.min) / Math.log(f.max / f.min) : (v - f.min) / (f.max - f.min); }
      else if (f.options) el.value = v;
      else if (el !== document.activeElement || this.force) { el.value = f.percent ? `${Math.round(v * 100)}%` : formatValue(v, f.unit, 4); el.removeAttribute('aria-invalid'); el.parentNode.querySelector('.err').hidden = true; }
    }
  }
  apply(key, value, merge) {
    const c = this.part(); if (!c || c.params[key] === value) return;
    this.store.edit((d) => {
      const p = d.components[c.id].params; p[key] = value;
      if (c.type === 'D') { if (key === 'model') Object.assign(p, DIODES[value]); else if (MODEL_KEYS.includes(key)) p.model = 'Custom'; }
    }, merge ? `${c.id}.${key}` : null);
  }
  slide(el) {
    const f = LIBRARY[this.part().type].params.find((p) => p.key === el.dataset.key), t = Number(el.value);
    const v = f.log ? f.min * Math.pow(f.max / f.min, t) : f.min + (f.max - f.min) * t;
    this.sliding = true; this.apply(f.key, f.percent ? v : Number(v.toPrecision(3)), true); this.sliding = false;
  }
  commit(el) {
    const c = this.part(); if (!c) return;
    if ('ref' in el.dataset) { const v = el.value.trim(); if (v && v !== c.ref) this.store.edit((d) => { d.components[c.id].ref = v; }); return; }
    const f = LIBRARY[c.type].params.find((p) => p.key === el.dataset.key); if (!f) return;
    if (f.options) { this.apply(f.key, el.value); return; }
    let v = f.percent ? parseFloat(el.value) / 100 : parseValue(el.value), msg = '';
    if (!Number.isFinite(v)) msg = 'Enter a number such as 4.7k, 47n or 1M.';
    else if (f.percent) v = Math.min(1, Math.max(0, v));
    else if (f.log && v <= 0) msg = 'Must be greater than zero.';
    else if (!f.log && (v < f.min || v > f.max * 10)) msg = `Must be between ${f.min} and ${f.max * 10}${f.unit && ` ${f.unit}`}.`;
    const err = el.parentNode.querySelector('.err'); err.textContent = msg; err.hidden = !msg; el.toggleAttribute('aria-invalid', !!msg); if (msg) { el.setAttribute('aria-invalid', 'true'); return; }
    this.apply(f.key, v); this.force = true; this.sync(this.part()); this.force = false;
  }
}

export function renderMessages(root, issues, select) {
  root.innerHTML = issues.map((i, k) => `<button class="msg ${i.level}" data-k="${k}">${esc(i.message)}</button>`).join('');
  root.onclick = (e) => { const b = e.target.closest('.msg'); if (b && issues[b.dataset.k].ids.length) select(issues[b.dataset.k].ids); };
}
