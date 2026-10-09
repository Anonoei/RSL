// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";

const Fs = 1e6, db = (x) => 10 * Math.log10(x);
const meanPower = (d) => { let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i]; return s / (d.length / 2); };
const gen = (params, n = 1 << 16) => new block.Jammer({ Fs, powerDbm: -30, ...params }).generate(n);
/** power in [from, to) Hz of a record, W */
function band(frame, from, to) {
    const w = dsp.welch(frame.data.astype("cf64"), { fs: Fs, nperseg: 4096 }), df = Fs / 4096;
    let s = 0; w.freq.forEach((f, k) => { if (f >= from && f < to) s += w.psd[k] * df; });
    return s;
}

describe("jammer", () => {
    it('noise: the set power, inside its bandwidth', () => {
        const x = gen({ kind: "noise", bandwidthHz: 100e3, offset: 200e3 });
        const p = 1e-6;
        assert.ok(Math.abs(db(meanPower(x.data.data) / p)) < 0.3, `${db(meanPower(x.data.data) / p)}`);
        assert.ok(band(x, 140e3, 260e3) / p > 0.95, "it is in the band");
        assert.ok(band(x, -500e3, 100e3) / p < 0.01 && band(x, 300e3, 500e3) / p < 0.01, "and not outside it");
    });
    it('swept: the set power while on, spread over its span', () => {
        const x = gen({ kind: "swept", spanHz: 200e3, sweepRateHz: 100, offset: 0 });
        assert.ok(Math.abs(db(meanPower(x.data.data) / 1e-6)) < 0.01);
        assert.ok(band(x, -110e3, 110e3) / 1e-6 > 0.97 && band(x, 150e3, 500e3) / 1e-6 < 0.01);
    });
    it('pulsed: on for its duty, off for the rest', () => {
        const x = gen({ kind: "pulsed", pulseRateHz: 1000, duty: 0.25, offset: 100e3 }, 40000);
        const on = Array.from({ length: 40000 }, (_, i) => x.data.data[2 * i] ** 2 + x.data.data[2 * i + 1] ** 2 > 1e-7);
        near(on.filter(Boolean).length / 40000, 0.25, 0.01);
        near(meanPower(x.data.data), 0.25e-6, 0.01e-6);
    });
    it('should not depend on the chunk size, and repeats after a reset', () => {
        for (const kind of ["noise", "swept", "pulsed"]) {
            const a = new block.Jammer({ kind, Fs }), b = new block.Jammer({ kind, Fs });
            const whole = Array.from(a.generate(5000).data.data), parts = [];
            for (const n of [1, 7, 333, 1000, 13, 3646]) parts.push(...b.generate(n).data.data);
            assert.equal(parts.length, whole.length);
            for (let i = 0; i < whole.length; i++) assert.ok(Math.abs(whole[i] - parts[i]) < 1e-9, `${kind} at ${i}`);
            b.reset();
            assert.deepEqual(Array.from(b.generate(5000).data.data), whole);
        }
    });
    it('spectrum path: the same total power, and approximate where it averages', () => {
        for (const kind of ["noise", "swept", "pulsed"]) {
            const j = new block.Jammer({ kind, Fs, duty: 0.25 }), s = j.psd([], 256)[0], x = j.generate(1 << 16);
            near(db(block.psdPower(s, "signal") / meanPower(x.data.data)), 0, 0.3, kind);
            assert.equal(typeof s.meta.tags.approx === "string", kind !== "noise", kind);
        }
    });
    it('adds its power to a wanted signal it is summed with, on both paths', () => {
        const g = new block.Graph();
        g.add("w", new block.ModSource({ powerDbm: -30, symbolRate: 1e5, seed: 2 })).add("j", new block.Jammer({ Fs: 8e5, powerDbm: -40, bandwidthHz: 2e5, kind: "noise" })).add("s", new block.Sum(), ["w", "j"]);
        const p = g.probe("s", 1 << 17);
        for (let i = 0; i < 20; i++) g.step(8192);
        const sum = p.power(1 << 16).watts, want = 1e-6 + 1e-7;
        near(db(sum / want), 0, 0.3, "samples");
        const bands = g.spectrum(512).get("s"), total = bands.reduce((a, b) => a + block.psdPower(b, "signal") + block.psdPower(b, "noise"), 0);
        near(db(total / want), 0, 0.3, "spectrum");
    });
});
function near(a, b, tol, msg = "") { assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b}`); }
