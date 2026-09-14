// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Faults that were found and fixed. Expected values are NumPy's, except where noted. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ndarray, convolve, concat, where, op } from "../dist/rsl.ndarray.esm.js";

const a = (data, opts) => new ndarray(data, opts);

describe("ndarray regressions", () => {
    it("does not wrap a number that an integer array cannot hold", () => {
        assert.deepEqual(a([10], { dtype: "ui8" }).div(-1).toArray(), [-10]);
        assert.deepEqual(a([100], { dtype: "i8" }).div(1000).toArray(), [0.1]);
        assert.deepEqual(a([10], { dtype: "ui8" }).neg().toArray(), [-10]);       // NumPy wraps here
        assert.equal(a([10], { dtype: "ui8" }).add(5).dtype.name, "ui8");
    });
    it("convolves in the same and valid modes when the second input is the longer", () => {
        const short = a([1, 1]), long = a([1, 2, 3, 0]);
        assert.deepEqual(convolve(short, long, "same").toArray(), [1, 3, 5, 3]);
        assert.deepEqual(convolve(short, long, "valid").toArray(), [3, 5, 3]);
        assert.deepEqual(convolve(long, short, "valid").toArray(), [3, 5, 3]);
        assert.deepEqual(convolve(short, long).toArray(), [1, 3, 5, 3, 0]);
    });
    it("refuses to concatenate or select between shapes that do not match", () => {
        assert.throws(() => concat(a([[1, 2, 3], [4, 5, 6]]), a([[7, 8]])), /cannot concatenate/);
        assert.throws(() => concat(a([[1, 2], [3, 4]]), a([[5, 6, 7]])), /cannot concatenate/);
        assert.throws(() => concat(a([1, 2]), a([[3, 4]])), /cannot concatenate/);
        assert.throws(() => where(a([1, 0, 1]), a([1, 2, 3]), a([9])), /differ/);
    });
    it("refuses an index outside the array", () => {
        const x = a([[1, 2], [3, 4]]);
        for (const index of [[2, 0], [0, 2], [-3, 0], [0], [0, 0, 0], [0.5, 0]]) {
            assert.throws(() => x.get(index), RangeError, `${index}`);
            assert.throws(() => x.set(index, 0), RangeError, `${index}`);
        }
        assert.equal(x.get([-1, -1]), 4);
    });
    it("lets a NaN through min and max, and refuses an empty array", () => {
        assert.ok(Number.isNaN(a([1, NaN, 0]).min()));
        assert.ok(Number.isNaN(a([1, NaN, 0]).max()));
        assert.equal(a([1, NaN, 0]).argmax(), 1);
        assert.throws(() => a([]).max(), /empty/);
    });
    it("treats NaN as a real number in the scalar operations", () => {
        assert.ok(Number.isNaN(op.add(NaN, 1)));
        assert.deepEqual(op.mul({ real: 1, imag: 2 }, 2), { real: 2, imag: 4 });
    });
});
