// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as modem from "@rsl/modem";
import * as dsp from "@rsl/dsp";

const llrs = (bits, sigma, rng) => Float32Array.from(bits, b => 2 * ((1 - 2 * b) + sigma * rng.normal()) / (sigma * sigma));

describe("DVB-S2 codes in the link format", () => {
    it('the frame is the code\'s: the BBFRAME size of data, the code length in channel bits', () => {
        const L = new modem.LinkFormat({ modulation: "qpsk", code: "dvbs2 short 1/2", infoBits: 500, crc: true });
        assert.equal(L.infoBits, 7032);
        assert.equal(L.messageBits, 7032);
        assert.equal(L.channelBits, 16200);
        assert.ok(Math.abs(L.efficiency - 7032 / (16200 + 64)) < 1e-3);
        const N = new modem.LinkFormat({ modulation: "8psk", code: "dvbs2 normal 2/3" });
        assert.equal(N.infoBits, 43040);
        assert.equal(N.channelBits, 64800);
    });
    it('a frame goes through noise and comes out right; a frame in too much noise is flagged', () => {
        const L = new modem.LinkFormat({ modulation: "qpsk", code: "dvbs2 short 1/2" }), rng = new dsp.RNG(3);
        const info = Uint8Array.from({ length: L.infoBits }, () => rng.nextU32() & 1), tx = L.encode(info);
        const rate = L.infoBits / L.channelBits;
        const sigma = db => Math.sqrt(1 / (2 * rate * 10 ** (db / 10)));
        const ok = L.decode(llrs(tx, sigma(3), rng));
        assert.deepEqual([...ok.bits], [...info]);
        assert.ok(!ok.failed && ok.corrected > 0, JSON.stringify({ f: ok.failed, c: ok.corrected }));
        const bad = L.decode(llrs(tx, sigma(-4), rng));
        assert.ok(bad.failed);
    });
    it('every rate round trips on a clean channel (the BCH code and the LDPC code agree on their sizes)', () => {
        for (const name of modem.CODES.filter(c => c.startsWith("dvbs2 short"))) {
            const L = new modem.LinkFormat({ modulation: "qpsk", code: name }), info = Uint8Array.from({ length: L.infoBits }, (_, i) => (i * 7 + (i >> 3)) & 1);
            const tx = L.encode(info), r = L.decode(Float32Array.from(tx, b => b ? -6 : 6));
            assert.deepEqual([...r.bits], [...info], name);
            assert.ok(!r.failed && r.corrected === 0, name);
        }
    });
});
