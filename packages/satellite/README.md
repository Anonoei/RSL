# @rsl/satellite

Satellite work on top of `@rsl/rf`: look angles and slant range, orbits (Kepler with the Earth's oblateness J2, the SGP4/SDP4
propagators, tables), feed polarization skew, geostationary (GEO) station keeping and transponders: a bent-pipe chain
(`addTransponder`), one block with traffic of its own and an uplink input (`TransponderBlock`), and what an operator
schedules (`makeTransponders`, `makeCarriers`, `MODCODS`, and the operating-point formulas).

```js
import { geoLook } from "@rsl/satellite";

const look = geoLook(40, -105, -101);     // station latitude and longitude, satellite longitude (degrees east)
console.log(look.azimuthDeg, look.elevationDeg, look.rangeM);
```

The SGP4/SDP4 propagator is translated from the code of Vallado, Crawford, Hujsak and Kelso
([AIAA 2006-6753](https://celestrak.org/publications/AIAA/2006-6753/)); see [THIRD-PARTY.md](../../THIRD-PARTY.md).

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
