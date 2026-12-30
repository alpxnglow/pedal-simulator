// Netlist -> validated, compiled program.
//
// Netlist: { components: [{ id, ref, type, nodes: [name...], params }] }, ground is '0'.
// Program: plain data and typed arrays, safe to post to the audio worklet.
import { MODELS } from './models.js';
import { dcOperatingPoint } from './solver.js';

class Builder {
  constructor() { this.prims = []; this.values = []; this.junctions = []; this.outputs = []; this.nodeCount = 1; this.map = new Map([['0', 0]]); }
  name(n) { if (!this.map.has(n)) this.map.set(n, this.nodeCount++); return this.map.get(n); }
  node() { return this.nodeCount++; }
  add(prim, value) { prim.id = this.id; this.prims.push(prim); this.values.push(value); }
  res(a, b, r) { this.add({ k: 'R', a, b }, Math.max(1e-3, r)); }
  cap(a, b, c, theta) { this.add({ k: 'C', a, b, theta }, c); }
  ind(a, b, l) { this.add({ k: 'L', a, b }, l); }
  vccs(a, b, c, d, gm) { this.add({ k: 'G', a, b, c, d }, gm); }
  vsrc(a, b, v, rs) { this.add({ k: 'V', a, b, rs }, v); }
  input(a, b, rs) { this.add({ k: 'U', a, b, rs }, 0); }
  junction(a, b, c, d, { is, nvt, offset, slew = 0 }) { this.junctions.push({ a, b, c, d, is, nvt, offset, slew, id: this.id }); }
  output(n) { this.outputs.push(n); }
}

const issue = (level, code, message, ids = []) => ({ level, code, message, ids });

class Groups {
  constructor() { this.p = new Map(); }
  find(x) { let r = x; while (this.p.has(r)) r = this.p.get(r); return r; }
  /** Returns false when a and b were already joined. */
  join(a, b) { a = this.find(a); b = this.find(b); if (a === b) return false; this.p.set(a, b); return true; }
}

/** Check a netlist. Returns { ok, issues, active } with inactive parts removed. */
export function validate(netlist) {
  const issues = [];
  const all = netlist.components;
  const names = (list) => list.map((c) => c.ref).join(', ');

  const inputs = all.filter((c) => c.type === 'IN'), outputs = all.filter((c) => c.type === 'OUT');
  if (!inputs.length) issues.push(issue('error', 'no-input', 'Add an audio input to feed the guitar into the circuit.'));
  if (!outputs.length) issues.push(issue('error', 'no-output', 'Add an audio output so the circuit can be heard.'));
  if (outputs.length > 1) issues.push(issue('warning', 'many-outputs', `Only ${outputs[0].ref} is heard. The other outputs act as loads.`, outputs.slice(1).map((c) => c.id)));

  for (const c of all) {
    for (const key of MODELS[c.type].positive) {
      if (!(c.params[key] > 0) || !Number.isFinite(c.params[key])) issues.push(issue('error', 'bad-value', `${c.ref} needs a value greater than zero.`, [c.id]));
    }
    for (const v of Object.values(c.params)) if (typeof v === 'number' && !Number.isFinite(v)) issues.push(issue('error', 'bad-value', `${c.ref} has an invalid value.`, [c.id]));
  }

  // Two-terminal parts with a loose or shorted end carry no useful current.
  // Remove them repeatedly so dangling chains disappear too.
  let active = all.slice();
  const idle = [];
  for (let changed = true; changed;) {
    changed = false;
    const degree = new Map();
    for (const c of active) for (const n of c.nodes) degree.set(n, (degree.get(n) || 0) + 1);
    active = active.filter((c) => {
      if (c.nodes.length !== 2) return true;
      const loose = c.nodes.some((n) => n !== '0' && degree.get(n) === 1);
      const shorted = c.nodes[0] === c.nodes[1] && c.type !== 'VDC';
      if (loose || shorted) { idle.push(c); changed = true; return false; }
      return true;
    });
  }

  // Islands that touch neither ground nor the audio terminals are ignored.
  const g = new Groups();
  for (const c of active) {
    for (let i = 1; i < c.nodes.length; i++) g.join(c.nodes[0], c.nodes[i]);
    if (c.type === 'IN' || c.type === 'OUT' || c.type === 'OPAMP') g.join(c.nodes[0], '0');
  }
  active = active.filter((c) => { if (g.find(c.nodes[0]) === g.find('0')) return true; idle.push(c); return false; });
  if (idle.length) issues.push(issue('info', 'idle', `Not in the signal path yet: ${names(idle)}.`, idle.map((c) => c.id)));

  const degree = new Map();
  for (const c of active) for (const n of c.nodes) degree.set(n, (degree.get(n) || 0) + 1);
  const wired = (n) => n === '0' || degree.get(n) > 1;
  for (const c of [...inputs.slice(0, 1), ...outputs.slice(0, 1)]) {
    if (!wired(c.nodes[0])) issues.push(issue('error', 'unwired', `${c.ref} is not connected to anything.`, [c.id]));
  }
  if (inputs[0]?.nodes[0] === '0') issues.push(issue('warning', 'input-grounded', `${inputs[0].ref} is wired straight to ground, so no signal gets through.`, [inputs[0].id]));
  if (outputs[0]?.nodes[0] === '0') issues.push(issue('warning', 'output-grounded', `${outputs[0].ref} is wired straight to ground, so the output is silent.`, [outputs[0].id]));
  for (const c of active) {
    if (c.type === 'OPAMP') {
      if (!wired(c.nodes[3]) || !wired(c.nodes[4]) || c.nodes[3] === c.nodes[4]) issues.push(issue('warning', 'no-supply', `${c.ref} has no power supply. Connect V+ and V− to a DC source or ground.`, [c.id]));
    }
    if (c.type === 'POT' && c.nodes.filter(wired).length < 2) issues.push(issue('info', 'idle', `${c.ref} needs at least two connected terminals to do anything.`, [c.id]));
  }
  if (active.some((c) => c.type !== 'IN' && c.type !== 'OUT') && !active.some((c) => c.nodes.length > 1 && c.nodes.includes('0'))) {
    issues.push(issue('warning', 'no-ground', 'Nothing connects to ground, so parts can only act in series with the signal.'));
  }

  // Ideal sources in a closed loop have no solution.
  const v = new Groups();
  for (const c of active) {
    if (c.type === 'VDC' && !(c.params.rs > 0)) {
      if (c.nodes[0] === c.nodes[1]) issues.push(issue('error', 'short', `${c.ref} is short-circuited.`, [c.id]));
      else if (!v.join(c.nodes[0], c.nodes[1])) issues.push(issue('error', 'source-loop', `${c.ref} fights another ideal source. Add a resistor between them.`, [c.id]));
    }
    if (c.type === 'IN' && c.params.source !== 'pickup' && c.nodes[0] !== '0' && !v.join(c.nodes[0], '0')) {
      issues.push(issue('error', 'source-loop', `${c.ref} fights another ideal source. Add a resistor or capacitor in series.`, [c.id]));
    }
  }
  return { ok: !issues.some((i) => i.level === 'error'), issues, active };
}

/** Returns { program, issues }. program is null when the circuit cannot be solved. */
export function compile(netlist) {
  const { ok, issues, active } = validate(netlist);
  if (!ok) return { program: null, issues };
  const b = new Builder();
  for (const c of active) {
    b.id = c.id;
    if (c.type === 'IN' && c.nodes[0] === '0') continue;
    MODELS[c.type].expand(b, c.nodes.map((n) => b.name(n)), c.params);
  }
  const program = {
    nodeCount: b.nodeCount, prims: b.prims, values: Float64Array.from(b.values),
    junctions: b.junctions, outputs: b.outputs.slice(0, 1),
    nodeNames: Object.fromEntries(b.map), stateDc: null, junctionDc: null,
  };
  // Everything except the live values. Equal keys mean a value-only edit.
  program.key = JSON.stringify([program.nodeCount, program.prims, program.junctions, program.outputs]);
  const dc = dcOperatingPoint(program);
  if (!dc) {
    issues.push(issue('error', 'singular', 'This circuit has no unique solution. Look for ideal parts connected in a loop.'));
    return { program: null, issues };
  }
  if (!dc.converged) issues.push(issue('warning', 'dc', 'The resting voltages did not settle fully. The circuit may start with a thump.'));
  program.stateDc = dc.stateV; program.junctionDc = dc.junctionV; program.nodeDc = dc.nodeV;
  return { program, issues };
}
