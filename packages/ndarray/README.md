# @rsl/ndarray

Arrays on typed storage with a NumPy-like API, including complex numbers (interleaved `cf32` and `cf64`).

```js
import { ndarray, linspace, exp } from "@rsl/ndarray";

const t = linspace(0, 1, 8);
const x = new ndarray([{ real: 1, imag: 1 }, { real: 0, imag: -1 }]);
console.log(t.size, exp(t).get([0]), x.dtype.name, x.mul(x).toString());
```

Differences from NumPy: `slice` returns a copy, not a view; there are no 64-bit integer types; broadcasting covers one
and two dimensions.

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
