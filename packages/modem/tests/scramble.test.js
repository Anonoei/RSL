// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as dsp from "@rsl/dsp";

const bits = (n, seed = 1) => new dsp.RNG(seed).bits(n);
const diff = (a, b) => a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0);

describe("scramblers", () => {
    it('should invert additive scrambling, with and without restarts, in any chunking', () => {
        for (const restart of [0, 1000]) {
            const d = bits(5000), tx = new dsp.AdditiveScrambler("dvb", restart), rx = new dsp.AdditiveScrambler("dvb", restart);
            const y = [...tx.process(d.subarray(0, 7)), ...tx.process(d.subarray(7))];
            assert.equal(diff(rx.process(y), d), 0);
            assert.ok(diff(y, d) > 2000);
        }
    });
    it('should produce garbage when the additive sequences are one bit apart', () => {
        const d = bits(5000), rx = new dsp.AdditiveScrambler("dvb");
        rx.reset(1);
        const e = diff(rx.process(new dsp.AdditiveScrambler("dvb").process(d)), d) / 5000;
        assert.ok(e > 0.45 && e < 0.55, `${e}`);
    });
    for (const [name, taps] of Object.entries(dsp.SELF_SYNC_TAPS)) {
        it(`should self-synchronize and triple single errors (${name})`, () => {
            const d = bits(2000), y = new dsp.SelfSyncScrambler(taps).scramble(d);
            // a receiver starting with the wrong register is right after one register length
            const x = new dsp.SelfSyncScrambler(taps, 0).descramble(y);
            assert.equal(diff(x.subarray(taps[1]), d.subarray(taps[1])), 0);
            y[1000] ^= 1;
            const z = new dsp.SelfSyncScrambler(taps).descramble(y);
            assert.deepEqual([...z.keys()].filter(i => z[i] !== d[i]), [1000, 1000 + taps[0], 1000 + taps[1]]);
        });
    }
    it('should lock up on data that matches its register (all ones in, constant out)', () => {
        const y = new dsp.SelfSyncScrambler([3, 20], 1).scramble(new Uint8Array(200).fill(0));
        assert.ok(y.subarray(40).some(v => v) && y.subarray(40).some(v => !v), "idle data is randomized");
        const killed = new dsp.SelfSyncScrambler([3, 20], 0).scramble(new Uint8Array(200).fill(0));
        assert.ok(!killed.some(v => v), "an empty register stays empty on zeros");
    });
    describe("the adverse state", () => {
        const taps = [3, 20], line = Uint8Array.from({ length: 600 }, (_, i) => [0, 1, 1][i % 3]);
        /** data that a scrambler starting from ones turns into a line of period three: all it can send, with no transitions to speak of */
        const data = () => new dsp.SelfSyncScrambler(taps, 1).descramble(line);
        it('should lock into a short cycle on some data, and count it', () => {
            const s = new dsp.SelfSyncScrambler(taps, 1), y = s.scramble(data());
            assert.deepEqual([...y], [...line]);
            assert.ok(s.adverseEvents >= 1);
        });
        it('should not count random data, or idle data', () => {
            const s = new dsp.SelfSyncScrambler(taps, 1);
            s.scramble(bits(5000)); s.scramble(new Uint8Array(5000));
            assert.equal(s.adverseEvents, 0);
        });
        it('should leave the line alone unless the guard is on, and break out at the price of one data bit if it is', () => {
            const s = new dsp.SelfSyncScrambler(taps, 1);
            s.guard = true;
            const d = data(), y = s.scramble(d);
            assert.equal(s.adverseEvents, 1);
            const wrong = [...y.keys()].filter(i => y[i] !== line[i]);
            assert.ok(wrong.length > 0 && wrong[0] > 90, `the first line bit changed is ${wrong[0]}`);
            const z = new dsp.SelfSyncScrambler(taps, 1).descramble(y);
            const bad = [...z.keys()].filter(i => z[i] !== d[i]);
            assert.deepEqual(bad, [wrong[0]]);       // the inverted bit is on the line, so the far end undoes it the same way: one data bit is wrong
        });
    });
});
