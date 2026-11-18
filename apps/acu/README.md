# RSL ACU

A satellite antenna controller simulator for training: point a dish at randomly generated geostationary satellites,
peak and polarize it, transmit, and watch what each action does to the signal.

It lives in this repository but is not part of the RSL library: it uses `@rsl/rf`, `@rsl/satellite` and `@rsl/dsp`,
nothing in RSL depends on it, and the `rsl` bundle does not include it.

## Run
From the repository root: `npm install`, `npm run build`, then open `apps/acu/web/index.html` in a browser.

How to use the page: [docs/guide/app/acu.md](../../docs/guide/app/acu.md). Lessons, sites and antennas are in `content/`; code using the library loads them with `addContent` before making a station.

## Library use
```js
import { readFileSync } from "node:fs";
import { parse } from "@rsl/content";
import { addContent, Simulator } from "acu";

for (const name of ["sites.js", "antennas.js", "lessons.js"]) {
    const file = import.meta.resolve("acu/package.json").replace("package.json", `content/${name}`);
    addContent(parse(readFileSync(new URL(file), "utf8"), name), name);
}

const sim = new Simulator({ seed: 2, diameterM: 3.8, band: "Ku" });
sim.acu.selected = sim.satellites[1].id;
sim.acu.start("acquire");
sim.runUntilIdle();
sim.acu.start("autoPeak");
sim.runUntilIdle();
const signal = sim.signals()[0];
console.log(sim.carrierQuality(signal), sim.demodulate(signal));
```
`sim.step(seconds)` advances time. `sim.analyzer(settings)` returns a spectrum trace. The controller and its routines
see only encoders, receivers and published satellite data. `sim.truth()`, the true pointing, is for instructors and tests;
its polarization error is `NaN` for a satellite with nothing in the present band.

Models, sources and limits: [MODELS.md](MODELS.md).
