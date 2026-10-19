// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ndarray } from "@rsl/ndarray";
import * as modem from "@rsl/modem";

let state = 1;
const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
function frame(bits) {
    const data = new ndarray(bits.length, { dtype: "uint8" });
    data.data.set(bits);
    return [{ data, meta: { fc: 0, Fs: 1, inverted: false, pos: 0, delay: 0, noiseTemp: 0, domain: "bits", tags: {} } }];
}

describe("bit error meter alignment", () => {
    // block lengths below, at and between multiples of the 32 bits compared at once
    for (const blockBits of [64, 100, 192, 1000]) {
        it(`should find the delay and count every error past the end of its history (${blockBits})`, () => {
            const meter = new modem.BerMeter({ blockBits }), delay = 1237, total = 300000, chunk = 4099;
            const sent = Array.from({ length: total }, () => random() < 0.5 ? 1 : 0);
            let flipped = 0;
            const received = sent.slice(0, total - delay).map((b, i) => {
                const bad = i % 211 === 100;
                if (bad && i < Math.floor((total - delay) / blockBits) * blockBits) flipped++;
                return bad ? 1 - b : b;
            });
            for (let at = 0; at < total; at += chunk) {
                // the reference runs `delay` bits ahead of the received stream
                meter.process([frame(sent.slice(at, at + chunk)), frame(received.slice(Math.max(0, at - delay), Math.max(0, at + chunk - delay)))]);
            }
            assert.equal(meter.stats.unmatched, 0);
            assert.equal(meter.stats.errors, flipped);
            assert.ok(meter.stats.bits > total - delay - 2 * chunk);
        });
    }

    it("should count the data that never arrived", () => {
        const meter = new modem.BerMeter({ blockBits: 1000 });
        const sent = Array.from({ length: 60000 }, () => random() < 0.5 ? 1 : 0);
        const received = [...sent.slice(0, 20000), ...sent.slice(25000)];
        meter.process([frame(sent), frame(received)]);
        assert.equal(meter.stats.lost, 5000);
        assert.equal(meter.inSync, true);
        meter.clearStats();
        assert.equal(meter.stats.lost, 0);
    });
});
