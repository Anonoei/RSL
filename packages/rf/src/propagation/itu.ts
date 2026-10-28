// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * ITU-R propagation prediction methods for Earth-space paths, with local climate values entered by hand (the
 * Recommendations' digital maps are not included).
 */
import { OXYGEN_LINES, WATER_LINES } from "./p676-lines";

const RAD = Math.PI / 180, R_EARTH_KM = 8500;

// ---- rain: P.838-3 and P.618-14 --------------------------------------------
type Fit = { a: number[]; b: number[]; c: number[]; m: number; k: number };
const KH: Fit = { a: [-5.33980, -0.35351, -0.23789, -0.94158], b: [-0.10008, 1.26970, 0.86036, 0.64552], c: [1.13098, 0.45400, 0.15354, 0.16817], m: -0.18961, k: 0.71147 };
const KV: Fit = { a: [-3.80595, -3.44965, -0.39902, 0.50167], b: [0.56934, -0.22911, 0.73042, 1.07319], c: [0.81061, 0.51059, 0.11899, 0.27195], m: -0.16398, k: 0.63297 };
const AH: Fit = { a: [-0.14318, 0.29591, 0.32177, -5.37610, 16.1721], b: [1.82442, 0.77564, 0.63773, -0.96230, -3.29980], c: [-0.55187, 0.19822, 0.13164, 1.47828, 3.43990], m: 0.67849, k: -1.95537 };
const AV: Fit = { a: [-0.07771, 0.56727, -0.20238, -48.2991, 48.5833], b: [2.33840, 0.95545, 1.14520, 0.791669, 0.791459], c: [-0.76284, 0.54039, 0.26809, 0.116226, 0.116479], m: -0.053739, k: 0.83433 };
const fit = (t: Fit, lf: number) => t.a.reduce((s, a, j) => s + a * Math.exp(-(((lf - t.b[j]!) / t.c[j]!) ** 2)), 0) + t.m * lf + t.k;

/**
 * Coefficients of the rain specific attenuation gamma = k R^alpha (P.838-3, 1 to 1000 GHz) for a path elevation and a
 * polarization tilt from horizontal (45 for circular).
 */
export function rainCoefficients(freqHz: number, elevationDeg = 0, tiltDeg = 0): { k: number; alpha: number } {
    const lf = Math.log10(freqHz / 1e9);
    const kH = 10 ** fit(KH, lf), kV = 10 ** fit(KV, lf), aH = fit(AH, lf), aV = fit(AV, lf);
    const x = Math.cos(elevationDeg * RAD) ** 2 * Math.cos(2 * tiltDeg * RAD);
    const k = (kH + kV + (kH - kV) * x) / 2;
    return { k, alpha: (kH * aH + kV * aV + (kH * aH - kV * aV) * x) / (2 * k) };
}
/** dB/km at a rain rate in mm/h */
export function rainSpecificDbPerKm(freqHz: number, rateMmH: number, elevationDeg = 0, tiltDeg = 0): number {
    const { k, alpha } = rainCoefficients(freqHz, elevationDeg, tiltDeg);
    return k * rateMmH ** alpha;
}

export interface RainPathInputs {
    freqHz: number;
    elevationDeg: number;
    latDeg: number;
    /** rain rate exceeded 0.01 % of an average year, mm/h (local data or P.837) */
    rate001: number;
    /** rain height above sea level, km (P.839) */
    rainHeightKm: number;
    stationHeightKm?: number;
    tiltDeg?: number;
    /** percentage of an average year the attenuation is exceeded, 0.001 to 5 */
    percent?: number;
}
/** slant-path rain attenuation exceeded for `percent` of the year, dB (P.618-14 section 2.2.1.1) */
export function rainAttenuationDb(i: RainPathInputs): number {
    const th = i.elevationDeg, s = Math.sin(th * RAD), hs = i.stationHeightKm ?? 0, dh = i.rainHeightKm - hs, p = i.percent ?? 0.01;
    if (dh <= 0 || !(i.rate001 > 0)) return 0;
    const f = i.freqHz / 1e9, lat = Math.abs(i.latDeg);
    const Ls = th >= 5 ? dh / s : 2 * dh / (Math.sqrt(s * s + 2 * dh / R_EARTH_KM) + s);
    const LG = Ls * Math.cos(th * RAD), g = rainSpecificDbPerKm(i.freqHz, i.rate001, th, i.tiltDeg ?? 0);
    const r = 1 / (1 + 0.78 * Math.sqrt(LG * g / f) - 0.38 * (1 - Math.exp(-2 * LG)));
    const zeta = Math.atan2(dh, LG * r) / RAD, LR = zeta > th ? LG * r / Math.cos(th * RAD) : dh / s, chi = lat < 36 ? 36 - lat : 0;
    const v = 1 / (1 + Math.sqrt(s) * (31 * (1 - Math.exp(-th / (1 + chi))) * Math.sqrt(LR * g) / (f * f) - 0.45));
    const A001 = g * LR * v;
    if (p === 0.01) return A001;
    const beta = p >= 1 || lat >= 36 ? 0 : th >= 25 ? -0.005 * (lat - 36) : -0.005 * (lat - 36) + 1.8 - 4.25 * s;
    return A001 * (p / 0.01) ** -(0.655 + 0.033 * Math.log(p) - 0.045 * Math.log(A001) - beta * (1 - p) * s);
}

/**
 * Cross-polarization discrimination caused by rain (and ice) not exceeded when the co-polar attenuation is `cpaDb`
 * (P.618-14 section 4.1: 6 to 55 GHz, elevation up to 60 deg; 4 to 6 GHz by frequency scaling from 6 GHz).
 */
export function rainXpdDb(freqHz: number, elevationDeg: number, cpaDb: number, tiltDeg = 45, percent = 0.01): number {
    const f0 = freqHz / 1e9, f = Math.max(6, f0), lf = Math.log10(f);
    const Cf = f < 9 ? 60 * lf - 28.3 : f < 36 ? 26 * lf + 4.1 : 35.9 * lf - 11.3;
    const V = f < 9 ? 30.8 * f ** -0.21 : f < 20 ? 12.8 * f ** 0.19 : f < 40 ? 22.6 : 13.0 * f ** 0.15;
    const CA = V * Math.log10(Math.max(cpaDb, 1e-3));
    const Ct = -10 * Math.log10(1 - 0.484 * (1 + Math.cos(4 * tiltDeg * RAD)));
    const Ce = -40 * Math.log10(Math.cos(Math.min(elevationDeg, 60) * RAD));
    const sigma = percent >= 1 ? 0 : percent >= 0.1 ? 5 : percent >= 0.01 ? 10 : 15, Cs = 0.0053 * sigma * sigma;
    const rain = Cf - CA + Ct + Ce + Cs, xpd = rain - rain * (0.3 + 0.1 * Math.log10(percent)) / 2;
    return f0 >= 6 ? xpd : xpd - 20 * Math.log10(f0 / f);
}

// ---- clouds: P.840-9 -------------------------------------------------------
/** cloud liquid water specific attenuation coefficient, (dB/km)/(g/m^3), at liquid temperature T */
export function cloudKl(freqHz: number, tempK: number): number {
    const f = freqHz / 1e9, t = 300 / tempK - 1;
    const e0 = 77.66 + 103.3 * t, e1 = 0.0671 * e0, e2 = 3.52, fp = 20.20 - 146 * t + 316 * t * t, fs = 39.8 * fp;
    const im = f * (e0 - e1) / (fp * (1 + (f / fp) ** 2)) + f * (e1 - e2) / (fs * (1 + (f / fs) ** 2));
    const re = (e0 - e1) / (1 + (f / fp) ** 2) + (e1 - e2) / (1 + (f / fs) ** 2) + e2;
    const eta = (2 + re) / im;
    return 0.819 * f / (im * (1 + eta * eta));
}
/** slant-path cloud attenuation, dB, for a columnar liquid water content in kg/m^2 (P.840-9 section 3.1) */
export function cloudAttenuationDb(freqHz: number, elevationDeg: number, liquidKgM2: number): number {
    const f = freqHz / 1e9;
    const shape = 0.1522 * Math.exp(-((f + 23.9589) ** 2) / 3.2991e3) + 11.51 * Math.exp(-((f - 219.2096) ** 2) / 2.7595e6) - 10.4912;
    return cloudKl(freqHz, 273.75) * shape * liquidKgM2 / Math.sin(Math.max(5, elevationDeg) * RAD);
}

// ---- gases: P.676-13 Annex 1 ----------------------------------------------
/** specific attenuation of dry air and water vapour, dB/km: dry pressure p (hPa), temperature T (K), vapour density (g/m^3) */
export function gasSpecificDbPerKm(freqHz: number, pressureHpa = 1013.25, tempK = 288.15, vapourGm3 = 7.5): { oxygen: number; water: number } {
    const f = freqHz / 1e9, th = 300 / tempK, e = vapourGm3 * tempK / 216.7, p = pressureHpa;
    const shape = (f0: number, df: number, delta: number) => f / f0 * ((df - delta * (f0 - f)) / ((f0 - f) ** 2 + df * df) + (df - delta * (f0 + f)) / ((f0 + f) ** 2 + df * df));
    let oxygen = 0, water = 0;
    for (const [f0, a1, a2, a3, a4, a5, a6] of OXYGEN_LINES as [number, number, number, number, number, number, number][]) {
        const S = a1 * 1e-7 * p * th ** 3 * Math.exp(a2 * (1 - th));
        const width = Math.sqrt((a3 * 1e-4 * (p * th ** (0.8 - a4) + 1.1 * e * th)) ** 2 + 2.25e-6);
        oxygen += S * shape(f0, width, (a5 + a6 * th) * 1e-4 * (p + e) * th ** 0.8);
    }
    for (const [f0, b1, b2, b3, b4, b5, b6] of WATER_LINES as [number, number, number, number, number, number, number][]) {
        const S = b1 * 1e-1 * e * th ** 3.5 * Math.exp(b2 * (1 - th));
        const w = b3 * 1e-4 * (p * th ** b4 + b5 * e * th ** b6);
        const width = 0.535 * w + Math.sqrt(0.217 * w * w + 2.1316e-12 * f0 * f0 / th);
        water += S * shape(f0, width, 0);
    }
    const d = 5.6e-4 * (p + e) * th ** 0.8;                     // equation (9)
    oxygen += f * p * th * th * (6.14e-5 / (d * (1 + (f / d) ** 2)) + 1.4e-12 * p * th ** 1.5 / (1 + 1.9e-5 * f ** 1.5));
    return { oxygen: 0.1820 * f * oxygen, water: 0.1820 * f * water };
}

/**
 * Gaseous attenuation from the ground to space, dB, integrating the line-by-line specific attenuation up through a
 * simple reference atmosphere: 6.5 K/km lapse to the tropopause at 11 km, hydrostatic pressure, and water vapour
 * decaying with a 2 km scale height. Flat-layer geometry, so for elevations of 5 deg and above.
 */
export function gasAttenuationDb(freqHz: number, elevationDeg: number,
        surface: { pressureHpa?: number; tempK?: number; vapourGm3?: number } = {}): number {
    const P0 = surface.pressureHpa ?? 1013.25, T0 = surface.tempK ?? 288.15, rho0 = surface.vapourGm3 ?? 7.5;
    const GMR = 34.1632;                                     // g M / R, K/km
    const at = (h: number) => {
        const T = h < 11 ? T0 - 6.5 * h : T0 - 71.5, T11 = T0 - 71.5;
        const total = h < 11 ? P0 * (T / T0) ** (GMR / 6.5) : P0 * (T11 / T0) ** (GMR / 6.5) * Math.exp(-GMR * (h - 11) / T11);
        const rho = rho0 * Math.exp(-h / 2);
        return { T, rho, dry: Math.max(0, total - rho * T / 216.7) };
    };
    let zenith = 0;
    // layers growing with height, finest near the ground
    for (let h = 0, d = 0.05; h < 40; h += d, d = Math.min(2, d * 1.08)) {
        const a = at(h + d / 2), g = gasSpecificDbPerKm(freqHz, a.dry, a.T, a.rho);
        zenith += (g.oxygen + g.water) * d;
    }
    return zenith / Math.sin(Math.max(5, elevationDeg) * RAD);
}

// ---- tropospheric scintillation: P.618-14 section 2.4.1 ---------------------
/** fade depth from tropospheric scintillation exceeded for `percent` of time (0.01 to 50), dB; elevation 5 deg and above */
export function scintillationFadeDb(i: { freqHz: number; elevationDeg: number; diameterM: number; efficiency?: number; nWet: number; percent: number }): number {
    const s = Math.sin(i.elevationDeg * RAD), f = i.freqHz / 1e9;
    const sRef = 3.6e-3 + 1e-4 * i.nWet, L = 2 * 1000 / (Math.sqrt(s * s + 2.35e-4) + s);
    const x = 1.22 * (i.efficiency ?? 0.5) * i.diameterM ** 2 * (f / L);
    const arg = 3.86 * (x * x + 1) ** (11 / 12) * Math.sin(11 / 6 * Math.atan(1 / x)) - 7.08 * x ** (5 / 6);
    if (arg <= 0) return 0;
    const sigma = sRef * f ** (7 / 12) * Math.sqrt(arg) / s ** 1.2, l = Math.log10(i.percent);
    return (-0.061 * l ** 3 + 0.072 * l ** 2 - 1.71 * l + 3.0) * sigma;
}

// ---- ionosphere: P.531-16 ---------------------------------------------------
/** Faraday rotation, rad: mean field along the path (T), total electron content (el/m^2) */
export function faradayRotationRad(freqHz: number, tec: number, fieldT = 5e-5): number {
    return 2.36e-14 * fieldT * tec / (freqHz / 1e9) ** 2;
}
/** group delay in excess of free space, s */
export function ionosphericDelayS(freqHz: number, tec: number): number { return 1.345e-7 * tec / freqHz ** 2; }
