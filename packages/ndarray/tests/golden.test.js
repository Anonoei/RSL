// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";
import { loadGolden, assertClose } from "../../../tests/helpers.js";

const g = loadGolden("ndarray");
const cx = (name, dtype = "cf64") => new rsl.ndarray(g[name], { dtype });
const flat = (a) => Array.from(a.data);

describe("rsl.ndarray vs numpy", () => {
    const a = cx("a"), b = cx("b"), r = new rsl.ndarray(g.r, { dtype: "f64" });
    const tol = { rtol: 1e-12, atol: 1e-12 };

    it('should add/sub/mul/div complex', () => {
        assertClose(flat(a.add(b)), g.add, tol, "add");
        assertClose(flat(a.sub(b)), g.sub, tol, "sub");
        assertClose(flat(a.mul(b)), g.mul, tol, "mul");
        assertClose(flat(a.div(b)), g.div, tol, "div");
    });
    it('should handle mixed real/complex', () => {
        assertClose(flat(a.mul(r)), g.mul_real, tol, "c*r");
        assertClose(flat(a.div(r)), g.div_real, tol, "c/r");
        assertClose(flat(b.rdiv(r)), g.real_div_c, tol, "r/c");
        assert.equal(r.mul(a).dtype.name, "cf64");
    });
    it('should compute conj/abs/angle/exp/sqrt', () => {
        assertClose(flat(a.conj()), g.conj, tol, "conj");
        assertClose(flat(a.abs()), g.abs, tol, "abs");
        assertClose(flat(a.angle()), g.angle, tol, "angle");
        assertClose(flat(a.exp()), g.exp, tol, "exp");
        assertClose(flat(a.sqrt()), g.sqrt_c, tol, "sqrt");
    });
    it('should reduce', () => {
        const s = a.sum(), m = a.mean();
        assertClose([s.real, s.imag], g.sum, tol, "sum");
        assertClose([m.real, m.imag], g.mean, tol, "mean");
        assertClose(flat(a.cumsum()), g.cumsum, tol, "cumsum");
    });
    it('should slice like numpy', () => {
        assertClose(flat(a.slice(-5, -1, 2)), g.slice_neg, tol, "neg");
        assertClose(flat(a.slice(1, undefined, 3)), g.slice_step, tol, "step");
    });
    it('should divide arrays (regression: div used add)', () => {
        const x = rsl.array([8, 9]), y = rsl.array([2, 3]);
        assert.deepEqual(x.div(y).toArray(), [4, 3]);
    });
    it('should not clobber operands when adding real to complex (regression)', () => {
        const c = new rsl.ndarray([1,2, 3,4], {dtype: "cf32"});
        assert.deepEqual(rsl.array([10, 20]).add(c).toArray(), [{real: 11, imag: 2}, {real: 23, imag: 4}]);
    });
    it('should broadcast', () => {
        const m = rsl.array([[1,2,3],[4,5,6]]), v = rsl.array([10,20,30]);
        assert.deepEqual(m.add(v).toArray(), [[11,22,33],[14,25,36]]);
        const col = rsl.array([[1],[2]]);
        assert.deepEqual(col.mul(v).toArray(), [[10,20,30],[20,40,60]]);
    });
    it('should dot', () => {
        assert.equal(rsl.array([1,2,3]).dot(rsl.array([4,5,6])), 32);
        const m = rsl.array([[1,2],[3,4]]);
        assert.deepEqual(m.dot(m).toArray(), [[7,10],[15,22]]);
    });
    it('should be fast on 1M complex samples', () => {
        const n = 1 << 20;
        const x = rsl.ones([n], "cf32"), y = rsl.ones([n], "cf32");
        let best = Infinity;
        for (let r = 0; r < 8; r++) {
            const t = performance.now();
            x.mul(y); x.add(y);
            best = Math.min(best, (performance.now() - t) / 2);
        }
        console.log(`  1M cf32 mul/add (best of 8): ${best.toFixed(1)} ms`);
        assert.ok(best < 30, `too slow: ${best} (target 10 ms on an idle machine)`);
    });
});
