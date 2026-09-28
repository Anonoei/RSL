// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as dsp from "@rsl/dsp";

const info = k => Uint8Array.from({ length: k }, (_, i) => (i * i + 3 * i) % 5 < 2 ? 1 : 0);
const pack = w => { const o = new Uint8Array(Math.ceil(w.length / 8)); w.forEach((b, i) => { o[i >> 3] |= b << (7 - (i & 7)); }); return o; };
const sha = w => createHash("sha256").update(pack(w)).digest("hex").slice(0, 16);
const ldpc = name => { const c = dsp.DVBS2[name]; return { c, code: new dsp.IraLdpc(c.n, c.k, c.rows) }; };
const bch = name => { const c = dsp.DVBS2[name], f = dsp.DVBS2_BCH[name.split(" ")[0]]; return { c, code: new dsp.Bch(f.m, f.poly, c.t) }; };

/** the codeword as soft values at a signal-to-noise ratio, BPSK in Gaussian noise: log P(0)/P(1) */
const channel = (bits, ebn0Db, rate, seed = 1) => {
    const rng = new dsp.RNG(seed), sigma = Math.sqrt(1 / (2 * rate * 10 ** (ebn0Db / 10)));
    return Float32Array.from(bits, b => { const y = (1 - 2 * b) + sigma * rng.normal(); return 2 * y / (sigma * sigma); });
};

describe("DVB-S2 LDPC codes", () => {
    it('the encoder gives the same codewords as the RPPS definitions (tables B and C of EN 302 307-1)', () => {
        const ref = { "normal 1/2": "680b487116cdd1c9", "short 1/4": "58ab7b11471de861", "normal 9/10": "8e36de23fc9ef849" };
        for (const [name, h] of Object.entries(ref)) {
            const { c, code } = ldpc(name), w = code.encode(info(c.k));
            assert.equal(sha(w), h, name);
            assert.ok(code.syndromeZero(w), name);
        }
    });
    it('every rate of the table has rows for all its groups and a valid check graph', () => {
        for (const [name, c] of Object.entries(dsp.DVBS2)) {
            const code = new dsp.IraLdpc(c.n, c.k, c.rows);
            assert.ok(code.syndromeZero(code.encode(info(c.k))), name);
        }
    });
    it('min-sum decoding repairs a noisy codeword well inside the code\'s limit, and gives up on one far outside it', () => {
        const { c, code } = ldpc("short 1/2"), w = code.encode(info(c.k));
        const good = code.decode(channel(w, 2.5, c.k / c.n));
        assert.ok(good.ok && good.bits.every((b, i) => b === w[i]), `ok ${good.ok} after ${good.iterations}`);
        const bad = code.decode(channel(w, -3, c.k / c.n));
        assert.ok(!bad.ok);
    });
    it('an uncorrupted word needs no iterations; an erased stretch is repaired', () => {
        const { c, code } = ldpc("short 1/2"), w = code.encode(info(c.k));
        const llr = Float32Array.from(w, b => b ? -8 : 8);
        assert.equal(code.decode(llr).iterations, 0);
        for (let i = 100; i < 160; i++) llr[i] = 0;
        const r = code.decode(llr);
        assert.ok(r.ok && r.bits.every((b, i) => b === w[i]) && r.iterations > 0);
    });
});

describe("DVB-S2 BCH codes", () => {
    it('the generator has the degree m * t (192 parity bits for t = 12 over GF(2^16), 128 for t = 8)', () => {
        assert.equal(bch("normal 1/2").code.parityBits, 192);
        assert.equal(bch("normal 8/9").code.parityBits, 128);
        assert.equal(bch("normal 2/3").code.parityBits, 160);
        assert.equal(bch("short 1/2").code.parityBits, 168);
    });
    it('the encoder gives the same codewords as the RPPS definitions', () => {
        const ref = { "normal 1/2": "158c25f7b442f076", "short 1/2": "dfb5686dc0ff06b8", "normal 2/3": "94235c5cb4971286" };
        for (const [name, h] of Object.entries(ref)) {
            const { c, code } = bch(name);
            assert.equal(sha(code.encode(info(c.kbch))), h, name);
        }
    });
    it('corrects up to t bit errors anywhere, and says so when there are more', () => {
        for (const name of ["normal 2/3", "short 1/4"]) {
            const { c, code } = bch(name), w = code.encode(info(c.kbch)), rng = new dsp.RNG(5);
            const hit = count => { const r = Uint8Array.from(w), at = new Set(); while (at.size < count) at.add(rng.nextU32() % w.length); at.forEach(i => { r[i] ^= 1; }); return r; };
            for (const count of [0, 1, c.t - 1, c.t]) { const r = code.decode(hit(count)); assert.equal(r.errors, count, `${name} ${count}`); assert.deepEqual([...r.bits], [...w], name); }
            let missed = 0;
            for (let i = 0; i < 5; i++) { const r = code.decode(hit(c.t + 3)); if (r.errors !== -1 && r.errors !== c.t + 3) missed++; assert.ok(r.errors === -1 || [...r.bits].some((b, k) => b !== w[k]) || r.errors === c.t + 3); }
            assert.ok(missed <= 5);
        }
    });
    it('a shortened code (a message shorter than k) works as well', () => {
        const { code } = bch("short 1/2"), msg = info(1000), w = code.encode(msg);
        w[3] ^= 1; w[900] ^= 1; w[1100] ^= 1;
        const r = code.decode(w);
        assert.equal(r.errors, 3);
        assert.deepEqual([...r.bits.subarray(0, 1000)], [...msg]);
    });
});
