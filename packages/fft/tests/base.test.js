// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";
import * as fft from "@rsl/fft";
import { loadGolden, assertClose } from "../../../tests/helpers.js";

const g = loadGolden("fft");
const peak = (v) => Math.max(...v.map(Math.abs));
const data = (a) => Array.from(a.data);

describe("rsl.fft vs numpy", () => {
    for (const n of g.sizes) {
        const c = g.cases[n];
        it(`should match numpy fft/ifft/rfft (N=${n}, cf64)`, () => {
            const x = new rsl.ndarray(c.x, { dtype: "cf64" });
            const tol = { rtol: 0, atol: 1e-11 * Math.max(1, peak(c.fft)) };
            assertClose(data(fft.fft(x)), c.fft, tol, "fft");
            assertClose(data(fft.ifft(x)), c.ifft, tol, "ifft");
            const r = new rsl.ndarray(c.r, { dtype: "f64" });
            assertClose(data(fft.fft(r)), c.fft_r, tol, "fft(real)");
            assertClose(data(fft.rfft(r)), c.rfft, tol, "rfft");
        });
        it(`should match numpy within f32 precision (N=${n}, cf32)`, () => {
            const x = new rsl.ndarray(c.x, { dtype: "cf32" });
            const y = fft.fft(x);
            assert.equal(y.dtype.name, "cf32");
            assertClose(data(y), c.fft, { rtol: 0, atol: 1e-5 * Math.max(1, peak(c.fft)) }, "fft32");
        });
    }
    it('should round-trip', () => {
        const x = rsl.random([300], "cf64").add(new rsl.ndarray(Array(600).fill(0.5), { dtype: "cf64" }));
        assertClose(data(fft.ifft(fft.fft(x))), data(x), { rtol: 0, atol: 1e-12 });
    });
    it('should transform along the last axis of 2-D input', () => {
        const x = rsl.array([[1,0,0,0],[1,1,1,1]]);
        const y = fft.fft(x);
        assert.deepEqual(y.shape, [2,4]);
        assert.deepEqual(y.slice(1).real.toArray(), [[4,0,0,0]]);
    });
    it('should compute frequency helpers', () => {
        const f = g.freq;
        assertClose(fft.fftfreq(8, 0.5).toArray(), f["fftfreq_8_0.5"], { rtol: 1e-12 });
        assertClose(fft.fftfreq(7).toArray(), f.fftfreq_7, { rtol: 1e-12 });
        assertClose(fft.rfftfreq(8).toArray(), f.rfftfreq_8, { rtol: 1e-12 });
        assertClose(fft.rfftfreq(7).toArray(), f.rfftfreq_7, { rtol: 1e-12 });
        for (const n of [7, 8]) {
            assert.deepEqual(fft.fftshift(rsl.arange(n)).toArray(), f[`fftshift_${n}`]);
            assert.deepEqual(fft.ifftshift(rsl.arange(n)).toArray(), f[`ifftshift_${n}`]);
        }
    });
    it('should be fast (N=2^16 complex)', () => {
        const x = rsl.ones([1 << 16], "cf32");
        fft.fft(x);
        let best = Infinity;
        for (let r = 0; r < 5; r++) { const t = performance.now(); fft.fft(x); best = Math.min(best, performance.now() - t); }
        console.log(`  fft 2^16: ${best.toFixed(1)} ms`);
        assert.ok(best < 25, `too slow: ${best}`);
    });
});
