# RSL: Radio Systems Lab
An educational tool for radio-frequency (RF) systems and the mathematics behind them: chain signal processing and RF
blocks in a web browser, and see the spectrum, waveform and constellation change. No radio hardware is needed.

- [Apps](https://anonoei.github.io/RSL/): RSL Sandbox, RSL Modem and RSL ACU, ready to run
- [Documentation](https://anonoei.github.io/RSL/docs/): guides, models and sources, packages and the API reference

![RSL Sandbox](docs/images/sandbox.png)

## Install
Nothing is needed to use the [hosted apps](https://anonoei.github.io/RSL/). To build them from a checkout, with
[git](https://git-scm.com) and [Node.js](https://nodejs.org) 22 or later:

```sh
git clone https://github.com/Anonoei/RSL.git
cd RSL
npm install
npm run build
npm run bundle          # bundles/sandbox.html, modem.html and acu.html
```

Each page is one self-contained file: it needs no server and no network, so you can copy it to another computer.

## Usage
| App | What it teaches | Guide |
|---|---|---|
| **RSL Sandbox** | how a whole system behaves: wire blocks into a graph, run it and share it | [Sandbox guide](docs/guide/app/sandbox.md) |
| **RSL Modem** | how a digital link carries bits: coding, modulation, an amplifier, a noisy channel and the receiver | [Modem guide](docs/guide/app/modem.md) |
| **RSL ACU** | how a satellite dish is aimed and set up to transmit (ACU: antenna control unit) | [ACU guide](docs/guide/app/acu.md) |

The apps are built on a JavaScript library, which you can use on its own. Blocks are wired into a graph:

```js
import { Graph, ToneSource, Awgn } from "@rsl/block";

const g = new Graph()
    .add("tone", new ToneSource({ Fs: 1e6, offset: 100e3, powerDbm: 0 }))
    .add("noise", new Awgn({ noiseDbm: -20 }), ["tone"]);
const probe = g.probe("noise");
g.run(16384);           // sample by sample: waveforms, constellations, anything transient
console.log(probe.power(), probe.psd().dbmPerHz.length);
```

`graph.spectrum(bins)` runs the same blocks analytically, on power spectra with no samples, for spectrum views and
carrier-to-noise ratios. The packages are not published to npm; use them from a built checkout.

## Learn more
| | |
|---|---|
| [Library](packages/rsl/README.md) | the packages, and what each computes |
| [Models and sources](docs/REFERENCES.md) | every model, its source and how far it was checked ([ACU models](apps/acu/MODELS.md)) |
| [Contributing](CONTRIBUTING.md) | setup, tests, CI and conventions; report bugs as [issues](https://github.com/Anonoei/RSL/issues) |
| [Third-party material](THIRD-PARTY.md) | code and data from others |

The models are made for teaching. Do not use them to design or operate real equipment.

## License
Copyright (C) 2026 Anonoei. RSL is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your
option) any later version. It comes with no warranty. See [LICENSE](LICENSE) and, for material from others,
[THIRD-PARTY.md](THIRD-PARTY.md).

RSL is not affiliated with or endorsed by the ITU or any other organization whose publications it cites.
