// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as dsp from "@rsl/dsp";
import { ndarray } from "@rsl/ndarray";
import { loadGolden, assertClose } from "../../../tests/helpers.js";

const g = loadGolden("modem"), C = dsp.coding;

describe("scrambler and coding reference vectors (RPPS, numpy)", () => {
    it('should generate the DVB and CCSDS sequences', () => {
        const zeros = new Uint8Array(600);
        assert.deepEqual([...new dsp.AdditiveScrambler("dvb").process(zeros)], g.dvb);
        assert.deepEqual([...new dsp.AdditiveScrambler("ccsds").process(zeros)], g.ccsds);
    });
    for (const name of ["v35", "g3ruh"]) {
        it(`should descramble ${name} data scrambled by RPPS`, () => {
            const taps = dsp.SELF_SYNC_TAPS[name], y = new dsp.SelfSyncScrambler(taps).descramble(g[name]);
            assert.deepEqual([...y.subarray(taps[1])], g.bits.slice(taps[1]));
        });
    }
    for (const rate of ["1/2", "2/3", "3/4", "5/6", "7/8"]) {
        it(`should encode and decode the rate ${rate} convolutional code`, () => {
            const want = g[`conv_${rate.replace("/", "_")}`], msg = g.bits.slice(0, 414), coded = C.convEncode(msg, rate);
            assert.equal(coded.length, C.convLength(414, rate));
            assert.deepEqual([...coded], want);
            assert.deepEqual([...C.viterbiDecode(C.toSoft(coded), 414, rate)], msg);
        });
    }
    it('should correct isolated errors in the convolutional code', () => {
        const msg = g.bits.slice(0, 400), coded = C.convEncode(msg);
        for (let i = 3; i < coded.length; i += 37) coded[i] ^= 1;
        assert.deepEqual([...C.viterbiDecode(C.toSoft(coded), 400)], msg);
    });
    it('should produce the DVB Reed-Solomon parity', () => {
        assert.deepEqual([...new C.ReedSolomon(204, 188).encode(g.rs_204_188_msg)], g.rs_204_188);
    });
    for (const [n, k] of [[204, 188], [255, 223]]) {
        it(`should correct up to t byte errors with RS(${n},${k}) and report more`, () => {
            const rs = new C.ReedSolomon(n, k), msg = g[`rs_${n}_${k}_msg`], word = rs.encode(msg), rng = new dsp.RNG(5);
            for (const count of [0, 1, rs.t, rs.t + 1, rs.t + 4]) {
                for (let trial = 0; trial < 20; trial++) {
                    const bad = word.slice(), at = new Set();
                    while (at.size < count) at.add(rng.int(0, n));
                    for (const i of at) bad[i] ^= rng.int(1, 256);
                    const r = rs.decode(bad);
                    if (count <= rs.t) { assert.equal(r.errors, count); assert.deepEqual([...r.data], msg); }
                    else assert.equal(r.errors, -1, `${count} errors`);
                }
            }
            // shortened
            const short = rs.encode(msg.slice(0, 20));
            short[3] ^= 0x55; short[25] ^= 1;
            assert.deepEqual([...rs.decode(short).data], msg.slice(0, 20));
        });
    }
    it('should encode Hamming(7,4) and correct one error per word', () => {
        const msg = g.bits.slice(0, 400), coded = C.hammingEncode(msg);
        assert.deepEqual([...coded], g.hamming);
        for (let i = 0; i < coded.length; i += 7) coded[i + (i / 7) % 7] ^= 1;
        assert.deepEqual([...C.hammingDecode(C.toSoft(coded))], msg);
    });
    it('should interleave as a permutation that spreads bursts', () => {
        for (const [n, depth] of [[100, 10], [97, 8], [5, 16], [64, 1]]) {
            const p = C.interleaverPermutation(n, depth);
            assert.equal(new Set(p).size, n);
            const x = Float32Array.from({ length: n }, (_, i) => i);
            assert.deepEqual([...C.deinterleave(C.interleave(x, p), p)], [...x]);
        }
        const p = C.interleaverPermutation(1000, 20);
        const hit = [...p.subarray(200, 220)].sort((a, b) => a - b);
        for (let i = 1; i < hit.length; i++) assert.ok(hit[i] - hit[i - 1] >= 40, `${hit}`);
    });
    it('should compute CRC-16/CCITT-FALSE', () => {
        assert.equal(C.crc16(C.unpackBytes(new TextEncoder().encode("123456789"))), 0x29b1);
    });
    it('should invert differential coding even when the stream is inverted', () => {
        const d = g.bits, y = new C.Differential().encode(d), z = new C.Differential().decode(y.map(v => v ^ 1));
        assert.deepEqual([...z.subarray(1)], d.slice(1));
    });
    it('should compute max-log LLRs', () => {
        const x = new ndarray(g.soft_llr.length / 4, { dtype: "cf64" });
        x.data.set(g.soft_symbols);
        assertClose(dsp.softDemap(x, dsp.constellation("16qam"), 0.2), g.soft_llr, { rtol: 1e-5, atol: 1e-5 });
    });
});
