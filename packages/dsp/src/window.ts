// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, dt } from "@rsl/ndarray";
import { i0 } from "./special";

const COSINE: Record<string, number[]> = {
    hann: [0.5, 0.5],
    hamming: [0.54, 0.46],
    blackman: [0.42, 0.5, 0.08],
    blackmanharris: [0.35875, 0.48829, 0.14128, 0.01168],
    flattop: [0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368],
};

export interface WindowOpts {
    /** symmetric (filter design, default) or periodic (spectral analysis) */
    sym?: boolean;
    /** kaiser shape parameter */
    beta?: number;
}

/** Window of length n as a float64 ndarray: hann, hamming, blackman, blackmanharris, flattop, kaiser, rect */
export function window(name: string, n: number, opts: WindowOpts = {}): ndarray {
    const sym = opts.sym ?? true;
    const out = ndarray._raw(dt.f64, [n]);
    if (n === 1) { out.data[0] = 1; return out; }
    const M = sym ? n - 1 : n;
    if (name === "rect" || name === "boxcar") { out.data.fill(1); return out; }
    if (name === "kaiser") {
        const beta = opts.beta ?? 8.6, d = i0(beta);
        for (let i = 0; i < n; i++) {
            const r = 2 * i / M - 1;
            out.data[i] = i0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / d;
        }
        return out;
    }
    const a = COSINE[name];
    if (!a) throw new Error(`Unknown window '${name}'`);
    for (let i = 0; i < n; i++) {
        let v = 0;
        for (let k = 0; k < a.length; k++) v += (k % 2 ? -1 : 1) * a[k]! * Math.cos(2 * Math.PI * k * i / M);
        out.data[i] = v;
    }
    return out;
}
