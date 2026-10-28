// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Sources for the constants and formulas: docs/REFERENCES.md, "Geometry and orbits". */

/** WGS 84 semi-major axis (Earth equatorial radius), m */
export const R_EARTH = 6378137.0;
/** WGS 84 flattening */
export const WGS84_F = 1 / 298.257223563;

/** "wgs84": the ellipsoid, geodetic latitude. "sphere": radius R_EARTH, as in textbook look-angle formulas. */
export type EarthModel = "wgs84" | "sphere";

/** Earth-fixed position [x, y, z] (m) of a point at geodetic latitude/longitude and height; x toward longitude 0 */
export function geodeticToEcef(latDeg: number, lonDeg: number, altM = 0, earth: EarthModel = "wgs84"): [number, number, number] {
    const d = Math.PI / 180, lat = latDeg * d, lon = lonDeg * d;
    const e2 = earth === "sphere" ? 0 : WGS84_F * (2 - WGS84_F);
    const n = R_EARTH / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    const p = (n + altM) * Math.cos(lat);
    return [p * Math.cos(lon), p * Math.sin(lon), (n * (1 - e2) + altM) * Math.sin(lat)];
}

/** angle between two pointing directions (azimuth/elevation in degrees), degrees */
export function angularSeparationDeg(az1: number, el1: number, az2: number, el2: number): number {
    const d = Math.PI / 180;
    const c = Math.sin(el1 * d) * Math.sin(el2 * d) + Math.cos(el1 * d) * Math.cos(el2 * d) * Math.cos((az1 - az2) * d);
    return Math.acos(Math.max(-1, Math.min(1, c))) / d;
}

/**
 * Where a target at (az, el) sits relative to a dish boresight at (azB, elB), as seen from behind the dish:
 * the off-axis angle and its direction (0 = right, 90 = up), ready for the `Antenna` pointing parameters.
 */
export function pointingOffset(azB: number, elB: number, az: number, el: number): { offAxisDeg: number; directionDeg: number } {
    const d = Math.PI / 180, dAz = (az - azB) * d;
    const right = Math.cos(el * d) * Math.sin(dAz);
    const up = Math.cos(elB * d) * Math.sin(el * d) - Math.sin(elB * d) * Math.cos(el * d) * Math.cos(dAz);
    return { offAxisDeg: angularSeparationDeg(azB, elB, az, el), directionDeg: Math.atan2(up, right) / d };
}

/** mean Earth radius used for great-circle paths, m */
export const R_MEAN = 6371e3;

/** great-circle distance and initial bearing (clockwise from true north) between two points on a spherical Earth */
export function greatCircle(lat1: number, lon1: number, lat2: number, lon2: number): { distanceM: number; bearingDeg: number } {
    const d = Math.PI / 180, a = lat1 * d, b = lat2 * d, dl = (lon2 - lon1) * d;
    const h = Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(dl / 2) ** 2;
    const y = Math.sin(dl) * Math.cos(b), x = Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(dl);
    return { distanceM: 2 * R_MEAN * Math.asin(Math.min(1, Math.sqrt(h))), bearingDeg: (Math.atan2(y, x) / d + 360) % 360 };
}
