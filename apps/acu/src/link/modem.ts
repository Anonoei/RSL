// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** A demodulator driven by the carrier's Es/(N0 + I0): lock state, error rate and a constellation. */
import { constellation, metrics, special, RNG } from "@rsl/dsp";
import { ModCod, modcod } from "../scenario/modcod";
import { db, undb, RAD } from "../util";

/** ideal points [i0, q0, i1, q1, ...] with unit mean power; `ringRatio` applies to 16APSK (default: code rate 3/4) */
export function symbolPoints(modulation: ModCod["modulation"], ringRatio = 2.85): Float64Array {
    if (modulation !== "16APSK") return constellation(modulation.toLowerCase()).points;
    const r1 = Math.sqrt(16 / (4 + 12 * ringRatio ** 2)), r2 = ringRatio * r1, out: number[] = [];
    for (let k = 0; k < 4; k++) out.push(r1 * Math.cos((45 + 90 * k) * RAD), r1 * Math.sin((45 + 90 * k) * RAD));
    for (let k = 0; k < 12; k++) out.push(r2 * Math.cos((15 + 30 * k) * RAD), r2 * Math.sin((15 + 30 * k) * RAD));
    return Float64Array.from(out);
}

/** bit error ratio before decoding, in noise */
export function uncodedBer(modulation: ModCod["modulation"], esn0Db: number, ringRatio?: number): number {
    const k = { "QPSK": 2, "8PSK": 3, "16APSK": 4 }[modulation];
    if (modulation !== "16APSK") return Math.min(0.5, metrics.theoryBer(modulation.toLowerCase(), esn0Db - db(k)));
    // nearest-neighbor union bound
    const p = symbolPoints(modulation, ringRatio), n = p.length / 2, sigma = Math.sqrt(undb(-esn0Db) / 2);
    let dmin = Infinity;
    const dist = (a: number, b: number) => Math.hypot(p[2 * a]! - p[2 * b]!, p[2 * a + 1]! - p[2 * b + 1]!);
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) dmin = Math.min(dmin, dist(a, b));
    let ser = 0;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
        if (a !== b && dist(a, b) < 1.35 * dmin) ser += 0.5 * special.erfc(dist(a, b) / (2 * Math.SQRT2 * sigma)) / n;
    }
    return Math.min(0.5, ser / k);
}

export interface Demod {
    modcod: ModCod;
    esn0Db: number;
    marginDb: number;
    /** "locked": above the coding threshold; "errors": synchronized but the code cannot cope; "unlocked" */
    state: "locked" | "errors" | "unlocked";
    ber: number;
    /** received symbols [i, q, ...] for a constellation display */
    symbols: Float64Array;
    ideal: Float64Array;
}

/** how far below the coding threshold the synchronizer still holds, dB */
const SYNC_MARGIN_DB = 2.5;

export function demodulate(name: string, esn0Db: number, rng: RNG, count = 500): Demod {
    const mc = modcod(name), ideal = symbolPoints(mc.modulation, mc.ringRatio), n = ideal.length / 2;
    const marginDb = esn0Db - mc.esn0Db;
    const state = marginDb >= 0 ? "locked" : marginDb > -SYNC_MARGIN_DB ? "errors" : "unlocked";
    const sigma = Math.sqrt(undb(-esn0Db) / 2), symbols = new Float64Array(2 * count);
    // gain control normalizes signal plus noise
    const agc = 1 / Math.sqrt(1 + undb(-esn0Db));
    for (let s = 0; s < count; s++) {
        const k = rng.int(0, n), i = ideal[2 * k]! + sigma * rng.normal(), q = ideal[2 * k + 1]! + sigma * rng.normal();
        // without carrier lock the phase is arbitrary and the points smear into rings
        const a = state === "unlocked" ? 2 * Math.PI * rng.uniform() : 0, c = Math.cos(a), sn = Math.sin(a);
        symbols[2 * s] = agc * (c * i - sn * q); symbols[2 * s + 1] = agc * (sn * i + c * q);
    }
    return { modcod: mc, esn0Db, marginDb, state, ber: uncodedBer(mc.modulation, esn0Db, mc.ringRatio), symbols, ideal };
}
