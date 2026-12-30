// Original test phrases. Times and durations are in beats.
// Note: [time, string 0-5 (low E to high E), fret, velocity 0-1, duration, muted?]
// peak = calibrated pickup voltage at the default picking intensity.

const strum = (t, frets, vel, dur, up = false, muted = false) => {
  const list = frets.map((f, s) => [s, f]).filter(([, f]) => f >= 0);
  if (up) list.reverse();
  return list.map(([s, f], i) => [t, s, f, vel * (1 - 0.035 * i), dur - 0.02, muted, i * 0.011]);
};
const X = -1;

export const PATTERNS = {
  sustain: { name: 'Sustained notes', beats: 16, tempo: 100, peak: 0.2, notes: [[0, 1, 12, 0.8, 7.6], [8, 2, 9, 0.8, 7.6]] },
  picked: { name: 'Repeated notes', beats: 8, tempo: 100, peak: 0.2, notes: Array.from({ length: 16 }, (_, i) => [i / 2, 1, i < 8 ? 5 : 7, i % 2 ? 0.6 : 0.82, 0.48]) },
  chords: {
    name: 'Open chords', beats: 16, tempo: 96, peak: 0.5,
    notes: [[0, 2, 2, 1, 0, 0], [X, 0, 2, 0, 1, 0], [X, 3, 2, 0, 1, 0], [X, X, 0, 2, 3, 2]].flatMap((c, i) => {
      const f = i === 0 ? [0, 2, 2, 0, 0, 0] : c, t = i * 4;
      return [...strum(t, f, 0.82, 1.5), ...strum(t + 1.5, f, 0.5, 0.5, true), ...strum(t + 2, f, 0.72, 1), ...strum(t + 3, f, 0.62, 0.95)];
    }),
  },
  power: {
    name: 'Power chords', beats: 8, tempo: 116, peak: 0.45,
    notes: [
      ...strum(0, [0, 2, 2], 0.9, 1.4), ...strum(1.5, [0, 2, 2], 0.7, 0.45), ...strum(2, [3, 5, 5], 0.85, 1.4), ...strum(3.5, [5, 7, 7], 0.8, 0.48),
      ...strum(4, [5, 7, 7], 0.9, 0.9), ...strum(5, [3, 5, 5], 0.85, 0.95), ...strum(6, [0, 2, 2], 0.92, 1.9),
    ],
  },
  arpeggio: {
    name: 'Arpeggio', beats: 16, tempo: 104, peak: 0.28,
    notes: [[X, 0, 2, 2, 1, 0], [X, 0, 2, 0, 1, 3], [1, 3, 3, 2, 1, 1], [3, 2, 0, 0, 0, 3]].flatMap((f, bar) => {
      const root = f[0] >= 0 ? 0 : 1, order = [root, 2, 3, 4, 5, 4, 3, 2];
      return order.map((s, i) => [bar * 4 + i / 2, s, f[s], i === 0 ? 0.82 : 0.55 + 0.1 * (i % 2), 3.9 - i / 2]);
    }),
  },
  riff: {
    name: 'Riff', beats: 16, tempo: 112, peak: 0.3,
    notes: [
      [0, 0, 0, 0.9, 0.7], [0.75, 0, 0, 0.6, 0.2, true], [1, 1, 2, 0.82, 0.45], [1.5, 1, 5, 0.85, 0.7], [2.25, 1, 3, 0.7, 0.24], [2.5, 1, 2, 0.75, 0.48], [3, 0, 3, 0.85, 0.9],
      [4, 0, 0, 0.9, 0.7], [4.75, 0, 0, 0.6, 0.2, true], [5, 1, 2, 0.82, 0.45], [5.5, 2, 2, 0.85, 0.7], [6.25, 2, 0, 0.72, 0.24], [6.5, 1, 2, 0.8, 1.4],
      [8, 0, 0, 0.9, 0.7], [8.75, 0, 0, 0.6, 0.2, true], [9, 1, 2, 0.82, 0.45], [9.5, 1, 5, 0.85, 0.7], [10.25, 1, 3, 0.7, 0.24], [10.5, 1, 2, 0.75, 0.48], [11, 0, 3, 0.85, 0.9],
      ...strum(12, [X, 3, 5, 5], 0.85, 1.4), ...strum(13.5, [X, 5, 7, 7], 0.85, 0.48), ...strum(14, [0, 2, 2], 0.95, 1.95),
    ],
  },
  dynamics: {
    name: 'Soft to hard picking', beats: 16, tempo: 100, peak: 0.42,
    notes: [
      ...Array.from({ length: 12 }, (_, i) => [i, [1, 2, 3][i % 3], [7, 7, 7][i % 3], 0.18 + 0.065 * i, 0.95]),
      ...strum(12, [X, 7, 9, 9], 0.35, 0.95), ...strum(13, [X, 7, 9, 9], 0.6, 0.95), ...strum(14, [X, 7, 9, 9], 0.95, 1.9),
    ],
  },
  muted: {
    name: 'Palm mutes', beats: 8, tempo: 120, peak: 0.35,
    notes: [
      ...[0, 0.5, 1, 2, 2.5, 3].flatMap((t) => strum(t, [0, 2], t % 1 ? 0.65 : 0.85, 0.45, false, true)), ...strum(3.5, [3, 5, 5], 0.9, 0.48),
      ...[4, 4.5, 5, 5.5].flatMap((t) => strum(t, [0, 2], t % 1 ? 0.65 : 0.85, 0.45, false, true)), ...strum(6, [5, 7, 7], 0.9, 0.95), ...strum(7, [3, 5, 5], 0.9, 0.95),
    ],
  },
};
