// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import * as dt from "./dtype";
import type { scalar } from "./scalar";
import type { shape } from "./obj";
import { ndarray, ndarrayOpts } from "./ndarray";

const shp = (s: shape | number): shape => typeof s === "number" ? [s] : s;

/** an array from nested numbers or {real, imag} objects (NumPy `array`) */
export function array(data: Array<any> | ndarray | ArrayBuffer | number, opts: Partial<ndarrayOpts> = {}) {
    return new ndarray(data, opts);
}
/** a new array of the shape; its contents are zero */
export function empty(shape: shape | number, dtype: dt.Udtype = "f32") {
    return new ndarray(utils.calculateSize(shp(shape)), { dtype, shape: shp(shape) });
}
/** a new array with every element `value` */
export function full(shape: shape | number, value: scalar, dtype: dt.Udtype = "f32") {
    return empty(shape, dtype).fill(value);
}
/** the same as `full`, with the value first */
export function repeat(value: number, shape: shape, dtype: dt.Udtype = "f32") { return full(shape, value, dtype); }
/** a new array of zeros */
export function zeros(shape: shape | number, dtype: dt.Udtype = "f32") { return empty(shape, dtype); }
/** a new array of ones */
export function ones(shape: shape | number, dtype: dt.Udtype = "f32") { return full(shape, 1, dtype); }

/** uniform values in [0, 1) from Math.random; for reproducible noise use `RNG` of @rsl/dsp */
export function random(shape: shape | number, dtype: dt.Udtype = "f32") {
    const a = empty(shape, dtype);
    for (let i = 0; i < a.data.length; i++) a.data[i] = Math.random();
    return a;
}
/** whole numbers in [low, high) from Math.random */
export function randint(low: number, high: number, size: number, dtype: dt.Udtype = "i32") {
    const a = empty([size], dtype);
    for (let i = 0; i < size; i++) a.data[i] = Math.floor(Math.random() * (high - low)) + low;
    return a;
}
/** values from start up to, not including, stop, `step` apart; arange(n) is 0 to n - 1 */
export function arange(start: number, stop?: number, step: number = 1, dtype: dt.Udtype = "f32") {
    if (stop === undefined) { stop = start; start = 0; }
    const count = Math.max(0, Math.ceil((stop - start) / step));
    const a = empty([count], dtype);
    for (let i = 0; i < count; i++) a.data[i] = start + i * step;
    return a;
}
/** `size` values spaced evenly from start to stop, both included */
export function linspace(start: number, stop: number, size: number, dtype: dt.Udtype = "f32") {
    const a = empty([Math.max(0, size)], dtype);
    const step = size > 1 ? (stop - start) / (size - 1) : 0;
    for (let i = 0; i < size; i++) a.data[i] = start + i * step;
    return a;
}

/** Concatenate along the first axis. The optional third argument is kept for backwards compatibility. */
export function concat(a: ndarray, b: ndarray, dtype?: dt.Udtype) { return a.concat(b, dtype); }
/** joins arrays along the first axis; the other dimensions must match */
export function concatenate(arrs: ndarray[], dtype?: dt.Udtype) {
    if (arrs.length === 0) throw new Error("need at least one array to concatenate");
    return arrs.slice(1).reduce((acc, x) => acc.concat(x, dtype), dtype === undefined ? arrs[0]! : arrs[0]!.astype(dtype));
}
/** elementwise select: cond ? a : b (same shapes) */
export function where(cond: ndarray, a: ndarray, b: ndarray) {
    if (cond.size !== a.size || cond.size !== b.size) throw new Error(`where: shapes (${cond.shape}), (${a.shape}) and (${b.shape}) differ`);
    const d = dt.promote(a.dtype, b.dtype);
    const out = empty([...a.shape], d), A = a.astype(d), B = b.astype(d), k = d.ncomp;
    for (let i = 0; i < out.size; i++) {
        const src = (cond.dtype.complex ? cond.data[2 * i] || cond.data[2 * i + 1] : cond.data[i]) ? A : B;
        for (let c = 0; c < k; c++) out.data[i * k + c] = src.data[i * k + c]!;
    }
    return out;
}

export type ConvMode = "full" | "valid" | "same";

/** numpy.convolve semantics (direct form), real or complex */
export function convolve(a: ndarray, v: ndarray, mode: ConvMode = "full") {
    if (a.size === 0 || v.size === 0) return undefined;
    // "same" and "valid" are defined by the longer input, and convolution commutes
    if (mode !== "full" && v.size > a.size) [a, v] = [v, a];
    const d = dt.promote(a.dtype, v.dtype);
    const A = a.astype(d).data, V = v.astype(d).data, na = a.size, nv = v.size;
    const nfull = na + nv - 1, k = d.ncomp;
    const full = new Float64Array(nfull * k);
    for (let i = 0; i < na; i++) {
        if (k === 1) {
            const x = A[i]!;
            for (let j = 0; j < nv; j++) full[i + j] = full[i + j]! + x * V[j]!;
        } else {
            const xr = A[2 * i]!, xi = A[2 * i + 1]!;
            for (let j = 0; j < nv; j++) {
                const yr = V[2 * j]!, yi = V[2 * j + 1]!, o = 2 * (i + j);
                full[o] = full[o]! + xr * yr - xi * yi;
                full[o + 1] = full[o + 1]! + xr * yi + xi * yr;
            }
        }
    }
    let start = 0, len = nfull;
    if (mode === "same") { start = Math.floor((nv - 1) / 2); len = na; }
    else if (mode === "valid") { start = nv - 1; len = na - nv + 1; }
    const out = empty([len], d);
    for (let i = 0; i < len * k; i++) out.data[i] = full[start * k + i]!;
    return out;
}
