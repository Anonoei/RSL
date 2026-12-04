// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Carriers inside a transponder, as the satellite operator has scheduled them. */
import { RNG } from "@rsl/dsp";
import { MODCODS } from "./modcod";

const db = (x: number) => 10 * Math.log10(Math.max(x, 1e-40));
const undb = (x: number) => 10 ** (x / 10);

export type CarrierKind = "tv" | "scpc" | "cw" | "burst" | "drift";

export interface Carrier {
    id: string;
    kind: CarrierKind;
    /** center relative to the transponder center, Hz */
    offsetHz: number;
    /** symbol rate; 0 for an unmodulated (CW) carrier */
    symbolRate: number;
    rolloff: number;
    /** "CW" or a name from `MODCODS` */
    modcod: string;
    /** downlink power relative to the transponder's saturated EIRP at nominal loading, dB */
    powerDb: number;
    /** bursting carriers: on for `duty` of every `periodS` seconds */
    burst?: { periodS: number; duty: number; phaseS: number };
    /** drifting carriers: sinusoidal frequency wander */
    drift?: { ampHz: number; periodS: number; phaseS: number };
}

export const occupiedHz = (c: Carrier) => c.symbolRate * (1 + c.rolloff);
/** occupied width, with a nominal 1 kHz for an unmodulated carrier */
export const lineWidthHz = (c: Carrier) => Math.max(occupiedHz(c), 1e3);
/** farthest a carrier ever extends from its scheduled center, including any drift */
export const reachHz = (c: Carrier) => lineWidthHz(c) / 2 + (c.drift?.ampHz ?? 0);

/** offset (Hz) at time t and whether the carrier is transmitting */
export function carrierAt(c: Carrier, tS: number): { offsetHz: number; on: boolean } {
    let offsetHz = c.offsetHz, on = true;
    if (c.drift) offsetHz += c.drift.ampHz * Math.sin(2 * Math.PI * (tS + c.drift.phaseS) / c.drift.periodS);
    if (c.burst) on = (((tS + c.burst.phaseS) / c.burst.periodS) % 1) < c.burst.duty;
    return { offsetHz, on };
}

const pick = <T>(r: RNG, a: T[]) => a[r.int(0, a.length)]!;
const range = (r: RNG, lo: number, hi: number) => lo + r.uniform() * (hi - lo);

/** the draws from the television carriers' 0.3 up to this are vacant transponders */
const VACANT_BELOW = 0.55;

/** fill one transponder of width `bwHz`; ids are prefixed with `id` */
export function makeCarriers(r: RNG, id: string, bwHz: number): Carrier[] {
    const kind = r.uniform();
    if (kind < 0.3) {                                   // one full-transponder television carrier
        const rolloff = pick(r, [0.2, 0.25, 0.35]);
        return [{ id: `${id}.1`, kind: "tv", offsetHz: 0, symbolRate: Math.floor(0.95 * bwHz / (1 + rolloff) / 1e5) * 1e5, rolloff,
            modcod: pick(r, MODCODS.filter(m => m.esn0Db > 4 && m.esn0Db < 11)).name, powerDb: -range(r, 0.8, 1.8) }];
    }
    if (kind < 0.37) return [];                         // vacant transponder: only its noise pedestal shows
    const out: Carrier[] = [], usable = 0.92 * bwHz, want = r.int(3, 14);
    for (let tries = 0; tries < 80 && out.length < want; tries++) {
        const roll = r.uniform();
        const type: CarrierKind = roll < 0.06 ? "cw" : roll < 0.14 ? "burst" : roll < 0.19 ? "drift" : "scpc";
        const rs = type === "cw" ? 0 : Math.round(range(r, 0.25, Math.min(12, usable / 3e6)) * 100) * 1e4;
        const rolloff = pick(r, [0.2, 0.25, 0.35]), occ = Math.max(rs * (1 + rolloff), 20e3);
        const ampHz = type === "drift" ? range(r, 0.3e6, 1.2e6) : 0;
        const half = occ / 2 + ampHz;
        if (2 * half >= usable) continue;
        const offsetHz = range(r, -usable / 2 + half, usable / 2 - half);
        const clash = out.some(o => Math.abs(o.offsetHz - offsetHz) < half + Math.max(occupiedHz(o), 20e3) / 2 + (o.drift?.ampHz ?? 0) + 150e3);
        if (clash) continue;
        const c: Carrier = { id: `${id}.${out.length + 1}`, kind: type, offsetHz, symbolRate: rs, rolloff,
            modcod: type === "cw" ? "CW" : pick(r, MODCODS.filter(m => m.esn0Db < 9)).name, powerDb: 0 };
        if (type === "burst") c.burst = { periodS: range(r, 1.5, 6), duty: range(r, 0.2, 0.6), phaseS: range(r, 0, 6) };
        if (type === "drift") c.drift = { ampHz, periodS: range(r, 30, 120), phaseS: range(r, 0, 120) };
        out.push(c);
    }
    // share the output power (about equal density, +/- 3 dB per carrier) so the total sits at the multi-carrier back-off
    const weights = out.map(c => Math.max(c.symbolRate, 0.3e6) * undb(range(r, -3, 3)));
    const total = weights.reduce((a, b) => a + b, 0), obo = range(r, 3, 5);
    const load = Math.min(1, out.reduce((a, c) => a + Math.max(c.symbolRate * (1 + c.rolloff), 0.3e6), 0) / usable / 0.7);
    out.forEach((c, i) => { c.powerDb = db(weights[i]! / total) - obo + db(Math.max(load, 0.2)); });
    // more stand vacant than that. Their traffic is drawn and then dropped, so every other transponder keeps its own
    return kind < VACANT_BELOW ? [] : out.sort((a, b) => a.offsetHz - b.offsetHz);
}
