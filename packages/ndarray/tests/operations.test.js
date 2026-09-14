// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";
import { op } from "@rsl/ndarray";

describe("rsl.ndarray operations", () => {
    let result, expect;
    it('should add (s+s)', () => {
        result = op.add(1,1);
        expect = 2;
        assert.equal(result, expect);
    });
    it('should add (c+c)', () => {
        result = op.add({real: 1, imag: 1}, {real: 2, imag: 2});
        expect = {real: 3, imag: 3};
        assert.deepEqual(result, expect);
    });
    it('should add (c+s)', () => {
        result = op.add({real: 1, imag: 1}, 2);
        expect = {real: 3, imag: 1};
        assert.deepEqual(result, expect);
    });
    it('should add (s+c)', () => {
        result = op.add(2, {real: 1, imag: 1});
        expect = {real: 3, imag: 1};
        assert.deepEqual(result, expect);
    });

    it('should sub (s-s)', () => {
        result = op.sub(1,1);
        expect = 0;
        assert.equal(result, expect);
    });
    it('should sub (c-c)', () => {
        result = op.sub({real: 1, imag: 1}, {real: 2, imag: 2});
        expect = {real: -1, imag: -1};
        assert.deepEqual(result, expect);
    });
    it('should sub (c-s)', () => {
        result = op.sub({real: 1, imag: 1}, 2);
        expect = {real: -1, imag: 1};
        assert.deepEqual(result, expect);
    });
    it('should sub (s-c)', () => {
        result = op.sub(2, {real: 1, imag: 1});
        expect = {real: 1, imag: -1};
        assert.deepEqual(result, expect);
    });

    it('should mul (s*s)', () => {
        result = op.mul(1,2);
        expect = 2;
        assert.equal(result, expect);
    });
    it('should mul (c*c)', () => {
        result = op.mul({real: 1, imag: 1}, {real: 3, imag: 2});
        expect = {real: 1, imag: 5};
        assert.deepEqual(result, expect);
    });
    it('should mul (c*s)', () => {
        result = op.mul({real: 3, imag: 2}, 2);
        expect = {real: 6, imag: 4};
        assert.deepEqual(result, expect);
    });
    it('should mul (s*c)', () => {
        result = op.mul(2, {real: 3, imag: 2});
        expect = {real: 6, imag: 4};
        assert.deepEqual(result, expect);
    });

    it('should div (s/s)', () => {
        result = op.div(2,2);
        expect = 1;
        assert.equal(result, expect);
    });
    it('should div (c/c)', () => {
        result = op.div({real: 2, imag: 2}, {real: 1, imag: 1});
        expect = {real: 2, imag: 0};
        assert.deepEqual(result, expect);
    });
    it('should div (c/s)', () => {
        result = op.div({real: 3, imag: 2}, 2);
        expect = {real: 1.5, imag: 1};
        assert.deepEqual(result, expect);
    });
    it('should div (s/c)', () => {
        result = op.div(2, {real: 2, imag: 2});
        expect = {real: 0.5, imag: -0.5};
        assert.deepEqual(result, expect);
    });
});

describe("rsl.ndarray array operations", () => {
    let arr, result, expect;
    it('should add 1', () => {
        arr = rsl.array([1,0,3,0]);
        arr = arr.add(1);
        expect = [2,1,4,1];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should multiply', () => {
        arr = arr.mul(4);
        expect = [8,4,16,4];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should divide', () => {
        arr = arr.div(2);
        expect = [4,2,8,2];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should subtract', () => {
        arr = arr.sub(1);
        expect = [3,1,7,1];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should calculate sum', () => {
        result = arr.sum();
        expect = 12;
        assert.equal(result, expect);
    });
    it('should find min', () => {
        result = arr.min();
        expect = 1;
        assert.equal(result, expect);
    });
    it('should find max', () => {
        result = arr.max();
        expect = 7;
        assert.equal(result, expect);
    });
    it('should calculate mean', () => {
        result = arr.mean();
        expect = 3;
        assert.equal(result, expect);
    });
    it('should convolve (full)', () => {
        let a = rsl.array([0,1,0,1,0,1,0,1,0,1]);
        let v = rsl.array([1,1,1])
        result = rsl.convolve(a, v, "full");
        expect = [0,1,1,2,1,2,1,2,1,2,1,1];
        assert.deepEqual(result.toArray(), expect);
    });
    it('should convolve (same)', () => {
        let a = rsl.array([0,1,0,1,0,1,0,1,0,1]);
        let v = rsl.array([1,1,1])
        result = rsl.convolve(a, v, "same");
        expect = [1,1,2,1,2,1,2,1,2,1];
        assert.deepEqual(result.toArray(), expect);
    });
    it('should convolve (valid)', () => {
        let a = rsl.array([0,1,0,1,0,1,0,1,0,1]);
        let v = rsl.array([1,1,1])
        result = rsl.convolve(a, v, "valid");
        expect = [1,2,1,2,1,2,1,2];
        assert.deepEqual(result.toArray(), expect);
    });
});
