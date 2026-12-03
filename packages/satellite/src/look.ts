// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Look angles to satellites. Sources for the constants and formulas: docs/REFERENCES.md, "Geometry and orbits". */
import { R_EARTH, geodeticToEcef, EarthModel } from "@rsl/rf";

/** geostationary orbit radius from Earth's center, m */
export const R_GEO = 42164.17e3;

export interface Look {
    elevationDeg: number;
    /** clockwise from true north */
    azimuthDeg: number;
    rangeM: number;
    /**
     * Angle of the satellite's vertical (north) polarization from the station's local vertical, in (-90, 90]:
     * counter-clockwise positive, seen from behind the dish looking at the satellite. Some references use the
     * opposite sign (clockwise positive).
     */
    skewDeg: number;
}

/** Look angles, slant range and polarization skew from a ground station to a geostationary satellite */
export function geoLook(latDeg: number, lonDeg: number, satLonDeg: number, altM = 0, earth: EarthModel = "wgs84"): Look {
    const dlon = (satLonDeg - lonDeg) * Math.PI / 180;
    return lookTo(latDeg, lonDeg, [R_GEO * Math.cos(dlon), R_GEO * Math.sin(dlon), 0], altM, earth);
}

/**
 * Look angles to a satellite at `sat` = [x, y, z] meters in the station's frame: x toward the station's meridian
 * on the equator, y east, z north (an Earth-fixed frame rotated so the station longitude is 0, which is why
 * `lonDeg` does not enter). For a position in ordinary Earth-fixed coordinates use `lookEcef`.
 */
export function lookTo(latDeg: number, lonDeg: number, sat: [number, number, number], altM = 0, earth: EarthModel = "wgs84"): Look {
    void lonDeg;
    const d = Math.PI / 180, lat = latDeg * d;
    const [sx, , sz] = geodeticToEcef(latDeg, 0, altM, earth);
    const vx = sat[0] - sx, vy = sat[1], vz = sat[2] - sz;
    const range = Math.hypot(vx, vy, vz);
    // local east/north/up at the station (up is the geodetic normal)
    const up = [Math.cos(lat), 0, Math.sin(lat)], east = [0, 1, 0], north = [-Math.sin(lat), 0, Math.cos(lat)];
    const dot = (a: number[]) => a[0]! * vx + a[1]! * vy + a[2]! * vz;
    const E = dot(east), N = dot(north), U = dot(up);
    const az = (Math.atan2(E, N) / d + 360) % 360;
    const dlon = Math.atan2(sat[1], sat[0]);
    let skew = Math.atan2(Math.sin(dlon), Math.tan(lat)) / d;
    if (skew > 90) skew -= 180; else if (skew <= -90) skew += 180;       // a linear polarization is a line, not an arrow
    return { elevationDeg: Math.asin(U / range) / d, azimuthDeg: az, rangeM: range, skewDeg: skew };
}

/** `lookTo` for a satellite given in Earth-fixed (ECEF) coordinates */
export function lookEcef(latDeg: number, lonDeg: number, ecef: [number, number, number], altM = 0, earth: EarthModel = "wgs84"): Look {
    const l = lonDeg * Math.PI / 180, c = Math.cos(l), s = Math.sin(l);
    return lookTo(latDeg, lonDeg, [c * ecef[0] + s * ecef[1], -s * ecef[0] + c * ecef[1], ecef[2]], altM, earth);
}

/**
 * Position of a geosynchronous satellite in the frame used by `lookTo` (relative to the station longitude).
 * inclinationDeg > 0 makes the sub-satellite point trace a figure-eight over a sidereal day (86164 s).
 * `phaseDeg` is where in the orbit the satellite is at t = 0 (0 = ascending node). Circular orbit, no perturbations;
 * for anything else use `KeplerOrbit` or `TabulatedEphemeris`.
 */
export function geoSatPosition(satLonDeg: number, stationLonDeg: number, inclinationDeg = 0, tSeconds = 0, phaseDeg = 0): [number, number, number] {
    const d = Math.PI / 180, inc = inclinationDeg * d, u = (2 * Math.PI * tSeconds) / 86164.0905 + phaseDeg * d;
    const vx = Math.cos(u), vy = Math.sin(u) * Math.cos(inc), vz = Math.sin(u) * Math.sin(inc);
    // the Earth-fixed frame turns with the satellite's mean motion (the whole argument of latitude, so the phase does
    // not move the mean longitude), leaving only the figure-eight about satLon
    const th = u, c = Math.cos(th), s = Math.sin(th);
    const ex = c * vx + s * vy, ey = -s * vx + c * vy;
    const lon = (satLonDeg - stationLonDeg) * d, cl = Math.cos(lon), sl = Math.sin(lon);
    return [R_GEO * (cl * ex - sl * ey), R_GEO * (sl * ex + cl * ey), R_GEO * vz];
}
