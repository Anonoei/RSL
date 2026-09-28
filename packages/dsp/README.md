# @rsl/dsp

Signal processing: windows, finite and infinite impulse response (FIR and IIR) filters, pulse shapes, resampling, oscillators, seeded random numbers and noise,
constellations, error-correcting codes (`coding`), scramblers, synchronization loops, spectra and metrics.
Filters, resamplers and loops keep their state, so a stream may be processed in pieces of any size.

```js
import { ndarray } from "@rsl/ndarray";
import { FIR, rrc, welch, RNG } from "@rsl/dsp";

const rng = new RNG(1);
const x = new ndarray(Array.from({ length: 4096 }, () => rng.uniform() - 0.5));
const shaped = new FIR(rrc(101, { sps: 4, beta: 0.35 })).process(x);
console.log(welch(shaped, { fs: 4, nperseg: 256 }).psd.length);
```

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
