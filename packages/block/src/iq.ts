// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * The flaws of an I/Q path: gain and phase imbalance between the two rails, I' = I, Q' = g (Q cos p - I sin p), and a
 * DC offset on each, which in a modulator is the carrier leaking through.
 */
import { ndarray } from "@rsl/ndarray";
import { PsdBand, scalePsd, mirrorPsd } from "./psd";

const imbalance = (gainDb: number, phaseDeg: number) => [10 ** (gainDb / 20), phaseDeg * Math.PI / 180] as const;

/** the same flaws as y = mu x + nu x*: the wanted signal and its image */
export function iqCoefficients(gainDb: number, phaseDeg: number): { mu: [number, number]; nu: [number, number] } {
    const [g, p] = imbalance(gainDb, phaseDeg);
    return { mu: [(1 + g * Math.cos(p)) / 2, -g * Math.sin(p) / 2], nu: [(1 - g * Math.cos(p)) / 2, -g * Math.sin(p) / 2] };
}

/** complex samples through the imbalance, then offset by `dc` (I and Q, in sample units) */
export function iqImpair(x: ndarray, gainDb: number, phaseDeg: number, dc: [number, number]): ndarray {
    const [g, p] = imbalance(gainDb, phaseDeg), c = Math.cos(p), s = Math.sin(p), y = x.copy();
    for (let i = 0; i < x.size; i++) {
        const re = x.data[2 * i]!, im = x.data[2 * i + 1]!;
        y.data[2 * i] = re + dc[0];
        y.data[2 * i + 1] = g * (im * c - re * s) + dc[1];
    }
    return y;
}

/** the spectrum side of `iqImpair`: the image taken from the mirrored band, and `dcW` of power at the middle */
export function iqImpairPsd(b: PsdBand, gainDb: number, phaseDeg: number, dcW: number): PsdBand {
    const { mu, nu } = iqCoefficients(gainDb, phaseDeg), mu2 = mu[0] ** 2 + mu[1] ** 2, nu2 = nu[0] ** 2 + nu[1] ** 2;
    let x = b;
    if (nu2 > 0 || mu2 !== 1) {
        const mir = mirrorPsd(b);
        x = { ...scalePsd(b, mu2), distortion: b.distortion.map((v, k) => mu2 * v + nu2 * (mir.signal[k]! + mir.distortion[k]! + mir.noise[k]!)) };
    }
    if (dcW > 0) {
        const n = x.signal.length;
        x = { ...x, distortion: x.distortion.slice() };
        x.distortion[n / 2] = x.distortion[n / 2]! + dcW * n / x.meta.Fs;
    }
    return x;
}
