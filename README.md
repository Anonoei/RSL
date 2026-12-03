# RSL: Radio Systems Lab

RSL is an educational tool for learning how radio-frequency (RF) systems work, and the mathematics behind them. It runs
in a web browser. You chain signal processing and RF blocks, change a setting, and see what happens to the spectrum, the
waveform and the constellation (the plot of the received symbols).

It is made for students, instructors, technicians and curious people. No radio hardware is needed.

![RSL Sandbox](docs/images/sandbox.png)

## What you can do
| Page | What you learn with it | Guide |
|---|---|---|
| **RSL Modem** | how a digital link carries bits: coding, modulation, an amplifier, a noisy channel and the receiver | [Modem guide](docs/guide/app/modem.md) |
| **RSL ACU** | how a satellite dish is aimed: find a satellite, peak the antenna, set the polarization and transmit (ACU: antenna control unit) | [ACU guide](docs/guide/app/acu.md) |
| **RSL Sandbox** | how a whole system behaves: wire blocks into a graph, run it and share it | [Sandbox guide](docs/guide/app/sandbox.md) |

![RSL Modem](docs/images/modem.png)
![RSL ACU](docs/images/acu.png)

## Quick start
You need [git](https://git-scm.com) and [Node.js](https://nodejs.org) 22 or later.

```sh
git clone https://github.com/Anonoei/RSL.git
cd RSL
npm install
npm run build
npm run bundle
```

Then open `bundles/modem.html`, `bundles/acu.html` or `bundles/sandbox.html` in a current browser. Each page is one
self-contained file: it needs no server and no network, so you can copy it to another computer.

### A first thing to try
1. Open `bundles/modem.html`. The lesson **Free exploration** is already chosen.
2. Click **Channel** in the stage bar and lower **Es/N0 at saturation** (signal against noise) to about 10 dB. The constellation
   spreads and bit errors start to count.
3. Click **FEC encoder** and choose **conv 1/2**. The errors stop, at the price of half the data rate.

Each guide starts with a short walkthrough like this one.

## The mathematics
Every model is written out in the source, and listed with its source in [docs/REFERENCES.md](docs/REFERENCES.md).

| Area | What is computed | Package |
|---|---|---|
| Transforms and spectra | radix-2 and Bluestein FFTs, Welch power spectra, spectrograms | `fft`, `dsp` |
| Filters and rate changes | windows, FIR and IIR design, root raised cosine, polyphase and Farrow resampling | `dsp` |
| Modulation and synchronization | constellations, pulse shaping, timing, carrier and frame recovery, equalizers | `dsp`, `modem` |
| Coding | scramblers, Hamming, convolutional with Viterbi, Reed-Solomon, DVB-S2 BCH and LDPC | `dsp`, `modem` |
| Noise and distortion | noise temperature, phase noise, amplifier nonlinearity, converter errors | `block`, `rf` |
| Antennas and propagation | aperture patterns, polarization, ITU-R path, rain, gas and noise models | `rf` |
| Satellite geometry | look angles, orbits (Kepler, SGP4/SDP4), polarization skew, link budgets | `satellite` |

The models are made for teaching. Do not use them to design or operate real equipment. Items marked **Illustrative** in
[docs/REFERENCES.md](docs/REFERENCES.md) and [apps/acu/MODELS.md](apps/acu/MODELS.md) are placeholders without a source.

## Using the library
The pages are built on a JavaScript library, which you can use on its own.

| Package | Contents |
|---|---|
| [`@rsl/ndarray`](packages/ndarray/README.md) | typed-array numeric core with a NumPy-like API |
| [`@rsl/fft`](packages/fft/README.md) | Fourier transforms of any length |
| [`@rsl/dsp`](packages/dsp/README.md) | filters, resampling, noise, coding, synchronization, spectra |
| [`@rsl/block`](packages/block/README.md) | blocks, graphs, probes, analytic spectra |
| [`@rsl/modem`](packages/modem/README.md) | digital transmitter and receiver, one block per stage |
| [`@rsl/rf`](packages/rf/README.md) | RF components, antennas, propagation, link budgets |
| [`@rsl/satellite`](packages/satellite/README.md) | look angles, orbits, polarization skew, transponder |
| [`@rsl/content`](packages/content/README.md) | reading lesson, scenario and site files |
| [`@rsl/ui`](packages/ui/README.md) | the look and parts the pages share |
| [`rsl`](packages/rsl/README.md) | all of the above in one bundle |

The packages are not published to npm; use them from a built checkout. `npm run api` writes the API reference to
`docs/api/`.

A graph of blocks can be run in two ways:
- `graph.step(n)` / `graph.run(total)`: sample by sample. Use it for waveforms, constellations, eye diagrams and
  anything transient.
- `graph.spectrum(bins)`: analytic. The same blocks pass power spectra along with no samples; use it for spectrum views
  and carrier-to-noise ratios. `rsl.block.psdSpectrum(scene)` gives plot data and
  `rsl.block.carrierToNoise(band, bandwidthHz)` the ratios. A custom block needs a `psd1` (or `psd`) method to take part.

The pages themselves are in [`apps/modem`](apps/modem/README.md), [`apps/acu`](apps/acu/README.md) and
[`apps/sandbox`](apps/sandbox/README.md). No library package depends on them.

## Contributing
Bug reports and corrections to a model are welcome as
[issues](https://github.com/Anonoei/RSL/issues). To work on the code, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License
Copyright (C) 2026 Anonoei. RSL is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your
option) any later version. It comes with no warranty. See [LICENSE](LICENSE) and, for material from others,
[THIRD-PARTY.md](THIRD-PARTY.md).

RSL is not affiliated with or endorsed by the ITU or any other organization whose publications it cites.
