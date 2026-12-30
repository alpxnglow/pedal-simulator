# How the engine works

## From drawing to sound

1. `js/state/document.js` groups everything joined by wires into nodes and produces a netlist. The netlist holds no positions, so moving parts does not change it.
2. `simulation/compile.js` checks the netlist, removes parts that carry no current, and expands each part into primitives: resistors, capacitors, inductors, controlled sources, voltage sources and exponential junctions.
3. The DC operating point is solved, so circuits start already biased.
4. The program is posted to the audio worklet, where `simulation/solver.js` runs it at 4× the audio rate by default.

## Equations

Modified nodal analysis gives one current equation per node and one per voltage source: `S·y = b`.

Reactive parts use companion models with sample period `T`:

| Part | Current now | Stored value for the next sample |
|---|---|---|
| Capacitor | `i = G·v − s`, `G = C / (θT)` | `s' = (G/θ)·v − ((1−θ)/θ)·s` |
| Inductor | `i = G·v − s`, `G = T / (2L)` | `s' = −2G·v + s` |

`θ = 0.5` is trapezoidal integration, used everywhere except the op-amp's internal pole. That pole uses `θ = 0.6`, because it lies far above the sample rate and would ring under the trapezoidal rule.

`S` depends only on part values. It is factored once per value change and projected onto the stored values `x`, the input `u` and the junction currents `i`:

```
v  = Pc·x + Qc·u + cc + Kc·i(v)
x' = A·x  + B·u  + ca + C·i
y  = Py·x + Qy·u + cy + Ky·i
```

Only the first line is nonlinear. It is solved by Newton's method, starting from the previous sample. Its size is the number of junctions, not the number of nodes, and junctions that barely conduct are left out of the matrix solve.

## Junctions

`i = Is·(exp(v / (n·VT)) − 1)` with `VT = 25.852 mV`, plus a series resistor for diodes.

The op-amp is a transconductance into one RC pole, two junctions that clamp the pole node near the supply pins, and a unity buffer with output resistance.

## When Newton does not converge

Iterations are capped at 30. On failure the solver retries with a fading pseudo-capacitance on op-amp nodes, then in small steps from the last good solution. If that fails too, the previous currents are held for one sample and the event is counted.

## Accuracy

Trapezoidal integration maps an analog frequency `f` to `tan(πf/fs)·fs/π`. A 10 kΩ / 10 nF low-pass (1591.5 Hz) reaches −3 dB at 1585.8 Hz without oversampling and 1591.2 Hz at 4×.

The tests compare the solver with closed-form results and with `simulation/reference.js`, a separate full-size solver that shares no matrix or Newton code. It does share the part models, so it verifies the solving, not the choice of model.

## Live edits

| Edit | Handling |
|---|---|
| Position, rotation, wire shape | Nothing is sent |
| Value | Glides over about 20 ms while capacitor voltages stay continuous |
| Part type or wiring | New circuit, crossfaded over 30 ms. A capacitor keeps its charge if its resting voltage is unchanged; otherwise it starts at the new resting point. |
| Invalid circuit | The last valid circuit keeps playing |
