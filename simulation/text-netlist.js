// Small text form of a netlist, used by the tests, benchmark and engine demo.
//   IN a source=ideal | R1 a b 10k | C1 b 0 10n | OUT b load=1T
import { MODELS, DEFAULTS, DIODES } from './models.js';
import { parseValue } from './units.js';

const TYPES = [['IN', 'IN'], ['OUT', 'OUT'], ['POT', 'POT'], ['U', 'OPAMP'], ['V', 'VDC'], ['R', 'R'], ['C', 'C'], ['D', 'D']];
const MAIN = { R: 'r', C: 'c', POT: 'r', VDC: 'v' };

export function parseNetlist(text) {
  const components = [];
  for (const line of text.split(/[\n|]/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))) {
    const [ref, ...rest] = line.split(/\s+/);
    const type = TYPES.find(([p]) => ref.startsWith(p))[1], count = MODELS[type].terminals;
    const params = { ...DEFAULTS[type] };
    if (type === 'IN') params.source = 'ideal';
    for (const word of rest.slice(count)) {
      const eq = word.indexOf('=');
      if (eq > 0) { const n = parseValue(word.slice(eq + 1)); params[word.slice(0, eq)] = Number.isNaN(n) ? word.slice(eq + 1) : n; }
      else if (type === 'D') Object.assign(params, DIODES[word.replace('_', ' ')], { model: word.replace('_', ' ') });
      else params[MAIN[type]] = parseValue(word);
    }
    components.push({ id: ref, ref, type, nodes: rest.slice(0, count), params });
  }
  return { components };
}
