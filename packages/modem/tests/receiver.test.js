// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as modem from "@rsl/modem";
import { ndarray } from "@rsl/ndarray";
import { chain } from "./chain.js";

describe("frame synchronizer", () => {
    it('should keep its last correction when a sync word is missing', () => {
        const L = new modem.LinkFormat({ infoBits: 400 }), sync = new modem.FrameSync(L);
        const ref = L.syncReference().data, n = 2 * L.frameSymbols;
        // three frames at half amplitude; a dropout removes the sync word of the middle one
        const x = new ndarray(3 * L.frameSymbols, { dtype: "cf64" });
        for (let f = 0; f < 3; f++) for (let i = 0; i < n; i++) {
            x.data[f * n + i] = f === 1 && i < ref.length ? 0 : 0.5 * ref[i % ref.length];
        }
        const y = sync.process1({ data: x, meta: block.makeMeta({ Fs: 1e6, domain: "symbols" }) }).data;
        assert.equal(y.size, 3 * L.payloadSymbols);
        for (let i = 0; i < y.data.length; i++) assert.ok(Math.abs(Math.abs(y.data[i]) - Math.SQRT1_2) < 1e-6, `${i}: ${y.data[i]}`);
        assert.equal(sync.stats.losses, 0);
    });
});

describe("differential demapping", () => {
    for (const modulation of ["qpsk", "8psk"]) {
        it(`should be error free with the carrier a symmetry step off (${modulation})`, () => {
            const c = chain({ link: { modulation }, mapper: { differential: true }, channel: { phaseDeg: 90 },
                acq: { enabled: false }, carrier: { enabled: false }, frameSync: { phase: "off" } });
            for (let i = 0; i < 15; i++) c.g.step(4096);
            c.b.ber.clearStats();
            for (let i = 0; i < 40; i++) c.g.step(4096);
            assert.ok(c.b.ber.stats.bits > 20000);
            assert.equal(c.b.ber.stats.errors, 0);
        });
    }
});

describe("frequency acquisition", () => {
    it('should forget its estimate on reset', () => {
        const c = chain({ channel: { freqOffset: 0.01 } });
        for (let i = 0; i < 15; i++) c.g.step(4096);
        assert.ok(c.b.fa.estimateHz !== null);
        c.g.reset();
        assert.equal(c.b.fa.estimateHz, null);
    });
});
