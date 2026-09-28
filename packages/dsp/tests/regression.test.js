// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Faults that were found and fixed. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as dsp from "../dist/rsl.dsp.esm.js";

describe("rsl.dsp regressions", () => {
    it("runs a Galois register with a primitive polynomial through all its states", () => {
        // x^4 + x^3 + 1: every one of the 15 non-zero states, so a period of 15 and eight ones in it
        for (const [Register, toggle] of [[dsp.scram.GaloisLeft, [0, 0, 1, 1]], [dsp.scram.GaloisRight, [1, 0, 0, 1]]]) {
            const r = new Register([1, 0, 0, 0], toggle), states = new Set();
            let ones = 0;
            for (let i = 0; i < 15; i++) { states.add(r.lfsr.join("")); ones += r.get_bit(); }
            assert.equal(states.size, 15, Register.name);
            assert.equal(r.lfsr.join(""), "1000", Register.name);
            assert.equal(ones, 8, Register.name);
        }
    });
    it("generates a cosine from the oscillator when asked for real samples", () => {
        const x = new dsp.NCO().generate(8, 1, 8, "f64");
        assert.equal(x.size, 8);
        x.data.forEach((v, i) => assert.ok(Math.abs(v - Math.cos(2 * Math.PI * i / 8)) < 1e-12, `${i}: ${v}`));
    });
    it("maps the array that get_bits returns, and refuses other constellations", () => {
        const x = dsp.map_bits(dsp.get_bits(16, 4), 4, 2);
        assert.equal(x.size, 32);
        assert.ok(x.data.every(Number.isFinite));
        assert.throws(() => dsp.map_bits([0, 1], 8, 1), /2 or 4 points/);
    });
    it("refuses a frequency grid too coarse for the filter", () => {
        assert.throws(() => dsp.firwin2(21, [0, 1], [1, 0], { nfreqs: 5 }), /nfreqs/);
    });
});

describe("additive scrambler alignment", () => {
    it("treats a negative offset as that many bits before the start", () => {
        const a = new dsp.AdditiveScrambler("dvb"), b = new dsp.AdditiveScrambler("dvb"), zeros = new Array(40).fill(0);
        a.reset(-1); b.reset(32766);
        assert.deepEqual(a.process(zeros), b.process(zeros));
    });
});
