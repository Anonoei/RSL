// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, helpers } from "@rsl/ndarray";

export function get_bits(num: number, points: number) {
    return helpers.randint(0, points, num);
}

/** BPSK (2 points) or QPSK (4 points) symbols, each followed by sps - 1 zeros. See `map` for other constellations. */
export function map_bits(symbols: ArrayLike<number> | ndarray, points: number, sps: number) {
    const bits: ArrayLike<number> = symbols instanceof ndarray ? symbols.data : symbols;
    let iLUT: Array<number> = [];
    let qLUT: Array<number> = [];
    if (points == 2) {
        iLUT = [-1, 1];
        qLUT = [0, 0];
    } else if (points == 4) {
        iLUT = [-1, 1, -1, 1];
        qLUT = [1, 1, -1, -1];
    } else throw new Error(`map_bits: 2 or 4 points, not ${points}; use map() for other constellations`);
    let arr = new ndarray(bits.length * sps, {dtype: "cf64"});
    for (let i = 0; i < bits.length; i++) {
        const bit = bits[i]!;
        arr.setFlat(i*sps, {real: iLUT[bit]!, imag: qLUT[bit]!});
        for (let j = 1; j < sps; j++) {
            arr.setFlat((i*sps)+j, {real: 0, imag: 0})
        }
    }
    return arr;
}

// ---- constellations -------------------------------------------------------

/** Gray-labelled constellation with unit average power. points[2*label], points[2*label+1] = I, Q. */
export interface Constellation {
    name: string;
    bitsPerSymbol: number;
    points: Float64Array;
}

const gray = (k: number) => k ^ (k >> 1);

export function constellation(name: string): Constellation {
    const n = name.toLowerCase();
    let m: RegExpExecArray | null;
    if (n === "bpsk") return { name: n, bitsPerSymbol: 1, points: Float64Array.from([1, 0, -1, 0]) };
    if (n === "qpsk") {   // DVB-S2 / 802.11 style: bit0 -> I, bit1 -> Q
        const a = Math.SQRT1_2;
        return { name: n, bitsPerSymbol: 2, points: Float64Array.from([a, a, a, -a, -a, a, -a, -a]) };
    }
    if ((m = /^(\d+)psk$/.exec(n))) {
        const M = Number(m[1]), k = Math.log2(M);
        if (!Number.isInteger(k)) throw new Error(`PSK order must be a power of two: ${name}`);
        const pts = new Float64Array(2 * M);
        for (let i = 0; i < M; i++) {
            const label = gray(i);
            pts[2 * label] = Math.cos(2 * Math.PI * i / M); pts[2 * label + 1] = Math.sin(2 * Math.PI * i / M);
        }
        return { name: n, bitsPerSymbol: k, points: pts };
    }
    if ((m = /^(\d+)qam$/.exec(n))) {
        const M = Number(m[1]), k = Math.log2(M), L = Math.sqrt(M);
        if (!Number.isInteger(L) || !Number.isInteger(k)) throw new Error(`Only square QAM is supported: ${name}`);
        const half = k / 2, scale = 1 / Math.sqrt(2 * (M - 1) / 3);
        const pts = new Float64Array(2 * M);
        for (let i = 0; i < L; i++) for (let q = 0; q < L; q++) {
            const label = (gray(i) << half) | gray(q);
            pts[2 * label] = (2 * i - (L - 1)) * scale; pts[2 * label + 1] = (2 * q - (L - 1)) * scale;
        }
        return { name: n, bitsPerSymbol: k, points: pts };
    }
    throw new Error(`Unknown constellation '${name}'`);
}

/** Map bits (MSB first within each symbol) to complex symbols. */
export function map(bits: ArrayLike<number>, c: Constellation, dtype: "cf32" | "cf64" = "cf64"): ndarray {
    const k = c.bitsPerSymbol;
    if (bits.length % k) throw new Error(`bit count ${bits.length} is not a multiple of ${k}`);
    const n = bits.length / k, out = new ndarray(n, { dtype });
    for (let i = 0; i < n; i++) {
        let label = 0;
        for (let j = 0; j < k; j++) label = (label << 1) | (bits[i * k + j]! & 1);
        out.data[2 * i] = c.points[2 * label]!; out.data[2 * i + 1] = c.points[2 * label + 1]!;
    }
    return out;
}

/** Hard-decision demapping to the nearest constellation point. */
export function demap(symbols: ndarray, c: Constellation): Uint8Array {
    const k = c.bitsPerSymbol, M = 1 << k, out = new Uint8Array(symbols.size * k);
    for (let i = 0; i < symbols.size; i++) {
        const re = symbols.data[2 * i]!, im = symbols.data[2 * i + 1]!;
        let best = 0, bd = Infinity;
        for (let p = 0; p < M; p++) {
            const d = (re - c.points[2 * p]!) ** 2 + (im - c.points[2 * p + 1]!) ** 2;
            if (d < bd) { bd = d; best = p; }
        }
        for (let j = 0; j < k; j++) out[i * k + j] = (best >> (k - 1 - j)) & 1;
    }
    return out;
}

/** Zero-stuff upsampling by `sps` (symbols at multiples of sps) */
export function upsample(x: ndarray, sps: number): ndarray {
    const c = x.dtype.ncomp, out = new ndarray(x.size * sps, { dtype: x.dtype });
    for (let i = 0; i < x.size; i++) for (let j = 0; j < c; j++) out.data[i * sps * c + j] = x.data[i * c + j]!;
    return out;
}

/**
 * Max-log soft demapping: one log-likelihood ratio log P(0)/P(1) per bit, for symbols in complex Gaussian noise of
 * total variance `noiseVar` (both dimensions together).
 */
export function softDemap(symbols: ndarray, c: Constellation, noiseVar = 1): Float32Array {
    const k = c.bitsPerSymbol, M = 1 << k, out = new Float32Array(symbols.size * k);
    const d0 = new Float64Array(k), d1 = new Float64Array(k), scale = 1 / Math.max(noiseVar, 1e-12);
    for (let i = 0; i < symbols.size; i++) {
        const re = symbols.data[2 * i]!, im = symbols.data[2 * i + 1]!;
        d0.fill(Infinity); d1.fill(Infinity);
        for (let p = 0; p < M; p++) {
            const d = (re - c.points[2 * p]!) ** 2 + (im - c.points[2 * p + 1]!) ** 2;
            for (let j = 0; j < k; j++) {
                const a = (p >> (k - 1 - j)) & 1 ? d1 : d0;
                if (d < a[j]!) a[j] = d;
            }
        }
        for (let j = 0; j < k; j++) out[i * k + j] = (d1[j]! - d0[j]!) * scale;
    }
    return out;
}

/** order of the constellation's rotational symmetry (the phase ambiguity a carrier loop is left with) */
export function symmetry(c: Constellation): number {
    if (c.name === "bpsk") return 2;
    const m = /^(\d+)psk$/.exec(c.name);
    return m ? Number(m[1]) : 4;
}
