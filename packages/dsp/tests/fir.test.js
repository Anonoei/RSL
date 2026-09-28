// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ndarray } from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";

/** a repeatable pseudo-random array */
function noise(n, dtype, seed = 1) {
    const x = new ndarray(n, { dtype });
    let s = seed;
    for (let i = 0; i < x.data.length; i++) { s = (s * 48271) % 2147483647; x.data[i] = s / 2147483647 - 0.5; }
    return x;
}

/** straightforward complex convolution of the whole signal: [re, im] interleaved */
function convolve(taps, x) {
    const c = x.dtype.ncomp, out = new Float64Array(2 * x.size);
    for (let i = 0; i < x.size; i++) {
        for (let k = 0; k < taps.size && k <= i; k++) {
            const br = taps.data[2 * k], bi = taps.data[2 * k + 1], xr = x.data[(i - k) * c], xi = c === 2 ? x.data[(i - k) * c + 1] : 0;
            out[2 * i] += br * xr - bi * xi;
            out[2 * i + 1] += br * xi + bi * xr;
        }
    }
    return out;
}

describe("FIR with complex taps", () => {
    // both sides of the FFT threshold, with chunks shorter and longer than the filter
    for (const L of [1, 7, 47, 48, 63, 255]) {
        for (const dtype of ["cf64", "f64", "cf32"]) {
            it(`should match direct convolution for any chunking (${L} taps, ${dtype})`, () => {
                const taps = noise(L, "cf64", 7), x = noise(2000, dtype, 11), want = convolve(taps, x);
                const fir = new dsp.FIR(taps), c = x.dtype.ncomp, sizes = [1, 3, L, 500, 2, 777, 0, 64];
                let at = 0, worst = 0;
                for (let k = 0; at < x.size; k++) {
                    const n = Math.min(sizes[k % sizes.length], x.size - at);
                    const chunk = new ndarray(n, { dtype });
                    chunk.data.set(x.data.subarray(at * c, (at + n) * c));
                    const y = fir.process(chunk);
                    assert.equal(y.size, n);
                    for (let i = 0; i < 2 * n; i++) worst = Math.max(worst, Math.abs(y.data[i] - want[2 * at + i]));
                    at += n;
                }
                assert.ok(worst < (dtype === "cf32" ? 1e-5 : 1e-11), `error ${worst}`);
            });
        }
    }
});
