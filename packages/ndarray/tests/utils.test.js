// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";

describe("rsl.ndarray utils", () => {
    let arr, result, expect;
    it('should find 3d shape', () => {
        arr = [[[0,0],[1,1],[2,2],[3,3]],[[4,4],[5,5],[6,6],[7,7]]];
        expect = [2,4,2];
        assert.deepEqual(rsl.utils.findShape(arr), expect);
    });
    it('should find 1d shape', () => {
        arr = rsl.ones([4]);
        expect = [4];
        assert.deepEqual(rsl.utils.findShape(arr.toArray()), expect);
    });
});
