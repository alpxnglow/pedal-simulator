// Project file format, version 1. Documented in docs/file-format.md.
import { LIBRARY } from '../components/library.js';
import { DEFAULTS } from '../../simulation/models.js';
import { newDoc, normalize } from './document.js';

export const FORMAT = 'pedal-simulator', VERSION = 1;

export function toFile(doc) {
  const list = (o) => Object.values(o);
  return { format: FORMAT, version: VERSION, name: doc.name, about: doc.about || '', components: list(doc.components), junctions: list(doc.junctions), wires: list(doc.wires), settings: doc.settings || {} };
}
export const toText = (doc) => JSON.stringify(toFile(doc), null, 2);

class FileError extends Error {}
const need = (ok, msg) => { if (!ok) throw new FileError(msg); };
const num = (v, what) => { need(typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6, `${what} is not a valid number.`); return v; };
const ID = /^[a-z]\d{1,9}$/;

/** Validate untrusted file content and build a document. Throws with a readable message. */
export function fromFile(f) {
  need(f && typeof f === 'object' && f.format === FORMAT, 'This is not a Pedal Simulator project.');
  need(Number.isInteger(f.version) && f.version >= 1, 'The project has no version number.');
  need(f.version <= VERSION, `This project was saved by a newer version (format ${f.version}).`);
  for (const k of ['components', 'junctions', 'wires']) need(Array.isArray(f[k]) && f[k].length <= 1000, `The list of ${k} is missing or too long.`);
  const doc = newDoc(String(f.name || 'Untitled pedal').slice(0, 80)); doc.about = String(f.about || '').slice(0, 2000);
  let max = 0;
  const claim = (id, letter) => { need(typeof id === 'string' && ID.test(id) && id[0] === letter, `Invalid id ${JSON.stringify(id)}.`); need(!doc.components[id] && !doc.junctions[id] && !doc.wires[id], `Duplicate id ${id}.`); max = Math.max(max, Number(id.slice(1))); return id; };
  for (const c of f.components) {
    const id = claim(c?.id, 'c'), lib = Object.hasOwn(LIBRARY, c.type) ? LIBRARY[c.type] : null;
    need(lib && !lib.alias, `Unknown part type ${JSON.stringify(c.type)}.`);
    const base = DEFAULTS[c.type] || {}, params = { ...base };
    for (const [k, v] of Object.entries(c.params || {})) {
      if (!Object.hasOwn(base, k)) continue;
      need(typeof v === typeof base[k] && (typeof v !== 'number' || Number.isFinite(v)), `${c.ref || id}: ${k} is invalid.`);
      const opts = lib.params.find((p) => p.key === k)?.options;
      need(!opts || opts.some(([o]) => o === v), `${c.ref || id}: ${k} has an unknown option.`);
      params[k] = v;
    }
    doc.components[id] = { id, type: c.type, ref: String(c.ref || id).slice(0, 12), x: num(c.x, `${id} x`), y: num(c.y, `${id} y`), rot: [0, 1, 2, 3].includes(c.rot) ? c.rot : 0, flip: c.flip === true, params };
  }
  for (const j of f.junctions) { const id = claim(j?.id, 'j'); doc.junctions[id] = { id, x: num(j.x, `${id} x`), y: num(j.y, `${id} y`) }; }
  const end = (e, w) => {
    if (e?.junction !== undefined) { need(Object.hasOwn(doc.junctions, e.junction), `Wire ${w} refers to a missing junction.`); return { junction: e.junction }; }
    need(e && Object.hasOwn(doc.components, e.part) && Number.isInteger(e.pin) && LIBRARY[doc.components[e.part].type].terminals[e.pin], `Wire ${w} refers to a missing terminal.`);
    return { part: e.part, pin: e.pin };
  };
  for (const w of f.wires) {
    const id = claim(w?.id, 'w'); need(w.pts === undefined || (Array.isArray(w.pts) && w.pts.length < 200), `Wire ${id} has invalid bends.`);
    doc.wires[id] = { id, a: end(w.a, id), b: end(w.b, id), pts: (w.pts || []).map((p) => ({ x: num(p?.x, id), y: num(p?.y, id) })) };
  }
  if (f.settings && typeof f.settings === 'object' && !Array.isArray(f.settings)) doc.settings = cleanSettings(f.settings);
  doc.nextId = max + 1;
  return normalize(doc);
}

const KINDS = ['guitar', 'sine', 'square', 'triangle', 'noise', 'sweep'];
/** Keep only known settings inside safe ranges. */
export function cleanSettings(s) {
  const o = {}, n = (k, lo, hi) => { if (typeof s[k] === 'number' && Number.isFinite(s[k])) o[k] = Math.min(hi, Math.max(lo, s[k])); };
  if (KINDS.includes(s.kind)) o.kind = s.kind;
  if (typeof s.pattern === 'string' && /^[a-z]{1,20}$/.test(s.pattern)) o.pattern = s.pattern;
  n('tempo', 40, 240); n('intensity', 0.1, 1); n('freq', 20, 20000); n('level', 0, 4); n('wet', 0, 1);
  if ([1, 2, 4, 8].includes(s.oversample)) o.oversample = s.oversample;
  return o;
}
export function fromText(text) {
  let f; try { f = JSON.parse(text); } catch { throw new FileError('The file is not valid JSON.'); }
  return fromFile(f);
}
