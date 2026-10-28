// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** External radio noise (ITU-R P.372). Sources: docs/REFERENCES.md, "External noise". */
import { T0, fromDb } from "../core/util";

/** Fam = c - d log10(f / MHz), dB above kT0 */
const CURVES = {
    "city": [76.8, 27.7], "residential": [72.5, 27.7], "rural": [67.2, 27.7], "quiet-rural": [53.6, 28.6],
    "galactic": [52.0, 23.0],
} as const;

export type NoiseEnvironment = keyof typeof CURVES;
export const NOISE_ENVIRONMENTS = Object.keys(CURVES) as NoiseEnvironment[];

/** above this the city curve is replaced by the business-area measurements */
const CITY_UHF_FROM_MHZ = 250;

/** highest frequency (MHz) each estimate is stated for */
const UPPER_MHZ: Record<NoiseEnvironment, number> = { "city": 900, "residential": 250, "rural": 250, "quiet-rural": 30, "galactic": 100 };

/**
 * Median external noise figure Fa (dB). The curves c - d log f are those of ITU-R P.372. For "city" above 250 MHz,
 * beyond their range, the business-area expression Fa = 44.3 - 12.3 log f (200 to 900 MHz) is used instead: it is
 * given in ITU handbook HDB-44 and P.372-7, was dropped from later editions without a replacement, and rests on old
 * measurements. It sits 4.4 dB above the curve at the 250 MHz changeover. Check `externalNoiseExtrapolated` for
 * results outside the stated ranges. Atmospheric (lightning) noise depends on place, season and hour and is not
 * included.
 */
export function externalNoiseFigureDb(environment: NoiseEnvironment, freqHz: number): number {
    const mhz = freqHz / 1e6;
    if (environment === "city" && mhz > CITY_UHF_FROM_MHZ) return 44.3 - 12.3 * Math.log10(mhz);
    const [c, d] = CURVES[environment];
    return c - d * Math.log10(mhz);
}

/**
 * Whether the estimate is outside its stated range: below 0.3 MHz, or above 900 MHz (city), 250 MHz (residential,
 * rural), 100 MHz (galactic) or 30 MHz (quiet rural, which is noise reflected by the ionosphere and so needs a
 * frequency the ionosphere reflects; 30 MHz is a generous limit chosen here).
 */
export function externalNoiseExtrapolated(environment: NoiseEnvironment, freqHz: number): boolean {
    return freqHz < 0.3e6 || freqHz > UPPER_MHZ[environment] * 1e6;
}

/** the same as an antenna temperature, K: T = T0 10^(Fa/10) */
export function externalNoiseTempK(environment: NoiseEnvironment, freqHz: number): number {
    return T0 * fromDb(externalNoiseFigureDb(environment, freqHz));
}
