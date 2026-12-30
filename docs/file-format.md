# Project file format, version 1

A project is a UTF-8 JSON file.

| Key | Meaning |
|---|---|
| `format` | Always `"pedal-simulator"` |
| `version` | `1`. Files with a higher version are refused. |
| `name`, `about` | Title and notes |
| `components` | `id` (`c` + number), `type`, `ref` (label), `x`, `y`, `rot` (quarter turns clockwise, 0–3), `flip`, `params` |
| `junctions` | `id` (`j` + number), `x`, `y` |
| `wires` | `id` (`w` + number), ends `a` and `b`, bend points `pts` |
| `settings` | Signal choice, tempo, picking, frequency, input level, dry/wet, oversampling |

A wire end is `{"part": "c1", "pin": 0}` or `{"junction": "j2"}`. Numbers in ids are unique across the whole file. Connections come only from wire ends. Positions never matter electrically.

Types: `IN`, `OUT`, `GND`, `R`, `C`, `POT`, `D`, `OPAMP`, `VDC`. Pin order and parameters are defined in `js/components/library.js` and `simulation/models.js`. Values are in base units: ohms, farads, volts, hertz.

On import, unknown parameters are ignored, missing ones get defaults, and anything malformed is rejected with a message. Breaking changes will raise `version`.
