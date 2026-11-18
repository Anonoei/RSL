// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Earth-station sites and antenna packages by diameter. Equipment figures are illustrative (MODELS.md). */
import { Antenna, Reflector } from "@rsl/rf";
import { geoLook } from "@rsl/satellite";
import { Band, KU } from "./band";
import { wrap180 } from "../util";

export interface Site { name: string; latDeg: number; lonDeg: number; altM: number }

/** the sites of the content files */
export const SITES: Site[] = [];

export interface AxisSpec {
    fastDegS: number;
    slowDegS: number;
    accelDegS2: number;
    backlashDeg: number;
    encoderDeg: number;
    minDeg: number;
    maxDeg: number;
    /** shortest motor run a jog produces, s */
    minPulseS: number;
}

export interface AntennaPackage {
    diameterM: number;
    optics: "offset" | "center-fed";
    efficiency: number;
    blockageRatio: number;
    /** antenna noise temperature at high elevation, excluding the sky, K */
    antennaTempK: number;
    feedLossDb: number;
    lnb: { nfDb: number; gainDb: number };
    cableLossDb: number;
    /** isolation between the two OMT ports, dB */
    omtIsolationDb: number;
    /** saturated output of the transmitter, W */
    bucMaxW: number;
    /** axial ratio of the circular feed, dB */
    feedAxialRatioDb: number;
    /** the station narrows azimuth to the belt it can see (`azimuthTravel`) */
    az: AxisSpec;
    el: AxisSpec;
    pol: AxisSpec;
    /** wind-gust pointing jitter per unit wind setting, deg rms */
    windDeg: number;
}

/** azimuth travel provided beyond the points where the belt meets the horizon, deg */
export const TRAVEL_MARGIN_DEG = 10;

export interface BeltView {
    /** true bearing of the middle of the belt: toward the equator */
    meridianDeg: number;
    /** how far either side of the meridian the belt stays above the horizon, in azimuth, deg */
    halfArcDeg: number;
}

/** the part of the geostationary belt the Earth does not hide from a site */
export function visibleBelt(site: Site): BeltView {
    const meridianDeg = site.latDeg >= 0 ? 180 : 0;
    let halfArcDeg = 0;
    for (let d = -90; d <= 90; d += 0.1) {
        const look = geoLook(site.latDeg, site.lonDeg, site.lonDeg + d, site.altM);
        if (look.elevationDeg > 0) halfArcDeg = Math.max(halfArcDeg, Math.abs(wrap180(look.azimuthDeg - meridianDeg)));
    }
    return { meridianDeg, halfArcDeg };
}

/** azimuth limits of a satellite mount installed at a site, as encoder readings in degrees from true north */
export function azimuthTravel(site: Site): { minDeg: number; maxDeg: number } {
    const { meridianDeg, halfArcDeg } = visibleBelt(site), reach = Math.ceil(halfArcDeg) + TRAVEL_MARGIN_DEG;
    return { minDeg: meridianDeg - reach, maxDeg: meridianDeg + reach };
}

/** an antenna of a content file: a package without what follows from the band */
export type AntennaRecord = Omit<AntennaPackage, "lnb" | "bucMaxW"> & {
    /** saturated output of the transmitter at Ku band, W (the band scales it) */
    bucW: number;
    lnbGainDb: number;
};
/** the antennas of the content files, by rising diameter */
export const ANTENNAS: AntennaRecord[] = [];
/** their diameters, m */
export const DISH_SIZES: number[] = [];

export function antennaPackage(diameterM: number, band: Band = KU): AntennaPackage {
    const found = ANTENNAS.find(a => a.diameterM === diameterM);
    if (!found) throw new Error(`antenna size must be one of ${DISH_SIZES.join(", ")} m`);
    const { bucW, lnbGainDb, az, el, pol, ...rest } = found;
    return { ...rest, az: { ...az }, el: { ...el }, pol: { ...pol },
        lnb: { nfDb: band.lnbNfDb, gainDb: lnbGainDb }, bucMaxW: band.bucScale * bucW };
}

/** the antenna model (from `@rsl/rf`) for a package */
export function antennaOf(p: AntennaPackage): Antenna {
    return new Antenna({ role: "rx", diameterM: p.diameterM, efficiency: p.efficiency, blockageRatio: p.blockageRatio, optics: p.optics });
}
/** its reflector */
export const reflectorOf = (p: AntennaPackage): Reflector => antennaOf(p).reflector;
