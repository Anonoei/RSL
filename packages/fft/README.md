# @rsl/fft

Discrete Fourier transforms of any length (radix-2, Bluestein otherwise): `fft`, `ifft`, `rfft`, `fftfreq`,
`rfftfreq`, `fftshift`, `ifftshift`, and `FFTPlan` for repeated sizes. Conventions follow `numpy.fft`.

```js
import { ndarray } from "@rsl/ndarray";
import { fft, ifft } from "@rsl/fft";

const x = new ndarray([1, 0, -1, 0, 1, 0]);
console.log(ifft(fft(x)).toString());
```

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
