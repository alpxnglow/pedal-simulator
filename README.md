# Pedal Simulator

Draw a guitar pedal circuit in the browser and hear a guitar play through it as you edit.

**Try it: https://alpxnglow.github.io/pedal-simulator/** (desktop Chrome or Edge, nothing to install)

The circuit determines the sound. There are no built-in effects: every sample is computed from the parts, their values and how they are connected.

It is plain HTML, CSS and JavaScript with no dependencies, no build step and no network requests beyond its own files.

## Run it locally

Any static file server works:

```
python -m http.server 8000 --bind 127.0.0.1
```

Then open http://127.0.0.1:8000/. Opening `index.html` directly from disk does not work, because browsers block modules and audio worklets there.

The public site is served by GitHub Pages straight from the `main` branch, so every push to `main` updates it.

Developed and tested in current desktop Chrome and Edge. Firefox and Safari have not been tested.

## Use it

1. Press **Play** (Space). A synthesized guitar loops through the circuit on screen.
2. Drag parts from the left. Drop one onto a wire to insert it in series.
3. Drag from a terminal to another terminal or wire to connect them.
4. Select a part to change its value. Fields accept `4.7k`, `47n`, `10u`, `1M`.
5. Press **Bypass** (B) to compare with the dry guitar.

| Key | Action | Key | Action |
|---|---|---|---|
| Space | Play or pause | R, F | Rotate, mirror |
| B | Bypass | Del | Delete |
| W | Wire tool | Ctrl+Z, Ctrl+Y | Undo, redo |
| 0, +, − | Fit, zoom | Ctrl+C, X, V, D | Copy, cut, paste, duplicate |
| Esc | Cancel | Ctrl+S, Ctrl+O | Save, open |

The mouse wheel zooms and middle-drag pans. Tick **Trackpad** to pan by scrolling and zoom by pinching.

Projects are saved in the browser's local storage. Use **Export** for a backup.

## What is accurate and what is not

| | |
|---|---|
| Computed from circuit equations | Frequency response, loading between stages, DC bias, diode clipping, feedback, supply limits |
| Simplified | Op-amps have finite gain, bandwidth, output resistance and supply limits, but no slew-rate limit or supply current. Diodes have no junction capacitance. |
| Not modelled | Component tolerance, temperature, noise, wiring layout |
| Synthesized | The guitar. It is a physical string model, not a recording. |
| Listening aid only | The speaker filter and the safety limiter. Neither affects the scope, spectrum or meters. |

1.0 in the audio signal is 1 V in the circuit. On the way out, 1 V peak plays at −6 dBFS before the volume control.

## Tests

Open `tests/` on the local server. `tests/bench.html` measures processing cost, and `tests/engine-demo.html` runs the engine from a text netlist without the editor.

## Code

| Folder | Contents |
|---|---|
| `simulation/` | Circuit engine. No browser features, usable on its own. See [docs/engine.md](docs/engine.md). |
| `audio/` | Worklet, oversampling, guitar synthesis, audio graph |
| `js/` | Editor, document model, inspector, storage |
| `visualization/` | Oscilloscope and spectrum |
| `examples/` | Example circuits in the [project file format](docs/file-format.md) |

To add a part, define its electrical model in `simulation/models.js` and its symbol and parameters in `js/components/library.js`.

## Licence

MIT
