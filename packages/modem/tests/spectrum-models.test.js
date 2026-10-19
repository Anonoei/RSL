// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as modem from "@rsl/modem";

const db = (x) => 10 * Math.log10(x);
/** a modulated carrier through `unit`: the power in the samples, and the spectrum path's band */
function through(units) {
    const g = new block.Graph();
    g.add("src", new block.ModSource({ powerDbm: 0, fc: 70e6, symbolRate: 1e5, seed: 1 }));
    let prev = "src";
    for (const [id, u] of Object.entries(units)) { g.add(id, u, [prev]); prev = id; }
    const p = g.probe(prev, 1 << 17);
    for (let i = 0; i < 20; i++) g.step(8192);
    const band = g.spectrum(512).get(prev)[0];
    return { samples: p.power(1 << 16).watts, band, total: block.psdPower(band, "signal") + block.psdPower(band, "noise") + block.psdPower(band, "distortion") };
}

describe("analytic spectra of the modem's channel and receive blocks", () => {
    it('Impairments: noise at the set Es/N0, the echo and the offset, as the samples have them', () => {
        for (const params of [{ esn0Db: 10 }, { esn0Db: 25, echoDb: -6, echoSymbols: 1.5 }, { esn0Db: 20, freqOffset: 0.1 }, { noise: false, echoDb: -3, echoSymbols: 2, echoPhaseDeg: 30 }]) {
            const r = through({ ch: new modem.Impairments(params) });
            assert.ok(Math.abs(db(r.total / r.samples)) < 0.4, `${JSON.stringify(params)}: spectrum ${db(r.total).toFixed(2)} dB, samples ${db(r.samples).toFixed(2)} dB`);
        }
    });
    it('Impairments: the noise is the Es/N0 below the signal', () => {
        const r = through({ ch: new modem.Impairments({ esn0Db: 10, noiseRef: "level", refDbm: 0 }) });
        // the carrier has 1 mW, the reference level; its noise in the symbol-rate bandwidth is 10 dB lower
        const noise = block.psdPower(r.band, "noise"), signal = block.psdPower(r.band, "signal");
        assert.ok(Math.abs(db(signal / noise) - 10 + db(r.band.meta.Fs / r.band.meta.symbolRate)) < 0.3, `${db(signal / noise)}`);
    });
    it('Impairments: dropouts take their share of the power, and say it is approximate', () => {
        const r = through({ ch: new modem.Impairments({ noise: false, burstSymbols: 100, burstPeriod: 400 }) });
        assert.equal(typeof r.band.meta.tags.approx, "string");
        assert.ok(Math.abs(db(r.total / r.samples)) < 0.8, `${db(r.total / r.samples)}`);
    });
    it('RxAgc and the matched filter: unit power out, and the filter\'s response', () => {
        const agc = through({ agc: new modem.RxAgc() });
        near(agc.total, 1, 0.01);
        const mf = through({ mf: new modem.MatchedFilter() });
        assert.ok(Math.abs(db(mf.total / mf.samples)) < 0.4, `${db(mf.total / mf.samples)}`);
    });
});
function near(a, b, tol) { assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`); }
