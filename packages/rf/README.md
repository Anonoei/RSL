# @rsl/rf

Radio-frequency models as blocks and functions: converters, amplifiers and linearizers, data converters, passive parts
and noise; dish, wire and Yagi antennas; free space, atmosphere and the ITU-R methods, ground wave, terrain,
Longley-Rice and HF skywave; link and interference budgets (the sum of the gains, losses and noise along a path).

```js
import { linkBudget, combineCn, cascade } from "@rsl/rf";

const down = linkBudget({ eirpDbw: 50, pathLossDb: 206, gOverTDbK: 20, symbolRate: 10e6, bitsPerSymbol: 1.5 });
console.log(down.cnDb, combineCn(down.cnDb, 25));
console.log(cascade([{ kind: "passive", lossDb: 0.3 }, { kind: "amp", gainDb: 60, nfDb: 0.8 }], 40).tInRef);
```

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
