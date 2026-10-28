// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The analytic spectrum path must agree with the sample-level engine, block by block. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray } from "@rsl/ndarray";
import * as rf from "@rsl/rf";
import { near, db, BINS, slices, agree } from "./helpers.js";

const tx = (g, extra = {}) => g.add("tx", new block.ModSource({ symbolRate: 1e6, sps: 8, fc: 1.2e9, powerDbm: -10, seed: 3, ...extra }));

describe("analytic spectrum vs samples", () => {
    it('modulated source', () => agree(g => tx(g), "tx"));
    it('thermal noise, attenuator and cable', () => agree(g => {
        tx(g, { powerDbm: -90 });
        g.add("n", new rf.ThermalNoise({ tempK: 500 }), ["tx"]);
        g.add("a", new rf.Attenuator({ lossDb: 6 }), ["n"]);
        g.add("c", new rf.Cable({ type: "RG-58", lengthFt: 300 }), ["a"]);
    }, "c"));
    it('wide cable tilt', () => agree(g => {
        tx(g, { symbolRate: 200e6, sps: 4 });
        g.add("c", new rf.Cable({ type: "RG-58", lengthFt: 200 }), ["tx"]);
    }, "c"));
    for (const [model, extra, drive] of [["linear", {}, -10], ["rapp", { psatDbm: 20 }, -2], ["saleh", { psatDbm: 20 }, -4], ["cubic", { p1dbDbm: 15 }, -6]]) {
        it(`${model} amplifier with regrowth`, () => agree(g => {
            tx(g, { powerDbm: drive });
            g.add("a", new rf.Amplifier({ model, gainDb: 20, nfDb: 5, ...extra }), ["tx"]);
        }, "a", { shape: 1.5, range: 55 }));
    }
    it('two carriers through a nonlinearity (intermodulation)', () => agree(g => {
        g.add("a", new block.ModSource({ symbolRate: 1e6, sps: 16, fc: 1e9, powerDbm: -13, seed: 1 }));
        g.add("b", new block.ModSource({ symbolRate: 1e6, sps: 16, fc: 1e9, powerDbm: -13, seed: 2 }));
        g.add("as", new block.FreqShift({ shiftHz: -2e6 }), ["a"]);
        g.add("bs", new block.FreqShift({ shiftHz: 2e6 }), ["b"]);
        g.add("sum", new block.Sum(), ["as", "bs"]);
        g.add("hpa", new rf.Amplifier({ model: "rapp", gainDb: 20, psatDbm: 15, nfDb: 0 }), ["sum"]);
    }, "hpa", { power: 0.4, shape: 3.5, range: 35 }));
    it('converter with phase noise and LO error', () => agree(g => {
        tx(g);
        g.add("c", new rf.Converter({ direction: "up", loHz: 12.8e9, ppm: 20, gainDb: 10, nfDb: 8, phaseNoise: true }), ["tx"]);
    }, "c", { shape: 1 }));
    it('phase noise skirt around a carrier', () => agree(g => {
        // the tone sits mid-slice so window leakage of the sampled estimate stays inside that slice
        g.add("t", new block.ToneSource({ powerDbm: 0, offset: -16 / BINS * 1e6, Fs: 1e6, fc: 1e9 }));
        g.add("c", new rf.Converter({ direction: "up", loHz: 10e9, nfDb: 0 }), ["t"]);
    }, "c", { shape: 2, range: 80, samples: 1 << 18 }));
    it('mixer products and an output filter', () => agree(g => {
        tx(g, { fc: 14.25e9 });
        g.add("m", new block.Mixer({ loHz: 15.5e9 }), ["tx"]);
        g.add("f", new block.BandFilter({ centerHz: 1.2515e9, bandwidthHz: 3e6, order: 3 }), ["m"]);
    }, "f", { shape: 1.5, range: 40 }));
    it('antenna, path, atmosphere and receive noise', () => agree(g => {
        tx(g, { fc: 12e9, powerDbm: 10 });
        g.add("ta", new rf.Antenna({ role: "tx", diameterM: 2 }), ["tx"]);
        g.add("p", new rf.FreeSpacePath({ distanceM: 38000e3, rangeRateMps: 500 }), ["ta"]);
        g.add("atm", new rf.Atmosphere({ rainDb: 4 }), ["p"]);
        g.add("ra", new rf.Antenna({ role: "rx", diameterM: 1.2, optics: "offset", pointingErrorDeg: 0.4 }), ["atm"]);
        g.add("lna", new rf.Amplifier({ gainDb: 50, nfDb: 1 }), ["ra"]);
    }, "lna"));
    it('RF over fiber', () => agree(g => {
        tx(g, { powerDbm: 0 });
        g.add("l", new rf.Rfof({ oip1dBm: -5 }), ["tx"]);
    }, "l", { shape: 1.5 }));
    it('AGC', () => agree(g => {
        tx(g, { powerDbm: -40 });
        g.add("a", new rf.Agc({ targetDbm: -5, rate: 2e-4 }), ["tx"]);
    }, "a", { power: 0.3, samples: 1 << 18 }));
    it('DAC with images and I/Q imbalance', () => agree(g => {
        tx(g, { powerDbm: -12, sps: 4 });
        g.add("d", new rf.Dac({ bits: 8, gainImbalanceDb: 1, phaseImbalanceDeg: 3 }), ["tx"]);
    }, "d", { power: 0.3, shape: 1.5, range: 40 }));
    it('ADC aliasing and DDC', () => agree(g => {
        g.add("tx", new block.ModSource({ symbolRate: 50e6, sps: 20, fc: 1.35e9, powerDbm: -10, seed: 4 }));
        g.add("adc", new rf.Adc({ sampleRateHz: 1e9, bits: 10, fullScaleDbm: 10 }), ["tx"]);
        g.add("ddc", new rf.Ddc({ ifHz: 350e6, bandwidthHz: 100e6 }), ["adc"]);
    }, "ddc", { shape: 1.5, range: 40 }));

    it('should report the noise temperature that a compressed amplifier really produces', () => {
        for (const [model, extra] of [["rapp", { psatDbm: 10 }], ["saleh", { psatDbm: 10 }], ["cubic", { p1dbDbm: 8 }]]) {
            for (const drive of [-35, -12, -5]) {
                // input noise alone is isolated by differencing runs with the same signal and amplifier noise
                const run = (noiseK) => {
                    const g = new block.Graph();
                    tx(g, { powerDbm: drive });
                    g.add("n", new rf.ThermalNoise({ tempK: noiseK, seed: 11 }), ["tx"]);
                    g.add("a", new rf.Amplifier({ model, gainDb: 20, nfDb: 0, seed: 12, ...extra }), ["n"]);
                    const p = g.probe("a", 1 << 16); g.run(1 << 16, 4096);
                    return { x: p.latest(1 << 15).data, meta: p.meta, g };
                };
                const T = 2e5, a = run(T), b = run(0);
                // density over the middle of the window (the amplifier's filters roll off its edges)
                const diff = new ndarray(a.x.length / 2, { dtype: "cf64" });
                for (let i = 0; i < a.x.length; i++) diff.data[i] = a.x[i] - b.x[i];
                const w = dsp.welch(diff, { fs: 8e6, nperseg: 256 });
                let c = 0, count = 0;
                w.psd.forEach((v, i) => { if (Math.abs(w.freq[i]) < 2.5e6) { c += v; count++; } });
                const measured = c / count / (rf.K_B * T);
                const reported = a.meta.noiseTemp / T;
                near(db(reported), db(measured), 0.8, `${model} ${drive} dBm`);
                const band = a.g.spectrum(BINS).get("a")[0];
                near(db(band.meta.noiseTemp / T), db(reported), 0.15, "analytic noise temperature");
                near(db(band.noise[BINS / 2] / (rf.K_B * band.meta.noiseTemp)), 0, 0.15, "analytic noise density");
            }
        }
    });
    it('should compress the noise temperature along with the signal, however the stream is chunked', () => {
        const run = (drive, chunk) => {
            const g = new block.Graph();
            tx(g, { powerDbm: drive });
            g.add("a", new rf.Amplifier({ model: "saleh", psatDbm: 10, nfDb: 5, seed: 3 }), ["tx"]);
            const p = g.probe("a"); g.run(1 << 15, chunk);
            return { T: p.meta.noiseTemp, x: p.latest(2000).data, amp: g.block("a") };
        };
        const small = run(-40, 4096), hard = run(0, 4096);
        const Te = 290 * (10 ** 0.5 - 1);
        near(db(small.T / Te), small.amp.smallSignalGainDb(), 0.05);
        assert.ok(db(small.T / hard.T) > 6, `${db(small.T / hard.T)}`);
        const other = run(0, 999);
        near(other.T, hard.T, 1e-9 * hard.T);
        let worst = 0;
        for (let i = 0; i < hard.x.length; i++) worst = Math.max(worst, Math.abs(hard.x[i] - other.x[i]));
        assert.ok(worst < 1e-6, `${worst}`);
    });
    it('should not disturb the sample engine', () => {
        const run = (peek) => {
            const g = new block.Graph();
            tx(g);
            g.add("a", new rf.Amplifier({ model: "rapp", psatDbm: 15, seed: 4 }), ["tx"]);
            g.add("c", new rf.Cable({ type: "LMR-400", seed: 5 }), ["a"]);
            const p = g.probe("c");
            g.run(4096); if (peek) g.spectrum(256); g.run(4096);
            return p.latest(2000).data;
        };
        assert.deepEqual(run(true), run(false));
    });
    it('should report a block that has no analytic model', () => {
        class Odd extends block.Stage { process1(f) { return f; } describe() { return { name: "odd", summary: "" }; } }
        const g = new block.Graph(); tx(g); g.add("x", new Odd(), ["tx"]);
        assert.throws(() => g.spectrum(), /Odd has no analytic spectrum model/);
    });
});
