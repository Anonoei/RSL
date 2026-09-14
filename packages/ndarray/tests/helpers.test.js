// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";

describe("rsl.ndarray helpers", () => {
    let arr, result, expect;
    it('should make zeros 1d', () => {
        arr = rsl.zeros([4]);
        expect = [0,0,0,0];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should make zeros 2d', () => {
        arr = rsl.zeros([2,2]);
        expect = [[0,0],[0,0]];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should make ones 2d', () => {
        arr = rsl.ones([2,2]);
        expect = [[1,1],[1,1]];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should repeat 2d', () => {
        arr = rsl.repeat(7, [2,2]);
        expect = [[7,7],[7,7]];
        assert.deepEqual(arr.toArray(), expect);
    });
    it('should make arange', () => {
        arr = rsl.arange(5);
        expect = [0,1,2,3,4];
        assert.deepEqual(arr.toArray(), expect);
    });
});
