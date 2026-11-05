// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { KeplerOrbit } from "./orbit";
import { R_GEO } from "./look";
import { gmstRad } from "./orbit";

/**
 * A geostationary satellite inside its station-keeping box: a little inclination makes it swing north and south once a
 * day, and a little eccentricity east, west and in range. `observe` on the result gives the slowly varying range,
 * range rate (Doppler) and delay. J2 is left out, as station keeping cancels the drift it would cause.
 */
export function geoStationKeeping(o: { lonDeg: number; inclinationDeg?: number; eccentricity?: number; epoch: number }): KeplerOrbit {
    // at the epoch the satellite is at the ascending node and perigee, above the requested longitude
    const raan = o.lonDeg + gmstRad(o.epoch) * 180 / Math.PI;
    return new KeplerOrbit({ epoch: o.epoch, semiMajorAxisM: R_GEO, eccentricity: o.eccentricity ?? 0, inclinationDeg: o.inclinationDeg ?? 0,
        raanDeg: ((raan % 360) + 360) % 360, argPerigeeDeg: 0, meanAnomalyDeg: 0 }, false);
}
