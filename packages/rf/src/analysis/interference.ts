// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Interference budgets: adjacent satellites, cross-polarization, adjacent channels, sun outage. */
import { rc } from "@rsl/dsp";
import type { Antenna } from "../antennas/dish";
import { combineCn } from "./linkbudget";
import { fromDb, toDb } from "../core/util";

/** how much weaker a signal from `offAxisDeg` is received than one on boresight (same polarization), dB */
export function offAxisDiscriminationDb(antenna: Antenna, freqHz: number, offAxisDeg: number): number {
    return antenna.effectiveGainDbi(freqHz, 0) - antenna.effectiveGainDbi(freqHz, offAxisDeg);
}

export interface Interferer {
    /** separation from the wanted satellite as seen by the antenna, deg */
    separationDeg: number;
    /** its power density in the wanted channel relative to the wanted signal, dB (EIRP difference) */
    relativeDb?: number;
}
/** C/I from adjacent satellites (downlink), dB */
export function adjacentSatelliteCiDb(antenna: Antenna, freqHz: number, others: Interferer[]): number {
    const sum = others.reduce((s, o) => s + fromDb((o.relativeDb ?? 0) - offAxisDiscriminationDb(antenna, freqHz, o.separationDeg)), 0);
    return -toDb(sum);
}

/**
 * C/I from a neighbouring root-raised-cosine carrier after the receive matched filter, dB.
 * `spacingHz` is the center separation, `relativeDb` the neighbour's power relative to the wanted carrier.
 */
export function adjacentChannelCiDb(i: { symbolRate: number; rolloff: number; spacingHz: number; relativeDb?: number; adjacentRate?: number }): number {
    const Rs = i.symbolRate, Ra = i.adjacentRate ?? Rs, b = i.rolloff, N = 4000;
    /** raised-cosine spectrum with unit value in the passband, whose integral is the symbol rate */
    const shape = (f: number, rate: number) => {
        const x = Math.abs(f) / rate, lo = (1 - b) / 2, hi = (1 + b) / 2;
        return x <= lo ? 1 : x >= hi ? 0 : 0.5 * (1 + Math.cos(Math.PI / b * (x - lo)));
    };
    const span = (1 + b) * Rs / 2, df = 2 * span / N;
    let overlap = 0;
    for (let k = 0; k < N; k++) { const f = -span + (k + 0.5) * df; overlap += shape(f, Rs) * shape(f - i.spacingHz, Ra) * df; }
    return -(i.relativeDb ?? 0) - toDb(overlap / Ra);
}

/** brightness temperature of the quiet Sun at a frequency, K (activity 1 = quiet) */
export function sunBrightnessK(freqHz: number, activity = 1): number { return 120000 * activity * (freqHz / 1e9) ** -0.75; }

/**
 * Extra antenna noise temperature while the Sun is near the beam, K: the share of a Gaussian beam of half-power width
 * `beamwidthDeg` that falls on the solar disk (0.53 deg across), falling off with the separation.
 */
export function sunNoiseTempK(freqHz: number, beamwidthDeg: number, separationDeg = 0, activity = 1): number {
    const D = 0.53, width2 = beamwidthDeg ** 2 + Math.LN2 * D * D;
    const onSun = 1 - Math.exp(-Math.LN2 * (D / beamwidthDeg) ** 2);
    return sunBrightnessK(freqHz, activity) * onSun * Math.exp(-4 * Math.LN2 * separationDeg ** 2 / width2);
}

export interface InterferenceBudget {
    cnUpDb?: number; cnDownDb?: number;
    /** intermodulation */
    cImDb?: number;
    /** adjacent satellite, cross-polarization, adjacent channel */
    cAsiDb?: number; cXpiDb?: number; cAciDb?: number;
}
/** total C/(N + I) of independent contributions, dB */
export function totalCniDb(b: InterferenceBudget): number {
    const parts = Object.values(b).filter((v): v is number => v !== undefined && Number.isFinite(v));
    return parts.length ? combineCn(...parts) : Infinity;
}
