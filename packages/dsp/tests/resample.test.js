// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ndarray } from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";

const values = (n) => Float64Array.from({ length: n }, (_, i) => Math.sin(1.7 * i) + 0.3 * Math.cos(0.31 * i * i));
function signal(n, dtype) {
    const x = new ndarray(n, { dtype });
    x.data.set(values(x.data.length));
    return x;
}
/** upsample (insert zeros), filter, downsample, written out in full */
function reference(h, x, up, down, m) {
    const c = x.dtype.ncomp, out = new Float64Array(c);
    for (let k = 0; k < h.length; k++) {
        const t = m * down - k;
        if (t >= 0 && t % up === 0 && t / up < x.size) for (let j = 0; j < c; j++) out[j] += h[k] * x.data[(t / up) * c + j];
    }
    return out;
}

describe("polyphase resampling", () => {
    const h = values(37);
    for (const [up, down] of [[1, 1], [4, 1], [1, 4], [3, 2], [5, 7], [48, 1]]) {
        for (const dtype of ["f64", "cf64"]) {
            it(`should equal filtering with zeros inserted (${up}/${down}, ${dtype})`, () => {
                const x = signal(200, dtype), c = x.dtype.ncomp;
                const whole = dsp.upfirdn(h, x, up, down);
                assert.equal(whole.size, Math.floor(((x.size - 1) * up + h.length - 1) / down) + 1);
                for (let m = 0; m < whole.size; m++) {
                    reference(h, x, up, down, m).forEach((v, j) => assert.ok(Math.abs(whole.data[m * c + j] - v) < 1e-12, `upfirdn ${m}`));
                }
                const r = new dsp.Resampler(up, down, h), out = [];
                for (let at = 0, k = 0; at < x.size; k++) {
                    const n = Math.min([1, 0, 2, 31, 77][k % 5], x.size - at), chunk = new ndarray(n, { dtype });
                    chunk.data.set(x.data.subarray(at * c, (at + n) * c));
                    out.push(...r.process(chunk).data);
                    at += n;
                }
                assert.equal(out.length / c, Math.floor((x.size - 1) * up / down) + 1);
                for (let i = 0; i < out.length; i++) assert.ok(Math.abs(out[i] - whole.data[i]) < 1e-12, `stream ${i}`);
            });
        }
    }
});
