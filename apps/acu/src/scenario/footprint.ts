// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Satellite spot / regional beams in satellite-view angles. All numbers are illustrative (MODELS.md). */
import { aperturePattern, geodeticToEcef, R_EARTH, WGS84_F } from "@rsl/rf";
import { R_GEO } from "@rsl/satellite";
import { RAD, db, undb } from "../util";

export interface Beam {
    name: string;
    centerLatDeg: number;
    centerLonDeg: number;
    /** half-power widths seen from the satellite along the major and minor axes, deg */
    widthDeg: number;
    heightDeg: number;
    /** rotation of the major axis from east toward north */
    rotationDeg: number;
    peakEirpDbw: number;
    peakGtDbK: number;
}

const TAPER_DB = 20, FLOOR_DB = 32;
/** u at which the tapered aperture pattern is 3 dB down */
const U3 = (() => {
    let lo = 0, hi = 4;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (aperturePattern(m, TAPER_DB) ** 2 > 0.5) lo = m; else hi = m; }
    return lo;
})();

/** [east, north] angles (deg) from nadir at which a satellite at `satLon` sees a ground point */
export function satView(satLonDeg: number, latDeg: number, lonDeg: number): [number, number] {
    const p = geodeticToEcef(latDeg, lonDeg - satLonDeg);
    const down = R_GEO - p[0];
    return [Math.atan2(p[1], down) / RAD, Math.atan2(p[2], down) / RAD];
}

/** beam gain below the peak toward a ground point, dB (>= 0): main lobe, nulls and sidelobes over a floor */
export function beamLossDb(beam: Beam, satLonDeg: number, latDeg: number, lonDeg: number): number {
    const [x, y] = satView(satLonDeg, latDeg, lonDeg), [cx, cy] = satView(satLonDeg, beam.centerLatDeg, beam.centerLonDeg);
    const c = Math.cos(beam.rotationDeg * RAD), s = Math.sin(beam.rotationDeg * RAD), dx = x - cx, dy = y - cy;
    const r = Math.hypot((c * dx + s * dy) / beam.widthDeg, (-s * dx + c * dy) / beam.heightDeg);   // 0.5 = half power
    const g = aperturePattern(2 * U3 * r, TAPER_DB) ** 2;
    return -db(g + undb(-FLOOR_DB));
}

/** ground points [lat, lon] where the main lobe is `lossDb` (< 20) below its peak; a point that misses the Earth is [NaN, NaN] */
export function beamContour(beam: Beam, satLonDeg: number, lossDb: number, points = 72): [number, number][] {
    let lo = 0, hi = 1.2;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (-db(aperturePattern(2 * U3 * m, TAPER_DB) ** 2) < lossDb) lo = m; else hi = m; }
    const [cx, cy] = satView(satLonDeg, beam.centerLatDeg, beam.centerLonDeg);
    const c = Math.cos(beam.rotationDeg * RAD), s = Math.sin(beam.rotationDeg * RAD), out: [number, number][] = [];
    for (let k = 0; k <= points; k++) {
        const a = 2 * Math.PI * k / points, u = lo * beam.widthDeg * Math.cos(a), v = lo * beam.heightDeg * Math.sin(a);
        const ex = Math.tan((cx + c * u - s * v) * RAD), ey = Math.tan((cy + s * u + c * v) * RAD);
        // ray from the satellite (R_GEO, 0, 0) in direction (-1, ex, ey) onto the WGS 84 ellipsoid
        const q = 1 / (1 - WGS84_F) ** 2, dd = 1 + ex * ex + q * ey * ey, disc = R_GEO ** 2 - dd * (R_GEO ** 2 - R_EARTH ** 2);
        if (disc < 0) { out.push([NaN, NaN]); continue; }
        const t = (R_GEO - Math.sqrt(disc)) / dd, px = R_GEO - t, py = t * ex, pz = t * ey;
        out.push([Math.atan2(pz * q, Math.hypot(px, py)) / RAD, satLonDeg + Math.atan2(py, px) / RAD]);
    }
    return out;
}
