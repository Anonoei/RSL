// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Transponder plan: staggered channels on two linear polarizations. */
import { RNG } from "@rsl/dsp";
import { Carrier, makeCarriers } from "./carriers";

/** H / V linear, R / L circular */
export type Pol = "H" | "V" | "R" | "L";
export const otherPol = (p: Pol): Pol => ({ H: "V", V: "H", R: "L", L: "R" } as const)[p];
/** what a plan needs of a frequency band */
export interface PlanBand {
    downlinkHz: [number, number];
    /** f_downlink = f_uplink - translationHz */
    translationHz: number;
    /** range of the flux density that saturates a transponder, dBW/m^2 */
    sfdDbWm2: [number, number];
}

export interface Transponder {
    id: string;
    /** downlink polarization; the uplink uses the orthogonal one */
    pol: Pol;
    uplinkPol: Pol;
    downlinkHz: number;
    uplinkHz: number;
    bandwidthHz: number;
    /** saturated EIRP relative to the beam's, dB */
    eirpOffsetDb: number;
    /** flux density that saturates the transponder from the beam center with no attenuator, dBW/m^2 */
    sfdDbWm2: number;
    /** gain step (attenuator) setting, dB: raises the saturating flux and lowers the relayed noise */
    padDb: number;
    carriers: Carrier[];
}

/** channels are kept this far inside the band edges, leaving room for the beacons */
export const EDGE_HZ = 6e6;
const GUARD_HZ = 4e6;

export function makeTransponders(r: RNG, satId: string, band: PlanBand, pols: [Pol, Pol] = ["H", "V"]): Transponder[] {
    const out: Transponder[] = [];
    const base = [36e6, 36e6, 54e6, 72e6][r.int(0, 4)]!;
    for (const [index, pol] of pols.entries()) {
        let left = band.downlinkHz[0] + EDGE_HZ + (index ? base / 2 : 0), n = 1;
        while (true) {
            const room = band.downlinkHz[1] - EDGE_HZ - left;
            let bw = r.uniform() < 0.75 ? base : [36e6, 54e6, 72e6][r.int(0, 3)]!;
            if (bw > room) bw = 36e6;
            if (bw > room) break;
            const id = `${satId}-${pol}${n++}`, downlinkHz = left + bw / 2;
            out.push({ id, pol, uplinkPol: otherPol(pol), downlinkHz, uplinkHz: downlinkHz + band.translationHz, bandwidthHz: bw,
                eirpOffsetDb: r.uniform() * 2 - 1, sfdDbWm2: band.sfdDbWm2[0] + r.uniform() * (band.sfdDbWm2[1] - band.sfdDbWm2[0]), padDb: r.int(0, 7) * 2,
                carriers: makeCarriers(r, id, bw) });
            left += bw + GUARD_HZ;
        }
    }
    return out;
}
