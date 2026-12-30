// Circuits shared by the tests and the benchmark.
export const OPA = 'V1 vcc 0 9|R8 vcc ref 10k|R9 ref 0 10k|C9 ref 0 100u';

export const CIRCUITS = {
  'RC low-pass': 'IN a|R1 a b 10k|C1 b 0 10n|OUT b',
  'pickup into diode clipper': 'IN a source=pickup|R1 a b 2.2k|D1 b 0|D2 0 b|C1 b 0 10n|OUT b',
  'op-amp hard clipper': `${OPA}|IN i source=pickup|C1 i p 47n|R1 p ref 1M|U1 p m o vcc 0|R2 o w 1k|POT1 w w m 500k pos=.6|R3 m g 1k|C3 g 0 47n|C4 o x 1u|R4 x y 2.2k|D1 y 0|D2 0 y|C5 y 0 10n|POT2 0 b y 100k pos=.7|OUT b`,
  'op-amp soft clipper': `${OPA}|IN i source=pickup|C1 i p 47n|R1 p ref 510k|U1 p m o vcc 0|R2 o m 330k|D1 o m|D2 m o|C6 o m 51p|R3 m g 4.7k|C3 g 0 47n|R4 o y 1k|C5 y 0 220n|C7 y b 1u|OUT b load=100k`,
  'two stages, six diodes': `${OPA}|IN i source=pickup|C1 i p 47n|R1 p ref 1M|U1 p m o vcc 0|R2 o m 220k|R3 m g 2.2k|C3 g 0 100n|D1 o m|D2 m o|C4 o q 100n|R5 q ref 100k|U2 q n z vcc 0|R6 z n 100k|R7 n h 10k|C8 h 0 1u|D3 z n LED_red|D4 n z LED_red|C5 z x 1u|R4 x b 1k|D5 b 0|D6 0 b|C6 b 0 10n|OUT b load=100k`,
};
