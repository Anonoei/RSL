// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Where a site is, climatically: the inputs that the ITU-R models of rain, gas and scintillation take, read from maps
 * derived from the ERA5 reanalysis (see tools/gen-climate.py) instead of being entered by hand. They are not the digital
 * maps of the Recommendations. The maps are coarse (1.5 to 3 degrees, bilinear), so a value is typical of the region,
 * not of a hill or a valley.
 */
import { CLIMATE_MAPS } from "./climate-data";
import type { ClimateMap } from "./climate-data";
import { rainAttenuationDb, gasAttenuationDb } from "./itu";

const decoded = new Map<string, Int16Array>();
function samples(name: string, m: ClimateMap): Int16Array {
    let a = decoded.get(name);
    if (!a) {
        const bytes = new Uint8Array(m.data.length / 2);
        for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(m.data.slice(2 * i, 2 * i + 2), 16);
        a = new Int16Array(bytes.buffer);
        decoded.set(name, a);
    }
    return a;
}

/** a map's value at a point: bilinear in latitude and longitude (the longitude wraps) */
export function mapValue(name: keyof typeof CLIMATE_MAPS, latDeg: number, lonDeg: number): number {
    const m = CLIMATE_MAPS[name]!, a = samples(name, m);
    const y = (Math.max(-90, Math.min(90, latDeg)) + 90) / m.step, x = (((lonDeg % 360) + 360) % 360) / m.step;
    const i = Math.min(Math.floor(y), m.rows - 2), j = Math.floor(x), fy = y - i, fx = x - j, j1 = (j + 1) % m.cols;
    const at = (r: number, c: number) => a[r * m.cols + c]! / m.scale;
    return (at(i, j) * (1 - fx) + at(i, j1) * fx) * (1 - fy) + (at(i + 1, j) * (1 - fx) + at(i + 1, j1) * fx) * fy;
}

export interface Climate {
    /** rain rate exceeded 0.01 % of an average year, mm/h (by the method of P.837-7) */
    rate001: number;
    /** rain height above sea level, km: the mean 0 degree isotherm height plus 0.36 km (P.839-4) */
    rainHeightKm: number;
    /** wet term of the surface refractivity annual mean (formula of P.453) */
    nWet: number;
    /** integrated water vapour annual mean, kg/m^2 */
    vapourKgM2: number;
}

/** the climate of a place, from the maps */
export function climateAt(latDeg: number, lonDeg: number): Climate {
    return {
        rate001: Math.max(0, mapValue("rain", latDeg, lonDeg)),
        rainHeightKm: Math.max(0, mapValue("rainHeight", latDeg, lonDeg)) + 0.36,
        nWet: Math.max(0, mapValue("nWet", latDeg, lonDeg)),
        vapourKgM2: Math.max(0, mapValue("vapour", latDeg, lonDeg)),
    };
}

/**
 * The attenuation of a slant path to a station at `latDeg`, `lonDeg` that the weather of the maps adds, dB: rain exceeded
 * for `percent` of an average year (P.618-14), and the gases (P.676) with the water vapour density that the integrated
 * vapour of the map gives over a 2 km scale height. The elevation is above the horizon, at the station.
 */
export function siteAttenuationDb(o: { latDeg: number; lonDeg: number; freqHz: number; elevationDeg: number; percent?: number; stationHeightKm?: number }):
    { rainDb: number; gasDb: number; climate: Climate } {
    const c = climateAt(o.latDeg, o.lonDeg);
    const rainDb = rainAttenuationDb({ freqHz: o.freqHz, elevationDeg: o.elevationDeg, latDeg: o.latDeg, rate001: c.rate001,
        rainHeightKm: c.rainHeightKm, stationHeightKm: o.stationHeightKm ?? 0, percent: o.percent ?? 0.01 });
    const gasDb = gasAttenuationDb(o.freqHz, o.elevationDeg, { vapourGm3: c.vapourKgM2 / 2 });
    return { rainDb, gasDb, climate: c };
}
