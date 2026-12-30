// Saved projects in localStorage. Every key is prefixed because all GitHub
// Pages sites of one account share the same origin.
import { toText, fromText } from './format.js';

const P = 'pedal-simulator:', KEY = (id) => `${P}project:${id}`;
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } }; // storage full or blocked

export function listProjects() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i); if (!k.startsWith(`${P}project:`)) continue;
      try { const r = JSON.parse(localStorage.getItem(k)); out.push({ id: k.slice(KEY('').length), name: String(r.name), updated: Number(r.updated) }); } catch { /* skip unreadable entries */ }
    }
  } catch { /* storage unavailable */ }
  return out.sort((a, b) => b.updated - a.updated);
}
export function saveProject(id, doc) { const key = id || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; return put(KEY(key), JSON.stringify({ name: doc.name, updated: Date.now(), file: toText(doc) })) ? key : null; }
export function loadProject(id) { return fromText(JSON.parse(get(KEY(id))).file); }
export function deleteProject(id) { localStorage.removeItem(KEY(id)); }
export function autosave(doc, id) { return put(`${P}autosave`, JSON.stringify({ id, file: toText(doc) })); }
export function restore() { try { const r = JSON.parse(get(`${P}autosave`)); return { id: r.id || null, doc: fromText(r.file) }; } catch { return null; } }
export const prefs = {
  read() { try { return JSON.parse(get(`${P}prefs`)) || {}; } catch { return {}; } },
  write(v) { put(`${P}prefs`, JSON.stringify({ ...this.read(), ...v })); },
};
