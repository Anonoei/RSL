// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { K_B, T0, fromDb, toDb } from "../core/util";

const C = 299792458;

/** free-space path loss, dB */
export function fspl(distanceM: number, freqHz: number): number {
    return 20 * Math.log10(4 * Math.PI * distanceM * freqHz / C);
}

/** one stage of a receive chain for the Friis cascade */
export type CascadeStage =
    | { kind: "amp"; gainDb: number; nfDb: number }
    | { kind: "loss"; lossDb: number; physTempK?: number };

/**
 * Noise temperature at the cascade output, and total gain, for a chain fed by a source of temperature `tIn`.
 * Gain is linear. Output temperature T_out = G (T_in + T_e) for amplifiers, T_in/L + Tp (1 - 1/L) for losses.
 */
export function cascade(stages: CascadeStage[], tIn = 0): { gainDb: number; tOut: number; tInRef: number } {
    let t = tIn, g = 1;
    for (const s of stages) {
        if (s.kind === "amp") { const G = fromDb(s.gainDb); t = G * (t + T0 * (fromDb(s.nfDb) - 1)); g *= G; }
        else { const L = fromDb(s.lossDb), Tp = s.physTempK ?? T0; t = t / L + Tp * (1 - 1 / L); g /= L; }
    }
    return { gainDb: toDb(g), tOut: t, tInRef: t / g };
}

/** receive system noise temperature referred to the input of the chain (antenna temp + cascade) */
export function systemTemp(antennaK: number, stages: CascadeStage[]): number {
    return cascade(stages, antennaK).tInRef;
}

export interface LinkInputs {
    eirpDbw: number;
    /** total path loss: free space + atmosphere + rain + pointing/polarization, dB */
    pathLossDb: number;
    /** receive G/T, dB/K */
    gOverTDbK: number;
    symbolRate: number;
    /** bits per symbol times code rate */
    bitsPerSymbol: number;
    /** noise bandwidth, Hz (default: the symbol rate) */
    noiseBw?: number;
}

/** Carrier-to-noise-density and the usual derived figures for one link, all in dB */
export function linkBudget(l: LinkInputs) {
    const kDb = toDb(K_B);
    const cn0 = l.eirpDbw - l.pathLossDb + l.gOverTDbK - kDb;            // dB-Hz
    const cn = cn0 - toDb(l.noiseBw ?? l.symbolRate);
    const esn0 = cn0 - toDb(l.symbolRate);
    return { cn0DbHz: cn0, cnDb: cn, esn0Db: esn0, ebn0Db: esn0 - toDb(l.bitsPerSymbol) };
}

/** combine independent C/N-like ratios (dB), e.g. uplink, downlink and interference: 1/(C/N)tot = sum 1/(C/N)i */
export function combineCn(...cnDb: number[]): number {
    return -toDb(cnDb.reduce((s, x) => s + 1 / fromDb(x), 0));
}
