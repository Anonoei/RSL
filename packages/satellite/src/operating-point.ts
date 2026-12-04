// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Operating point of a transponder on a Saleh AM/AM curve normalized to saturation (x = 1, output 1):
 * out(x) = (2x / (1 + x^2))^2 in power, gain relative to the saturated gain g(x) = (2 / (1 + x^2))^2.
 */
import { K_B } from "@rsl/rf";
import { Transponder } from "./transponder-plan";

const C = 299792458;
const db = (x: number) => 10 * Math.log10(Math.max(x, 1e-40));
const undb = (x: number) => 10 ** (x / 10);
/** what the relayed noise needs of a satellite */
export interface SatelliteGt { beam: { peakGtDbK: number } }

export const gainAt = (x2: number) => (2 / (1 + x2)) ** 2;

/**
 * Coefficient of the third-order products, referred to the saturated output, at total drive x^2. At small signal it is
 * the cubic term of 2x - 2x^3; the extra compression keeps it realistic toward saturation (illustrative).
 */
export const intermodK = (x2: number) => 4 / (1 + x2) ** 4;

/** input drive x^2 giving an output `out` (power relative to saturation, <= 1), below saturation */
export function driveFor(out: number): number {
    const p = Math.sqrt(Math.min(Math.max(out, 0), 1));
    if (p === 0) return 0;
    const x = (1 - Math.sqrt(1 - p * p)) / p;
    return x * x;
}

/** input drive of the scheduled carriers */
export function scheduledDrive(tp: Transponder): number {
    return driveFor(Math.min(0.9, tp.carriers.reduce((s, c) => s + undb(c.powerDb), 0)));
}

/** uplink C/N0 (dBHz) of a signal that saturates the transponder: SFD + G/T - 10log(4 pi / lambda^2) - 10log k */
export function saturatedUplinkCn0(sat: SatelliteGt, tp: Transponder): number {
    const lambda = C / tp.uplinkHz;
    return tp.sfdDbWm2 + tp.padDb + sat.beam.peakGtDbK - db(4 * Math.PI / lambda ** 2) - db(K_B);
}

/**
 * Relayed uplink noise as downlink EIRP density, W/Hz: the saturated EIRP less the saturated uplink C/N0, raised by
 * the transponder's gain at its operating point. `eirpSatDbw` is the saturated EIRP toward the observer.
 */
export function relayDensity(sat: SatelliteGt, tp: Transponder, eirpSatDbw: number, x2: number): number {
    return undb(eirpSatDbw - saturatedUplinkCn0(sat, tp)) * gainAt(x2);
}

/** combined input/output channel filter, |H|^2 at `df` from the transponder center */
export const channelShape = (df: number, bandwidthHz: number) => 1 / (1 + (2 * df / (1.03 * bandwidthHz)) ** 16);
