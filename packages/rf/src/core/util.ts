// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray } from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";
export { NoiseSource, uniqueSeed } from "@rsl/block";

/** Boltzmann constant, J/K */
export const K_B = 1.380649e-23;
/** IEEE reference temperature, K */
export const T0 = 290;

export const fromDb = (db: number) => 10 ** (db / 10);
export const toDb = (x: number) => 10 * Math.log10(x);
export const dbmToW = (dbm: number) => 10 ** ((dbm - 30) / 10);
export const wToDbm = (w: number) => 10 * Math.log10(w) + 30;

/**
 * Antennas and paths depend on the frequency on the air, so a signal at 0 Hz (a source whose center frequency was not
 * set) is refused rather than turned into samples that are not numbers. `who` is the block's class name.
 */
export function needCarrier(who: string, fcHz: number): void {
    if (!(Math.abs(fcHz) > 0)) throw new Error(`${who}: the signal's center frequency is 0 Hz; set it at the source, or convert the signal up first`);
}

/** x plus Gaussian noise of total power `power` (W per sample), keeping x's dtype */
export function withNoise(x: ndarray, power: number, rng: dsp.RNG): ndarray {
    if (!(power > 0)) return x;
    const n = dsp.noise(x.size, power, rng, x.dtype.complex ? "cf64" : "f64");
    return x.add(n.reshape(...x.shape)).astype(x.dtype);
}
