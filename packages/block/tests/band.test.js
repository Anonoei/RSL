// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "../dist/rsl.block.esm.js";

const Fs = 1e6;
const power = (x) => { let p = 0; for (const v of x) p += v * v; return 2 * p / x.length; };
const dbm = (w) => 10 * Math.log10(w) + 30;
const samples = (b, n) => b.process([], n)[0].data.data;
const one = (s) => new block.Band({ Fs, count: 0 }, [s]);

describe("Band", () => {
    for (const kind of ["modulated", "am", "fm", "tone"]) {
        it(`should put out a ${kind} signal at its power, in samples and in the spectrum`, () => {
            const s = { kind, offsetHz: 100e3, widthHz: 50e3, powerDbm: -20 };
            assert.ok(Math.abs(dbm(power(samples(one(s), 1 << 16))) + 20) < 0.7);
            assert.ok(Math.abs(dbm(block.psdPower(one(s).psd([], 1024)[0])) + 20) < 0.1);
        });
    }
    it('should not depend on how the stream is cut', () => {
        const params = { Fs, count: 5, seed: 3 };
        const whole = samples(new block.Band(params), 3000);
        const cut = new block.Band(params);
        assert.deepEqual([...samples(cut, 1100), ...samples(cut, 1900)], [...whole]);
    });
    it('should draw the same random signals from the same seed, clear of each other, and add the listed ones', () => {
        const a = new block.Band({ Fs, count: 8, seed: 2 }).signals(), b = new block.Band({ Fs, count: 8, seed: 2 }).signals();
        assert.deepEqual(a, b);
        assert.ok(a.length > 4);
        for (const x of a) for (const y of a) if (x !== y) assert.ok(Math.abs(x.offsetHz - y.offsetHz) >= (x.widthHz + y.widthHz) / 2);
        assert.equal(new block.Band({ Fs, count: 8, seed: 2 }, [{ offsetHz: 1e3 }]).signals().length, a.length + 1);
    });
    it('should refuse a signal it cannot make', () => {
        assert.throws(() => one({ kind: "morse" }));
        assert.throws(() => one({ widthHz: -1 }));
        assert.throws(() => one({ colour: "red" }), /unknown field/);
    });
});
