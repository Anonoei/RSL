// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Third-order intermodulation of a set of signals in one amplifier. Each triple makes a product at f_i + f_j - f_k of
 * power d K P_i P_j P_k, with d = 4 when i and j differ and 1 when they are the same (the two-tone case). A modulated
 * signal also spreads onto itself (spectral regrowth); an unmodulated one does not.
 */
export interface Tone {
    freqHz: number;
    /** symbol rate; 0 for a line */
    widthHz: number;
    /** power in the units K expects (input drive, or watts) */
    power: number;
}

export interface Product {
    freqHz: number;
    /** equivalent symbol rate of the product's spectrum (0 for a line) */
    widthHz: number;
    power: number;
}

/** share of a modulated signal's own third-order term that appears as regrowth around it (illustrative) */
export const REGROWTH = 0.1;

export function thirdOrder(tones: Tone[], k: number): Product[] {
    const out: Product[] = [], n = tones.length;
    for (let i = 0; i < n; i++) {
        for (let j = i; j < n; j++) {
            for (let m = 0; m < n; m++) {
                const self = i === j && j === m;
                if (!self && (m === i || m === j)) continue;                    // that is compression, not a new product
                const a = tones[i]!, b = tones[j]!, c = tones[m]!;
                if (self && a.widthHz === 0) continue;
                const power = k * a.power * b.power * c.power * (self ? REGROWTH : i === j ? 1 : 4);
                if (power > 0) out.push({ freqHz: a.freqHz + b.freqHz - c.freqHz, widthHz: Math.hypot(a.widthHz, b.widthHz, c.widthHz), power });
            }
        }
    }
    return out;
}
