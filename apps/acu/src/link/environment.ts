// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Station-side propagation, noise and geometry. Illustrative values are listed in MODELS.md. */
import { systemTemp } from "@rsl/rf";
import { geoSatPosition, lookTo, Look } from "@rsl/satellite";
import { Orbiter } from "../scenario/satellites";
import { Band } from "../scenario/band";
import { AntennaPackage, Site } from "../scenario/station";
import { RAD, undb } from "../util";

/** look angles from the published ephemeris, or (truth) including the station-keeping offset */
export function lookAt(site: Site, sat: Orbiter, tS: number, truth = false): Look {
    const lon = sat.lonDeg + (truth ? sat.keepingDeg : 0);
    const pos = geoSatPosition(lon, site.lonDeg, sat.inclinationDeg, tS, sat.phaseDeg);
    return lookTo(site.latDeg, site.lonDeg, pos, site.altM);
}

/** clear-air gas absorption plus rain along the slant path, dB. `rainDb` is the Ku-downlink rain setting. */
export function atmosphereDb(band: Band, elevationDeg: number, rainDb: number, uplink = false): number {
    return band.gasDb / Math.sin(Math.max(elevationDeg, 5) * RAD) + rainDb * (uplink ? band.uplinkRain : band.rain);
}

/** noise temperature at the antenna: own losses, ground spillover rising toward the horizon, and the sky */
export function antennaTempK(band: Band, pkg: AntennaPackage, elevationDeg: number, rainDb: number): number {
    const t = undb(-atmosphereDb(band, elevationDeg, rainDb));
    return pkg.antennaTempK + 90 * Math.exp(-Math.max(elevationDeg, 0) / 8) + 275 * (1 - t) + 2.7 * t;
}

/** the analyzer's noise figure at the end of the L-band cable, dB */
const ANALYZER_NF_DB = 15;

export function systemTempK(band: Band, pkg: AntennaPackage, elevationDeg: number, rainDb: number): number {
    return systemTemp(antennaTempK(band, pkg, elevationDeg, rainDb), [
        { kind: "loss", lossDb: pkg.feedLossDb },
        { kind: "amp", gainDb: pkg.lnb.gainDb, nfDb: pkg.lnb.nfDb },
        { kind: "loss", lossDb: pkg.cableLossDb },
        { kind: "amp", gainDb: 0, nfDb: ANALYZER_NF_DB },
    ]);
}

/** power gain from the antenna port to the analyzer input, dB */
export const chainGainDb = (pkg: AntennaPackage) => pkg.lnb.gainDb - pkg.feedLossDb - pkg.cableLossDb;
