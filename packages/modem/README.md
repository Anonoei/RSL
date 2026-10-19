# @rsl/modem

A digital transmitter and receiver, one block per stage: bit source, scramblers, error-correcting codes, interleaver,
framer, symbol mapper, pulse shaper, channel impairments, automatic gain control (AGC), matched filter, timing, frequency and carrier recovery,
equalizer, frame synchronizer, demapper, decoder and error meter. All stages share one `LinkFormat`.
`tests/chain.js` wires a complete link. The page built on it is
[RSL Modem](../../apps/modem/README.md).

```js
import { Graph } from "@rsl/block";
import { LinkFormat, BitSource, SymbolMapper, Scrambler, Encoder, Interleaver, Framer, PulseShaper } from "@rsl/modem";

const link = new LinkFormat({ modulation: "qpsk", code: "hamming" });
const g = new Graph();
g.chain([["data", new BitSource()], new Scrambler(link), new Encoder(link), new Interleaver(link), new Framer(link),
    new SymbolMapper(link), ["tx", new PulseShaper()]]);
g.run(8192);
console.log(g.output("tx")[0].data.size);
```

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
