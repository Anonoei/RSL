// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";

describe("rsl.ndarray base", () => {
    let arr, result, expect;
    it('should generate an array', () => {
        expect = [[0,1],[2,3],[4,5]];
        arr = new rsl.ndarray(expect);
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should match shape', () => {
        expect = [3,2];
        assert.deepEqual(arr.shape, expect);
    });
    it('should flatten', () => {
        expect = [0,1,2,3,4,5];
        assert.deepEqual(arr.flatten(), expect);
    });
    it('should set([0,1], 1)', () => {
        arr = new rsl.ndarray([[0,0],[0,0]]);
        arr.set([0,1], 1);
        expect = [[0,1],[0,0]];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should reshape(1, 4)', () => {
        arr = arr.reshape(1, 4);
        expect = [[0,1,0,0]];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should reshape(4)', () => {
        arr = arr.reshape(4);
        expect = [0,1,0,0];
        assert.deepEqual(arr.toArray(), expect);
    });
    let arr_copy;
    it('should copy', () => {
        arr_copy = arr.copy();
        expect = [0,1,0,0];
        assert.deepEqual(arr_copy.toArray(), expect);
        arr_copy.fill(2);
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should concat', () => {
        arr = arr.concat(arr_copy);
        expect = [0,1,0,0,2,2,2,2];
        assert.deepEqual(arr.toArray(), expect);
    });

    it('should make complex from array', () => {
        arr = new rsl.ndarray([1,1, 2,2, 3,3, 4,4], {dtype: "cf32"});
        expect = {real: 3, imag: 3};
        assert.deepEqual(arr.get([2]), expect);
        assert.equal(arr.length, 4, "length");
        assert.equal(arr.nbytes, 32, "bytes");
        assert.deepEqual(arr.shape, [4], "shape");
    });
    it('should make complex from number', () => {
        arr = new rsl.ndarray(4, {dtype: "cf32"});
        assert.equal(arr.length, 4, "length");
        assert.equal(arr.nbytes, 32, "bytes");
        assert.deepEqual(arr.shape, [4], "shape");
    });
    it('should make complex from buffer', () => {
        arr = new rsl.ndarray(4, {dtype: "cf32"});
        arr = new rsl.ndarray(arr.buffer, {dtype: "cf32"});
        assert.equal(arr.length, 4, "length");
        assert.equal(arr.nbytes, 32, "bytes");
        assert.deepEqual(arr.shape, [4], "shape");
    });

    it('should make complex from array (1)', () => {
        arr = new rsl.ndarray([0, 0], {dtype: "cf32"});
        assert.equal(arr.length, 1, "length");
        assert.equal(arr.nbytes, 8, "bytes");
        assert.deepEqual(arr.shape, [1], "shape");
    });
    it('should make complex from number (1)', () => {
        arr = new rsl.ndarray(1, {dtype: "cf32"});
        assert.equal(arr.length, 1, "length");
        assert.equal(arr.nbytes, 8, "bytes");
        assert.deepEqual(arr.shape, [1], "shape");
    });
    it('should make complex from buffer (1)', () => {
        arr = new rsl.ndarray(1, {dtype: "cf32"});
        arr = new rsl.ndarray(arr.buffer, {dtype: "cf32"});
        assert.equal(arr.length, 1, "length");
        assert.equal(arr.nbytes, 8, "bytes");
        assert.deepEqual(arr.shape, [1], "shape");
    });

    it('should make complex from array (2)', () => {
        arr = new rsl.ndarray([0,0,0,0], {dtype: "cf32"});
        assert.equal(arr.length, 2, "length");
        assert.equal(arr.nbytes, 16, "bytes");
        assert.deepEqual(arr.shape, [2], "shape");
    });
    it('should make complex from number (2)', () => {
        arr = new rsl.ndarray(2, {dtype: "cf32"});
        assert.equal(arr.length, 2, "length");
        assert.equal(arr.nbytes, 16, "bytes");
        assert.deepEqual(arr.shape, [2], "shape");
    });
    it('should make complex from buffer (2)', () => {
        arr = new rsl.ndarray(2, {dtype: "cf32"});
        arr = new rsl.ndarray(arr.buffer, {dtype: "cf32"});
        assert.equal(arr.length, 2, "length");
        assert.equal(arr.nbytes, 16, "bytes");
        assert.deepEqual(arr.shape, [2], "shape");
    });
    it('should make complex string', () => {
        arr = new rsl.ndarray([1,1, 2,2, 3,3, 4,4], {dtype: "cf32"});
        assert.equal(arr.toString(), `[1+1j 2+2j 3+3j 4+4j]`);
    });
    it('should set a real value into complex with zero imag', () => {
        arr = new rsl.ndarray(2, {dtype: "cf32"});
        arr.setFlat(0, 5);
        assert.deepEqual(arr.getFlat(0), {real: 5, imag: 0});
    });
    it('should slice ::2', () => {
        arr = new rsl.ndarray([0,1,2,3,4,5,6]).slice(0,undefined,2);
        assert.deepEqual(arr.toArray(), [0,2,4,6]);
    });
    it('should slice 1::2', () => {
        arr = new rsl.ndarray([0,1,2,3,4,5,6]).slice(1,undefined,2);
        assert.deepEqual(arr.toArray(), [1,3,5]);
    });
    it('should slice with negative indices and steps', () => {
        arr = new rsl.ndarray([0,1,2,3,4,5,6]);
        assert.deepEqual(arr.slice(-3).toArray(), [4,5,6]);
        assert.deepEqual(arr.slice(1,-1).toArray(), [1,2,3,4,5]);
        assert.deepEqual(arr.slice(null,null,-2).toArray(), [6,4,2,0]);
    });
    it('should slice complex ::2', () => {
        arr = new rsl.ndarray([0,0, 1,1, 2,2, 3,3, 4,4], {dtype: "cf32"}).slice(0,undefined,2);
        assert.deepEqual(arr.toArray(), [{real: 0, imag: 0}, {real: 2, imag: 2}, {real: 4, imag: 4}]);
    });
    it('should return full-length real/imag of a complex array', () => {
        arr = new rsl.ndarray([1,2, 3,4, 5,6], {dtype: "cf32"});
        assert.deepEqual(arr.real.toArray(), [1,3,5]);
        assert.deepEqual(arr.imag.toArray(), [2,4,6]);
    });
    it('should resolve all dtype names', () => {
        assert.equal(rsl.dt.from_str("uint32").name, "ui32");
        assert.equal(rsl.dt.from_str("uint16").name, "ui16");
        assert.equal(rsl.dt.from_str("complex64").name, "cf32");
    });
    it('should reshape with -1 and share memory', () => {
        arr = rsl.arange(6);
        const r = arr.reshape(2, -1);
        assert.deepEqual(r.shape, [2,3]);
        r.set([1,2], 9);
        assert.equal(arr.getFlat(5), 9);
    });
});
