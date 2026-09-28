// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as dsp from "@rsl/dsp";

function ftrunc(num, decimals) {
    const factor = Math.pow(10, decimals);
    return Math.round((num + Number.EPSILON) * factor) / factor;
}

describe("rsl.dsp", () => {
    let arr, result, expect;
    let N = 10;
    let points = 4;
    let sps = 4;

    let bits = [0,1,2,3,0,2];
    let iq;

    it('should generate bits (BPSK)', () => {
        arr = dsp.get_bits(100, 2);
        assert(arr.min() == 0);
        assert(arr.max() < 2);
    });
    it('should modulate (QPSK)', () => {
        iq = dsp.map_bits(bits, points, sps);
        assert.deepEqual(iq.get([0]), {real: -1, imag: 1})
        assert.deepEqual(iq.get([4]), {real: 1, imag: 1})
        assert.deepEqual(iq.get([20]), {real: -1, imag: -1})
    });

    it('should generate rc filter', () => {
        let h = dsp.filter.rc(21, {sps: 8, beta: 0.35});
        result = h.toArray().map(n => ftrunc(n, 5));
        expect = [
            -0.14988, -0.09339,        0,
             0.12739,  0.28122,  0.44982,
             0.61858,  0.77166,  0.89389,
             0.97275,        1,  0.97275,
             0.89389,  0.77166,  0.61858,
             0.44982,  0.28122,  0.12739,
                   0, -0.09339, -0.14988
        ];
        assert.deepEqual(result, expect);
    });
    // it('should generate rrc filter', () => {
    //     let h = dsp.filter.rrc(21, {sps: 8, beta: 0.35});
    //     result = h.toArray().map(n => ftrunc(n, 5));
    //     console.log(result);
    //     // assert.deepEqual(result, expect);
    // });
});
