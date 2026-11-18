// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Frequency plans and polarizations, as data. Per-band figures other than the frequencies are illustrative (MODELS.md). */
import { jones, Jones } from "@rsl/rf";

export type BandName = "C" | "Ku";

export interface Band {
    name: BandName;
    uplinkHz: [number, number];
    downlinkHz: [number, number];
    /** f_downlink = f_uplink - translationHz */
    translationHz: number;
    /** station LNB local oscillator */
    lnbLoHz: number;
    /** C-band LNBs mix from above (L-band = LO - RF), which inverts the spectrum */
    highSideLo: boolean;
    lnbNfDb: number;
    /** rain loss relative to the Ku-downlink figure the rain setting is given in */
    rain: number;
    uplinkRain: number;
    /** zenith gas absorption, dB */
    gasDb: number;
    /** saturated beam EIRP, G/T, beacon EIRP and saturating flux density ranges */
    eirpDbw: [number, number];
    gtDbK: [number, number];
    beaconDbw: [number, number];
    sfdDbWm2: [number, number];
    /** share of satellites using circular polarization */
    circularShare: number;
    /** station transmitter size relative to the Ku package */
    bucScale: number;
    /** the smallest dish whose beam tells neighboring satellites apart, m */
    resolvingDishM: number;
}

export const KU: Band = {
    name: "Ku", uplinkHz: [14.0e9, 14.5e9], downlinkHz: [11.7e9, 12.2e9], translationHz: 2.3e9, lnbLoHz: 10.75e9, highSideLo: false,
    lnbNfDb: 0.8, rain: 1, uplinkRain: 1.4, gasDb: 0.07, eirpDbw: [49, 54], gtDbK: [2, 8], beaconDbw: [16, 21], sfdDbWm2: [-96, -92],
    circularShare: 0, bucScale: 1, resolvingDishM: 1.2,
};
export const CBAND: Band = {
    name: "C", uplinkHz: [5.925e9, 6.425e9], downlinkHz: [3.7e9, 4.2e9], translationHz: 2.225e9, lnbLoHz: 5.15e9, highSideLo: true,
    lnbNfDb: 0.3, rain: 0.1, uplinkRain: 0.25, gasDb: 0.04, eirpDbw: [37, 43], gtDbK: [-4, 2], beaconDbw: [11, 16], sfdDbWm2: [-96, -92],
    circularShare: 0.5, bucScale: 2, resolvingDishM: 2.4,
};
export const BANDS: Record<BandName, Band> = { C: CBAND, Ku: KU };

/** L-band frequency of an RF downlink frequency, and back */
export const toIf = (band: Band, rfHz: number) => (band.highSideLo ? band.lnbLoHz - rfHz : rfHz - band.lnbLoHz);
export const fromIf = (band: Band, ifHz: number) => (band.highSideLo ? band.lnbLoHz - ifHz : band.lnbLoHz + ifHz);

/** H / V linear, R / L circular */
export type Pol = "H" | "V" | "R" | "L";
export const isCircular = (p: Pol) => p === "R" || p === "L";
export const otherPol = (p: Pol): Pol => ({ H: "V", V: "H", R: "L", L: "R" } as const)[p];
export const polName = (p: Pol) => ({ H: "Horizontal", V: "Vertical", R: "Right-hand circular", L: "Left-hand circular" })[p];
/**
 * Nominal angle of a polarization: of the field for linear, of the major axis of the slightly elliptical wave for
 * circular. The two polarizations of a pair are at right angles, which makes their ports orthogonal.
 */
export const polTilt = (p: Pol) => (p === "V" || p === "L" ? 90 : 0);

/** Jones vector of polarization `p` with its linear angle or ellipse orientation at `tiltDeg` */
export function polJones(p: Pol, tiltDeg: number, axialRatioDb = 0): Jones {
    return isCircular(p) ? jones(p === "R" ? "rhcp" : "lhcp", tiltDeg, axialRatioDb) : jones("linear", tiltDeg);
}
