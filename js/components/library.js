// What the editor knows about each part: symbol, terminals, editable
// parameters and help text. The electrical side is simulation/models.js,
// matched by type name.
//
// Geometry is in schematic units (grid = 10) around the part's centre.
// Terminal order must match the electrical model. dir points outwards.
import { DEFAULTS, DIODES } from '../../simulation/models.js';
import { formatValue } from '../../simulation/units.js';

const T = (x, y, dx, dy, name) => ({ x, y, dx, dy, name });
const LR = (a, b) => [T(-30, 0, -1, 0, a), T(30, 0, 1, 0, b)];
const ohm = (key, label, min = 1, max = 10e6) => ({ key, label, unit: 'Ω', min, max, log: true });

const DIODE_BODY = '<path d="M-30 0H-9M9 0H30M9 -11V11"/><path class="fill" d="M-9 -11L9 0L-9 11Z"/>';

export const LIBRARY = {
  IN: {
    name: 'Audio input', category: 'Signal', prefix: 'IN', keywords: 'guitar source jack pickup',
    terminals: [T(30, 0, 1, 0, 'Signal')], box: [-34, -14, 60, 28],
    symbol: '<path d="M10 0H30"/><path d="M-30 -11H-2L10 0L-2 11H-30Z"/><path class="thin" d="M-24 0q3 -8 6 0t6 0t6 0"/>',
    params: [
      { key: 'source', label: 'Source type', options: [['auto', 'Match the signal'], ['pickup', 'Guitar pickup'], ['ideal', 'Ideal source']] },
      { ...ohm('r', 'Coil resistance', 100, 50e3), when: (p) => p.source !== 'ideal' }, { key: 'l', label: 'Coil inductance', unit: 'H', min: 0.1, max: 20, log: true, when: (p) => p.source !== 'ideal' },
      { key: 'c', label: 'Cable capacitance', unit: 'F', min: 10e-12, max: 5e-9, log: true, when: (p) => p.source !== 'ideal' }, { ...ohm('pots', 'Guitar controls', 10e3, 10e6), when: (p) => p.source !== 'ideal' },
    ],
    value: () => '', info: 'Feeds the guitar or test signal into the circuit, referenced to ground. A pickup has high impedance, so a low-resistance circuit dulls and quietens it. “Match the signal” uses a pickup for guitar patterns and an ideal source for test signals.',
  },
  OUT: {
    name: 'Audio output', category: 'Signal', prefix: 'OUT', keywords: 'speaker jack listen amp',
    terminals: [T(-30, 0, -1, 0, 'Signal')], box: [-26, -14, 60, 28],
    symbol: '<path d="M-30 0H-10"/><path d="M30 -11H2L-10 0L2 11H30Z"/><path class="thin" d="M8 0q3 -8 6 0t6 0t6 0"/>',
    params: [ohm('load', 'Input resistance of the amp', 1e3, 100e6)], value: () => '',
    info: 'What you hear. It loads the circuit like the input of an amplifier, normally about 1 MΩ.',
  },
  GND: {
    name: 'Ground', category: 'Signal', prefix: 'GND', keywords: 'earth 0v reference',
    terminals: [T(0, 0, 0, -1, 'Ground')], box: [-12, 0, 24, 22],
    symbol: '<path d="M0 0V10M-11 10H11M-7 14.5H7M-3 19H3"/>', params: [], value: () => '', info: 'The 0 V reference. All ground symbols are connected to each other.',
  },
  R: {
    name: 'Resistor', category: 'Passive', prefix: 'R', keywords: 'resistance ohm', terminals: LR('1', '2'), box: [-22, -9, 44, 18],
    symbol: '<path d="M-30 0H-20L-16.7 -8L-10 8L-3.3 -8L3.3 8L10 -8L16.7 8L20 0H30"/>', params: [ohm('r', 'Resistance')], value: (p) => formatValue(p.r, 'Ω'),
    info: 'Limits current. With a capacitor it sets a filter’s cutoff frequency: f = 1 / (2πRC).',
  },
  C: {
    name: 'Capacitor', category: 'Passive', prefix: 'C', keywords: 'capacitance farad', terminals: LR('1', '2'), box: [-10, -13, 20, 26],
    symbol: '<path d="M-30 0H-4M4 0H30M-4 -12V12M4 -12V12"/>', params: [{ key: 'c', label: 'Capacitance', unit: 'F', min: 1e-12, max: 1e-3, log: true }], value: (p) => formatValue(p.c, 'F'),
    info: 'Passes high frequencies more easily than low ones and blocks DC. In series, a smaller value thins the bass. To ground, a larger value darkens the treble.',
  },
  POT: {
    name: 'Potentiometer', category: 'Passive', prefix: 'P', keywords: 'pot volume tone gain knob variable control',
    terminals: [T(-30, 0, -1, 0, '1 (fully down)'), T(0, -30, 0, -1, '2 (wiper)'), T(30, 0, 1, 0, '3 (fully up)')], box: [-22, -22, 44, 32],
    symbol: '<path d="M-30 0H-20L-16.7 -8L-10 8L-3.3 -8L3.3 8L10 -8L16.7 8L20 0H30M0 -30V-11"/><path class="fill" d="M-4 -17L0 -9L4 -17Z"/><path class="thin" d="M-27 -9H-23"/>',
    params: [{ key: 'pos', label: 'Knob position', percent: true, min: 0, max: 1 }, ohm('r', 'Total resistance', 100, 10e6), { key: 'taper', label: 'Taper', options: [['linear', 'Linear (B)'], ['audio', 'Audio (A)'], ['reverse', 'Reverse audio (C)']] }],
    value: (p) => `${formatValue(p.r, 'Ω')} · ${Math.round(p.pos * 100)}%`,
    info: 'A knob. The wiper (2) slides from terminal 1, marked with a dash, to terminal 3. For a volume control, ground terminal 1 and feed terminal 3.',
  },
  D: {
    name: 'Diode', category: 'Semiconductor', prefix: 'D', keywords: 'silicon clipping 1n4148 1n4001', terminals: LR('Anode', 'Cathode'), box: [-12, -13, 24, 26],
    symbol: (p) => DIODE_BODY + (p.model.startsWith('LED') ? '<path class="thin" d="M0 -14L7 -21M3 -21H7V-17M7 -10L14 -17M10 -17H14V-13"/>' : ''),
    params: [
      { key: 'model', label: 'Part', options: [['1N4148', '1N4148 (silicon signal)'], ['1N4001', '1N4001 (silicon rectifier)'], ['1N34A', '1N34A (germanium)'], ['LED red', 'Red LED'], ['Custom', 'Custom']] },
      { key: 'is', label: 'Saturation current', unit: 'A', min: 1e-21, max: 1e-5, log: true }, { key: 'n', label: 'Ideality factor', unit: '', min: 1, max: 4 }, { key: 'rs', label: 'Series resistance', unit: 'Ω', min: 0, max: 100 },
    ],
    value: (p) => p.model, info: 'Conducts one way once its forward voltage is reached, clipping the signal. Germanium clips earliest and softest, silicon near 0.6 V, LEDs near 1.8 V and loudest.',
  },
  LED: { alias: 'D', name: 'LED', category: 'Semiconductor', keywords: 'light diode clipping red', params: { model: 'LED red', ...DIODES['LED red'] } },
  GE: { alias: 'D', name: 'Germanium diode', category: 'Semiconductor', keywords: '1n34a clipping soft', params: { model: '1N34A', ...DIODES['1N34A'] } },
  OPAMP: {
    name: 'Op-amp', category: 'Semiconductor', prefix: 'U', keywords: 'amplifier operational gain tl072 ic buffer',
    terminals: [T(-40, 20, -1, 0, 'Input +'), T(-40, -20, -1, 0, 'Input −'), T(40, 0, 1, 0, 'Output'), T(0, -40, 0, -1, 'Supply V+'), T(0, 40, 0, 1, 'Supply V−')], box: [-30, -34, 60, 68],
    symbol: '<path d="M-40 20H-28M-40 -20H-28M30 0H40M0 -40V-17.6M0 40V17.6"/><path d="M-28 -34V34L30 0Z"/><path class="thin" d="M-23 20H-15M-19 16V24M-23 -20H-15M4 -26H8M6 -28V-24M4 26H8"/>',
    params: [
      { key: 'gain', label: 'Open-loop gain', unit: '', min: 1e3, max: 1e7, log: true }, { key: 'gbw', label: 'Gain-bandwidth', unit: 'Hz', min: 1e5, max: 5e7, log: true },
      { key: 'headroom', label: 'Loss to each rail', unit: 'V', min: 0.2, max: 3 }, ohm('rout', 'Output resistance', 1, 1e3),
    ],
    value: () => 'General purpose', info: 'Amplifies the difference between its inputs. Feedback parts set the gain. It clips near its supply voltages, so connect V+ to a DC source and V− to ground.',
  },
  VDC: {
    name: 'DC source', category: 'Power', prefix: 'V', keywords: 'battery 9v supply voltage power', terminals: [T(0, -30, 0, -1, 'Plus'), T(0, 30, 0, 1, 'Minus')], box: [-14, -12, 28, 24],
    symbol: '<path d="M0 -30V-7M0 7V30M-13 -7H13M-7 -2.3H7M-13 2.3H13M-7 7H7"/><path class="thin" d="M7 -15H13M10 -18V-12"/>',
    params: [{ key: 'v', label: 'Voltage', unit: 'V', min: 0, max: 24 }, { key: 'rs', label: 'Internal resistance', unit: 'Ω', min: 0, max: 1e3 }], value: (p) => formatValue(p.v, 'V'),
    info: 'A battery or power supply. Most pedals run on 9 V.',
  },
};
export const CATEGORIES = ['Signal', 'Passive', 'Semiconductor', 'Power'];

/** Library key -> { type, params } for a newly placed part. */
export function template(key) {
  const d = LIBRARY[key];
  return { type: d.alias || key, params: { ...(DEFAULTS[d.alias || key] || {}), ...(d.alias ? d.params : {}) } };
}
export const symbolOf = (c) => { const s = LIBRARY[c.type].symbol; return typeof s === 'function' ? s(c.params) : s; };
