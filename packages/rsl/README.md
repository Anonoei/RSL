# rsl

All of the library in one bundle: `rsl.ndarray`, `rsl.fft`, `rsl.dsp`, `rsl.block`, `rsl.modem`, `rsl.rf`,
`rsl.satellite`, `rsl.content` and `rsl.ui`. In a browser, load `dist/rsl.iife.js` with a script element and use `rsl`, the only global the library creates. The pages' stylesheet is `@rsl/ui/ui.css`.

```js
import rsl from "rsl";

console.log(Object.keys(rsl));
```

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
