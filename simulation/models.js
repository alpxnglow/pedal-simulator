// Electrical models. Each type expands into a few primitives, so a new part
// normally needs an entry here and no solver change.
//
// Builder primitives (node arguments are integers, 0 = ground):
//   res(a, b, ohms)            cap(a, b, farads, theta)      ind(a, b, henries)
//   vccs(a, b, c, d, gm)       current gm*(Vc-Vd) flowing a -> b
//   vsrc(a, b, volts, rs)      input(a, b, rs)               driven by the audio signal
//   junction(a, b, c, d, {is, nvt, offset})
//        current is*(exp((Vc-Vd-offset)/nvt)-1) flowing a -> b
//   node()                     a new internal node

export const VT = 0.025852; // thermal voltage kT/q at 300 K
const R_MIN = 1e-3;

/** Fraction of the track between terminal 1 and the wiper. */
export function potFraction(pos, taper) {
  const p = Math.min(1, Math.max(0, pos));
  const b = 32.11; // audio taper: 15% resistance at half rotation
  const log = (x) => (Math.pow(b, x) - 1) / (b - 1);
  if (taper === 'audio') return log(p);
  if (taper === 'reverse') return 1 - log(1 - p);
  return p;
}

// Shockley parameters. Typical published SPICE-style values; real parts vary.
export const DIODES = {
  '1N4148': { is: 2.52e-9, n: 1.752, rs: 0.568 },
  '1N4001': { is: 1.41e-8, n: 1.98, rs: 0.0339 },
  '1N34A':  { is: 2.0e-7, n: 1.3, rs: 7 },
  'LED red': { is: 9.3e-20, n: 1.9, rs: 3 },
};

export const MODELS = {
  R: { terminals: 2, positive: ['r'], expand: (b, n, p) => b.res(n[0], n[1], p.r) },

  C: { terminals: 2, positive: ['c'], expand: (b, n, p) => b.cap(n[0], n[1], p.c, 0.5) },

  POT: {
    terminals: 3, positive: ['r'],
    expand(b, n, p) {
      const f = potFraction(p.pos, p.taper);
      b.res(n[0], n[1], Math.max(1, p.r * f));
      b.res(n[1], n[2], Math.max(1, p.r * (1 - f)));
    },
  },

  // Anode, cathode. Junction capacitance is not modelled.
  D: {
    terminals: 2, positive: ['is', 'n'],
    expand(b, n, p) {
      let a = n[0];
      if (p.rs > 0) { a = b.node(); b.res(n[0], a, p.rs); }
      b.junction(a, n[1], a, n[1], { is: p.is, nvt: p.n * VT, offset: 0 });
    },
  },

  // Plus, minus.
  VDC: { terminals: 2, positive: [], expand: (b, n, p) => b.vsrc(n[0], n[1], p.v, Math.max(0, p.rs || 0)) },

  // in+, in-, out, V+, V-.
  // Input stage gm drives an internal node with one RC pole (sets gain-bandwidth).
  // Two junctions clamp that node near the sensed supply pins. This gives
  // saturation without integrator wind-up. A unity buffer with output resistance follows.
  // Approximations: no slew limit, no bias current, output current is not drawn
  // from the supply pins.
  OPAMP: {
    terminals: 5, positive: ['gain', 'gbw', 'rin', 'rout'],
    expand(b, n, p) {
      const [ip, im, out, vp, vm] = n, x = b.node();
      const C = 1e-9, gm = 2 * Math.PI * p.gbw * C;
      b.res(ip, im, p.rin);
      b.vccs(0, x, ip, im, gm);
      b.res(x, 0, p.gain / gm);
      // theta 0.6 damps the ringing trapezoidal integration would give this
      // pole, which usually lies far above the simulation rate.
      b.cap(x, 0, C, 0.6);
      // Clamp current reaches the 100 mV-overdrive input current at `headroom`.
      const nvt = VT, is = 1e-15, offset = -Math.max(0.2, p.headroom) - nvt * Math.log(gm * 0.1 / is);
      b.junction(x, 0, x, vp, { is, nvt, offset, slew: gm });
      b.junction(0, x, vm, x, { is, nvt, offset, slew: gm });
      b.res(out, 0, p.rout);
      b.vccs(0, out, x, 0, 1 / p.rout);
    },
  },

  // Audio source referenced to ground.
  IN: {
    terminals: 1, positive: [],
    expand(b, n, p) {
      if (p.source === 'pickup') {
        const a = b.node(), c = b.node();
        b.input(a, 0, 0);
        b.res(a, c, Math.max(R_MIN, p.r));
        b.ind(c, n[0], Math.max(1e-6, p.l));
        b.cap(n[0], 0, Math.max(1e-13, p.c), 0.5); // cable
        b.res(n[0], 0, Math.max(1, p.pots));      // the guitar's own volume and tone controls
      } else b.input(n[0], 0, 0);
    },
  },

  OUT: { terminals: 1, positive: ['load'], expand(b, n, p) { b.res(n[0], 0, p.load); b.output(n[0]); } },
};

export const DEFAULTS = {
  R: { r: 10e3 },
  C: { c: 100e-9 },
  POT: { r: 100e3, pos: 0.5, taper: 'linear' },
  D: { model: '1N4148', ...DIODES['1N4148'] },
  VDC: { v: 9, rs: 0 },
  // General-purpose JFET-input part, similar in class to a TL07x.
  OPAMP: { gain: 200e3, gbw: 3e6, rin: 1e9, rout: 100, headroom: 1.5 },
  // source: 'auto' follows the selected signal; the app resolves it to 'pickup' or 'ideal'.
  IN: { source: 'auto', r: 6500, l: 2.5, c: 500e-12, pots: 250e3 },
  OUT: { load: 1e6 },
};
