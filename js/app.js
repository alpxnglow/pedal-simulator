// Application entry point: connects the document, editor, audio engine and instruments.
import { Store } from './state/store.js';
import { newDoc, toNetlist } from './state/document.js';
import { fromText, toText } from './state/format.js';
import * as storage from './state/storage.js';
import { Editor, esc } from './editor/editor.js';
import { Inspector, renderMessages } from './ui/inspector.js';
import { LIBRARY, CATEGORIES, template, symbolOf } from './components/library.js';
import { compile } from '../simulation/compile.js';
import { formatValue } from '../simulation/units.js';
import { AudioEngine } from '../audio/engine.js';
import { PATTERNS } from '../audio/patterns.js';
import { Scope } from '../visualization/scope.js';
import { Spectrum } from '../visualization/spectrum.js';

const $ = (id) => document.getElementById(id);
const store = new Store(newDoc()), engine = new AudioEngine();
let projectId = null, valid = false, lastNet = '', stats = null;
const DEFAULT_SETTINGS = { kind: 'guitar', pattern: 'riff', tempo: 112, intensity: 0.7, freq: 220, level: 1, wet: 1, oversample: 4 };
const settings = { ...DEFAULT_SETTINGS };

function toast(text) { const t = $('toast'); t.textContent = text; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); }
/** Small modal. Resolves to the text (or true) on OK and null on cancel. */
function ask(title, { text = '', value = null, ok = 'OK' } = {}) {
  $('ask-title').textContent = title; $('ask-text').textContent = text; $('ask-text').hidden = !text; $('ask-ok').textContent = ok;
  const input = $('ask-input'); input.hidden = value === null; input.value = value ?? ''; const d = $('ask'); d.returnValue = ''; d.showModal(); (value === null ? $('ask-ok') : input).focus(); input.select();
  return new Promise((r) => { d.onclose = () => r(d.returnValue === 'ok' ? (value === null ? true : input.value.trim() || null) : null); });
}
$('ask-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('ask').close('ok'); } });

// ---- editor
const editor = new Editor($('canvas'), store, { hint: $('hint'), onwire: (on) => $('wire').setAttribute('aria-pressed', on) });
const commands = { rotate: () => editor.rotate(), remove: () => editor.remove(), duplicate: () => editor.duplicate() };
new Inspector($('inspector'), store, commands);

/** Compile the schematic and hand it to the audio engine. Runs at most once per frame. */
function applyCircuit(fresh) {
  const net = toNetlist(store.doc, { guitar: settings.kind === 'guitar' }), key = JSON.stringify(net);
  if (key === lastNet && !fresh) return;
  lastNet = key;
  const { program, issues } = compile(net), empty = !net.components.length;
  if (program) { engine.setCircuit(program); valid = true; } else if (fresh || !valid || empty) { engine.setCircuit(null); valid = false; }
  const input = net.components.find((c) => c.type === 'IN'); engine.setDry(input ? input.params : { source: settings.kind === 'guitar' ? 'pickup' : 'ideal' });
  editor.marks = {}; for (const i of issues) if (i.level !== 'warning') for (const id of i.ids) editor.marks[id] = i.level === 'error' ? 'error' : editor.marks[id] || 'idle';
  editor.schedule();
  renderMessages($('messages'), empty ? [] : issues, (ids) => store.select(ids));
  const b = $('banner'), first = issues.find((i) => i.level === 'error'); b.hidden = !!program || empty;
  if (first) b.textContent = `${valid ? 'Edits not applied yet, still playing the last working circuit. ' : 'Silent for now. '}${first.message}`;
}
let queued = false, fresh = false;
store.on((what) => {
  if (what === 'load') fresh = true;
  if (what === 'selection') { for (const id of ['rotate', 'flip', 'delete']) $(id).disabled = !store.selection.size; return; }
  $('undo').disabled = !store.past.length; $('redo').disabled = !store.future.length;
  if (document.activeElement !== $('name')) $('name').value = store.doc.name;
  if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; const f = fresh; fresh = false; applyCircuit(f); }); }
  clearTimeout(store.saveTimer); store.saveTimer = setTimeout(saveDraft, 400);
});
function saveDraft() { store.doc.settings = { ...settings }; storage.autosave(store.doc, projectId); }
window.addEventListener('pagehide', saveDraft);

// ---- library
function buildLibrary(filter = '') {
  const q = filter.trim().toLowerCase(), icon = (key) => { const t = template(key); return `<svg viewBox="-44 -32 88 64" aria-hidden="true">${symbolOf(t)}</svg>`; };
  $('library').innerHTML = CATEGORIES.map((cat) => {
    const parts = Object.entries(LIBRARY).filter(([, l]) => l.category === cat && (!q || `${l.name} ${l.keywords}`.toLowerCase().includes(q)));
    return parts.length ? `<div class="library-group"><h2>${cat}</h2>${parts.map(([k, l]) => `<button class="part" data-part="${k}">${icon(k)}${l.name}</button>`).join('')}</div>` : '';
  }).join('') + (examples.length ? `<div class="library-group"><h2>Example circuits</h2>${examples.map((e, i) => (!q || e.name.toLowerCase().includes(q) ? `<button class="example" data-example="${i}" title="${esc(e.name)}">${esc(e.name)}</button>` : '')).join('')}</div>` : '');
}
let examples = [];
$('search').addEventListener('input', (e) => buildLibrary(e.target.value));
$('library').addEventListener('pointerdown', (e) => { const b = e.target.closest('[data-part]'); if (b && e.button === 0) { e.preventDefault(); b.releasePointerCapture?.(e.pointerId); editor.beginPlace(b.dataset.part, e); } });
$('library').addEventListener('click', (e) => {
  const x = e.target.closest('[data-example]'); if (x) { openExample(examples[x.dataset.example]); return; }
  const b = e.target.closest('[data-part]'); if (b && e.detail === 0) { editor.beginPlace(b.dataset.part, { clientX: 0, clientY: 0 }); editor.drop(editor.toWorld((() => { const r = $('canvas').getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; })())); } // keyboard activation
});
const fetchDoc = async (e) => fromText(await (await fetch(new URL(`../examples/${e.file}`, import.meta.url))).text());
async function openExample(e) { if (await mayDiscard()) { try { loadDoc(await fetchDoc(e), null); } catch { toast('That example could not be loaded.'); } } }

// ---- projects
async function mayDiscard() { return !store.dirty || !Object.keys(store.doc.components).length || !!(await ask('Discard unsaved changes?', { text: `“${store.doc.name}” has changes that are not saved.`, ok: 'Discard' })); }
function loadDoc(doc, id) {
  projectId = id; Object.assign(settings, DEFAULT_SETTINGS, doc.settings); if (!PATTERNS[settings.pattern]) settings.pattern = 'riff';
  store.load(doc); showSettings(); applySettings(); saveDraft();
}
async function save() {
  if (!projectId) { const name = await ask('Save project', { text: 'Stored in this browser.', value: store.doc.name, ok: 'Save' }); if (!name) return; if (name !== store.doc.name) store.edit((d) => { d.name = name; }); }
  saveDraft(); const id = storage.saveProject(projectId, store.doc);
  if (id) { projectId = id; store.dirty = false; saveDraft(); toast(`Saved “${store.doc.name}”`); } else toast('This browser has no space left. Export a file instead.');
}
function showProjects() {
  const list = storage.listProjects(), box = $('project-list');
  box.innerHTML = list.length ? list.map((p) => `<div class="project" data-id="${esc(p.id)}"><button type="button" class="open">${esc(p.name)}</button><time>${new Date(p.updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time><button type="button" class="ren">Rename</button><button type="button" class="dup">Duplicate</button><button type="button" class="del">Delete</button></div>`).join('') : '<p>Nothing saved yet.</p>';
  if (!$('projects').open) $('projects').showModal();
}
$('project-list').addEventListener('click', async (e) => {
  const row = e.target.closest('.project'), b = e.target.closest('button'); if (!row || !b) return; const id = row.dataset.id;
  try {
    const doc = storage.loadProject(id);
    if (b.className === 'open') { if (await mayDiscard()) { $('projects').close(); loadDoc(doc, id); } }
    else if (b.className === 'ren') { const name = await ask('Rename project', { value: doc.name, ok: 'Rename' }); if (name) { doc.name = name; storage.saveProject(id, doc); if (id === projectId) store.edit((d) => { d.name = name; }); } showProjects(); }
    else if (b.className === 'dup') { doc.name = `${doc.name} copy`.slice(0, 80); storage.saveProject(null, doc); showProjects(); }
    else if (await ask(`Delete “${doc.name}”?`, { text: 'This cannot be undone.', ok: 'Delete' })) { storage.deleteProject(id); if (id === projectId) { projectId = null; store.dirty = true; } showProjects(); }
  } catch { if (b.className === 'del') { if (await ask('Delete this unreadable project?', { ok: 'Delete' })) storage.deleteProject(id); showProjects(); } else toast('That project could not be read.'); }
});
function exportFile() {
  saveDraft(); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([toText(store.doc)], { type: 'application/json' }));
  a.download = `${store.doc.name.replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'pedal'}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function importFile(file) { if (!file) return; try { if (file.size > 5e6) throw new Error('The file is too large.'); const doc = fromText(await file.text()); if (await mayDiscard()) { loadDoc(doc, null); store.dirty = true; toast(`Imported “${doc.name}”`); } } catch (e) { toast(e.message); } }
$('new').onclick = async () => { if (await mayDiscard()) loadDoc(newDoc(), null); };
$('open').onclick = showProjects; $('save').onclick = save; $('export').onclick = exportFile; $('import').onclick = () => $('file').click();
$('file').onchange = (e) => { importFile(e.target.files[0]); e.target.value = ''; };
window.addEventListener('dragover', (e) => e.preventDefault()); window.addEventListener('drop', (e) => { e.preventDefault(); importFile(e.dataTransfer.files[0]); });
$('name').addEventListener('change', (e) => { const v = e.target.value.trim(); if (v) store.edit((d) => { d.name = v; }); else e.target.value = store.doc.name; });

// ---- audio controls
const toneKinds = ['sine', 'square', 'triangle'], prefs = { volume: 0.8, speaker: true, trackpad: false, timebase: '20', ...storage.prefs.read() };
$('signal').innerHTML = `<optgroup label="Guitar">${Object.entries(PATTERNS).map(([k, p]) => `<option value="guitar:${k}">${p.name}</option>`).join('')}</optgroup><optgroup label="Test signals"><option value="sine">Sine wave</option><option value="square">Square wave</option><option value="triangle">Triangle wave</option><option value="noise">White noise</option><option value="sweep">Frequency sweep</option></optgroup>`;
function showSettings() {
  const s = settings, out = (id, v) => { $(id).nextElementSibling.textContent = v; };
  $('signal').value = s.kind === 'guitar' ? `guitar:${s.pattern}` : s.kind;
  $('tempo').value = s.tempo; out('tempo', s.tempo); $('intensity').value = s.intensity; out('intensity', `${Math.round(s.intensity * 100)}%`);
  $('freq').value = Math.log10(s.freq); out('freq', formatValue(s.freq, 'Hz').replace(' ', '')); $('level').value = s.level; out('level', `${s.level.toFixed(2)}×`); $('wet').value = s.wet; out('wet', `${Math.round(s.wet * 100)}%`);
  $('oversample').value = s.oversample;
  for (const el of document.querySelectorAll('[data-for]')) el.hidden = el.dataset.for !== (s.kind === 'guitar' ? 'guitar' : toneKinds.includes(s.kind) ? 'tone' : '');
}
function applySettings() {
  const { kind, pattern, tempo, intensity, freq, level } = settings;
  engine.setSignal({ kind, pattern, tempo, intensity, freq, level }); engine.setMix({ wet: settings.wet }); if (engine.oversample !== settings.oversample) engine.setOversample(settings.oversample);
}
function change(patch) { const guitar = settings.kind; Object.assign(settings, patch); showSettings(); applySettings(); if (guitar !== settings.kind) applyCircuit(false); clearTimeout(store.saveTimer); store.saveTimer = setTimeout(saveDraft, 400); }
$('signal').onchange = (e) => { const [kind, pattern] = e.target.value.split(':'); change(pattern ? { kind, pattern, tempo: PATTERNS[pattern].tempo } : { kind }); };
let renderTimer; // re-rendering the guitar is deferred until the slider rests
for (const id of ['tempo', 'intensity']) $(id).oninput = (e) => { settings[id] = Number(e.target.value); showSettings(); clearTimeout(renderTimer); renderTimer = setTimeout(() => change({}), 180); };
$('freq').oninput = (e) => change({ freq: Number((10 ** e.target.value).toPrecision(3)) });
$('level').oninput = (e) => change({ level: Number(e.target.value) }); $('wet').oninput = (e) => change({ wet: Number(e.target.value) }); $('oversample').onchange = (e) => change({ oversample: Number(e.target.value) });

const press = (id, on) => $(id).setAttribute('aria-pressed', on);
async function togglePlay() {
  const on = !engine.playing; $('play').classList.toggle('on', on); $('play').querySelector('span').textContent = on ? 'Pause' : 'Play';
  try { if (on) await engine.play(); else await engine.pause(); } catch (e) { console.error(e); $('play').classList.remove('on'); $('play').querySelector('span').textContent = 'Play'; toast('Audio could not start in this browser.'); }
}
function toggleBypass() { engine.setMix({ bypass: !engine.mix.bypass }); press('bypass', engine.mix.bypass); }
function setSpeaker(on) { engine.setMix({ speaker: on }); press('speaker', on); storage.prefs.write({ speaker: on }); }
$('play').onclick = togglePlay; $('bypass').onclick = toggleBypass; $('speaker').onclick = () => setSpeaker(!engine.mix.speaker);
$('volume').value = prefs.volume; engine.setMix({ volume: prefs.volume }); $('volume').oninput = (e) => { engine.setMix({ volume: Number(e.target.value) }); storage.prefs.write({ volume: Number(e.target.value) }); };
setSpeaker(prefs.speaker);
$('trackpad').checked = editor.wheelPans = prefs.trackpad; $('trackpad').onchange = (e) => { editor.wheelPans = e.target.checked; storage.prefs.write({ trackpad: e.target.checked }); };

// ---- toolbar and keyboard
$('undo').onclick = () => store.undo(); $('redo').onclick = () => store.redo(); $('rotate').onclick = () => editor.rotate(); $('flip').onclick = () => editor.rotate(true); $('delete').onclick = () => editor.remove();
$('zoom-in').onclick = () => editor.zoom(1.25); $('zoom-out').onclick = () => editor.zoom(0.8); $('fit').onclick = () => editor.fit(); $('wire').onclick = () => editor.setWireTool(!editor.wireTool);
window.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), typing = e.target.matches('input:not([type=range], [type=checkbox]), select');
  if (mod && k === 's') { e.preventDefault(); if (typing) e.target.blur(); save(); return; }
  if (mod && k === 'o') { e.preventDefault(); showProjects(); return; }
  if (e.key === 'Escape') { if (typing) { e.target.blur(); return; } if (!editor.cancel()) { if (editor.wireTool) editor.setWireTool(false); else store.select([]); } return; }
  if (typing) return;
  const map = mod ? { z: () => (e.shiftKey ? store.redo() : store.undo()), y: () => store.redo(), c: () => editor.copy(), x: () => { editor.copy(); editor.remove(); }, v: () => editor.paste(), d: () => editor.duplicate(), a: () => editor.selectAll() }
    : { ' ': togglePlay, b: toggleBypass, r: () => editor.rotate(), f: () => editor.rotate(true), w: () => editor.setWireTool(!editor.wireTool), 0: () => editor.fit(), delete: () => editor.remove(), backspace: () => editor.remove(), '+': () => editor.zoom(1.25), '=': () => editor.zoom(1.25), '-': () => editor.zoom(0.8), enter: () => { if (e.target === $('canvas')) $('inspector').querySelector('.num, select')?.focus(); } };
  const arrows = e.target.type === 'range' ? null : { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
  if (arrows && store.selection.size && !mod) { e.preventDefault(); editor.nudge(...arrows); return; }
  if (e.repeat && [' ', 'b', 'w'].includes(k)) { e.preventDefault(); return; }
  if (map[k] && !(k === 'enter' && e.target !== $('canvas'))) { e.preventDefault(); map[k](); }
});
// Space is play/pause everywhere, so buttons react to Enter only.
window.addEventListener('keyup', (e) => { if (e.key === ' ' && e.target.matches('button')) e.preventDefault(); });

// ---- resizable panels. Double-click a divider to collapse or restore.
const LIMITS = { left: [0, 340], right: [0, 420], bottom: [0, 420] }, DEFAULT = { left: 196, right: 264, bottom: 196 }, sizes = { ...DEFAULT, ...prefs.sizes };
const setSize = (k, v) => { sizes[k] = v < 60 ? 0 : Math.min(LIMITS[k][1], Math.max(k === 'bottom' ? 130 : 150, v)); document.body.style.setProperty(`--${k}`, `${sizes[k]}px`); };
for (const k in DEFAULT) setSize(k, Number.isFinite(sizes[k]) ? sizes[k] : DEFAULT[k]);
for (const g of document.querySelectorAll('.grip')) {
  const k = g.dataset.grip; g.title = 'Drag to resize. Double-click to hide or show.';
  g.onpointerdown = (e) => { g.setPointerCapture(e.pointerId); g.classList.add('on'); };
  g.onpointermove = (e) => { if (g.hasPointerCapture(e.pointerId) && e.movementX + e.movementY) setSize(k, k === 'left' ? e.clientX : k === 'right' ? innerWidth - e.clientX : innerHeight - e.clientY); };
  g.onpointerup = () => { g.classList.remove('on'); storage.prefs.write({ sizes }); }; g.ondblclick = () => { setSize(k, sizes[k] ? 0 : DEFAULT[k]); storage.prefs.write({ sizes }); };
}

// ---- instruments
const scope = new Scope($('scope'), $('scope-read')), spectrum = new Spectrum($('spectrum'), $('spec-read'));
$('timebase').value = prefs.timebase; scope.spanMs = Number($('timebase').value) || 20; $('timebase').onchange = (e) => { scope.spanMs = Number(e.target.value); storage.prefs.write({ timebase: e.target.value }); };
// Two capture buffers circulate: one on screen, one travelling to the audio thread.
let spare = null, shown = null, waiting = false, limitUntil = 0, level = { in: 0, out: 0 }, lastFrame = 0, notice = '';
engine.oncapture = (b) => { spare = shown?.buffer || null; shown = new Float32Array(b); waiting = false; };
engine.onlimit = (g) => { if (g < 0.97) limitUntil = performance.now() + 400; };
engine.onstats = (s) => {
  stats = s; if (s.crashed) { toast('The audio engine stopped. Reload the page to restart it; your circuit is saved.'); return; }
  level.in = Math.max(s.peakIn, level.in * 0.85); level.out = Math.max(s.peakOut, level.out * 0.85);
  const now = s.halted ? 'halted' : s.reduced ? 'reduced' : '';
  if (now !== notice) { notice = now; if (now === 'halted') toast('The circuit became unstable and was muted. Undo the last change or edit it to try again.'); if (now === 'reduced') toast(`Too much work for real time. Oversampling was lowered to ${s.oversample}×.`); }
};

function frame(t) {
  requestAnimationFrame(frame); if (t - lastFrame < 32) return; lastFrame = t;
  const on = engine.playing && engine.circuit, bar = (id, v) => { $(id).style.transform = `scaleX(${v > 0 ? Math.min(1, Math.max(0, 1 + 20 * Math.log10(v / 10) / 60)) : 0})`; };
  if (sizes.bottom) { if (on && shown) { scope.draw(shown, engine.ctx.sampleRate); spectrum.draw([engine.dryTap, engine.wetTap], engine.ctx.sampleRate); } else { scope.draw(null); spectrum.draw(null); } }
  if (on && !waiting && sizes.bottom) { const n = 2 * Math.min(16384, 2 * Math.ceil(scope.spanMs / 1000 * engine.ctx.sampleRate) + 256), b = spare?.byteLength === n * 4 ? spare : new ArrayBuffer(n * 4); spare = null; waiting = true; engine.capture(b); }
  if (!on) { level = { in: 0, out: 0 }; }
  bar('m-in', level.in); bar('m-out', level.out); $('v-in').textContent = formatValue(level.in < 5e-4 ? 0 : level.in, 'V', 2); $('v-out').textContent = formatValue(level.out < 5e-4 ? 0 : level.out, 'V', 2);
  $('limit').classList.toggle('on', on && performance.now() < limitUntil);
  $('load').textContent = on && stats ? `Load ${Math.round(stats.load * 100)}%` : 'Stopped';
}

// ---- start
async function start() {
  try { examples = await (await fetch(new URL('../examples/index.json', import.meta.url))).json(); } catch { examples = []; }
  buildLibrary();
  const saved = storage.restore();
  if (saved && Object.keys(saved.doc.components).length) { loadDoc(saved.doc, saved.id); store.dirty = true; }
  else { const first = examples.find((e) => e.first) || examples[0]; try { loadDoc(first ? await fetchDoc(first) : newDoc(), null); } catch { loadDoc(newDoc(), null); } }
  store.select([]); requestAnimationFrame(frame);
}
window.addEventListener('resize', () => editor.schedule());
start();
// For automated tests and curious users in the console.
window.pedal = { store, engine, editor, settings, get stats() { return stats; }, get valid() { return valid; } };
