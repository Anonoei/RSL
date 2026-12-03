# rsl

All of the library in one bundle: `rsl.ndarray`, `rsl.fft`, `rsl.dsp`, `rsl.block`, `rsl.modem`, `rsl.rf`,
`rsl.satellite`, `rsl.content` and `rsl.ui`. In a browser, load `dist/rsl.iife.js` with a script element and use `rsl`, the only global the library creates. The pages' stylesheet is `@rsl/ui/ui.css`.

```js
import rsl from "rsl";

console.log(Object.keys(rsl));
```

## Packages
| Package | Contents |
|---|---|
| [`@rsl/ndarray`](../ndarray/README.md) | typed-array numeric core with a NumPy-like API |
| [`@rsl/fft`](../fft/README.md) | Fourier transforms of any length |
| [`@rsl/dsp`](../dsp/README.md) | filters, resampling, noise, coding, synchronization, spectra |
| [`@rsl/block`](../block/README.md) | blocks, graphs, probes, analytic spectra |
| [`@rsl/modem`](../modem/README.md) | digital transmitter and receiver, one block per stage |
| [`@rsl/rf`](../rf/README.md) | RF components, antennas, propagation, link budgets |
| [`@rsl/satellite`](../satellite/README.md) | look angles, orbits, polarization skew, transponder |
| [`@rsl/content`](../content/README.md) | reading lesson, scenario and site files |
| [`@rsl/ui`](../ui/README.md) | the look and parts the pages share |
| [`rsl`](README.md) | all of the above in one bundle |

## What is computed
| Area | What is computed | Package |
|---|---|---|
| Transforms and spectra | radix-2 and Bluestein FFTs, Welch power spectra, spectrograms | `fft`, `dsp` |
| Filters and rate changes | windows, FIR and IIR design, root raised cosine, polyphase and Farrow resampling | `dsp` |
| Modulation and synchronization | constellations, pulse shaping, timing, carrier and frame recovery, equalizers | `dsp`, `modem` |
| Coding | scramblers, Hamming, convolutional with Viterbi, Reed-Solomon, DVB-S2 BCH and LDPC | `dsp`, `modem` |
| Noise and distortion | noise temperature, phase noise, amplifier nonlinearity, converter errors | `block`, `rf` |
| Antennas and propagation | aperture patterns, polarization, ITU-R path, rain, gas and noise models | `rf` |
| Satellite geometry | look angles, orbits (Kepler, SGP4/SDP4), polarization skew, link budgets | `satellite` |

Every model is written out in the source and listed in [docs/REFERENCES.md](../../docs/REFERENCES.md). Items marked
**Illustrative** there and in [apps/acu/MODELS.md](../../apps/acu/MODELS.md) are placeholders without a source.

A custom block needs a `psd1` (or `psd`) method to take part in `graph.spectrum(bins)`. `rsl.block.psdSpectrum(scene)`
gives plot data and `rsl.block.carrierToNoise(band, bandwidthHz)` the ratios. `npm run api` writes the API reference.

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
