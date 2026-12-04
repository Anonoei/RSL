# @rsl/block

The streaming engine: a `Frame` is a block of samples with its sample rate, center frequency and other facts; a `Block`
processes frames and describes its parameters; a `Graph` wires blocks together; probes collect what comes out. A graph
can be run on samples (`step`, `run`) or on power spectra alone (`spectrum`).

```js
import { Graph, ToneSource, Awgn } from "@rsl/block";

const g = new Graph()
    .add("tone", new ToneSource({ Fs: 1e6, offset: 100e3, powerDbm: 0 }))
    .add("noise", new Awgn({ noiseDbm: -20 }), ["tone"]);
const probe = g.probe("noise");
g.run(16384);
console.log(probe.power(), probe.psd().dbmPerHz.length);
```

`ReferenceStation` is a station's 10 MHz source (GPS-disciplined, free-running or off). `ModulatorReference`,
`BucReference`, `LnbReference` and `DemodulatorReference` apply what a unit's reference input does to the signal: set
their `station`, and connect or disconnect them with the `reference` parameter.

`Band` is a source with several signals sharing one band (QPSK, AM, FM and tones, steady, bursting or wandering):
a random mix from a seed, and any listed ones, `new Band({ Fs: 1e6, count: 4 }, [{ kind: "tone", offsetHz: 1e3 }])`.

`GoalTracker` follows a lesson's goal: conditions, given as data, that all have to hold for a length of simulated time.
The caller says what each kind of condition means; `ErrorWindow` judges an error ratio over a stretch of bits.

To add a block, extend `Stage` (one input, one output), `Source` or `Block`, declare `static params`, implement
`process1`, `generate` or `process`, and `describe`. Give it `psd1` or `psd` to take part in the spectrum-only path, and
`reset` if it keeps state.

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
