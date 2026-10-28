// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (+/- ${tol})`);
const dbm = (w) => 10 * Math.log10(w) + 30;
/** source -> stage, returning probes and the graph */
function chain(stage, { offset = 0, powerDbm = 0, fc = 12e9, Fs = 100e6, noiseK = 0, steps = 10 } = {}) {
    const g = new block.Graph();
    g.add("src", new block.ToneSource({ powerDbm, offset, Fs, fc }));
    g.add("n", new rf.ThermalNoise({ tempK: noiseK }), ["src"]);
    g.add("x", stage, ["n"]);
    const p = g.probe("x", 1 << 15);
    for (let i = 0; i < steps; i++) g.step(4096);
    return { g, p };
}
/** both engines should agree on the power at a node */
function engines(g, p, id = "x", tol = 0.2) {
    near(p.power().dbm, block.psdSpectrum(g.spectrum(1024).get(id))[0].powerDbm, tol, "sample vs analytic");
}

describe("passive microwave parts", () => {
    it('should divide power in couplers and splitters, with matching noise', () => {
        const through = chain(new rf.Coupler({ couplingDb: 10, excessDb: 0 })), tap = chain(new rf.Coupler({ port: "coupled", couplingDb: 10, excessDb: 0 }));
        near(through.p.power().dbm, 10 * Math.log10(0.9), 0.01);
        near(tap.p.power().dbm, -10, 0.01);
        engines(tap.g, tap.p);
        const s = chain(new rf.Splitter({ ways: 4, excessDb: 0.5 }), { powerDbm: -300, noiseK: 100 });
        const L = 4 * 10 ** 0.05, T = 100 / L + 290 * (1 - 1 / L);
        near(s.p.meta.noiseTemp, T, 1e-6);
        near(s.p.power().dbm, dbm(rf.K_B * T * 100e6), 0.1);
    });
    it('should keep a combiner fed by matched loads at their temperature', () => {
        const g = new block.Graph();
        for (const id of ["a", "b"]) {
            g.add(id, new block.ToneSource({ powerDbm: -300, Fs: 1e6, fc: 1e9 }));
            g.add(`${id}n`, new rf.ThermalNoise({ tempK: 290 }), [id]);
        }
        g.add("x", new rf.PowerCombiner({ excessDb: 1 }), ["an", "bn"]);
        const p = g.probe("x", 1 << 16); g.run(1 << 16);
        near(p.meta.noiseTemp, 290, 1e-6);
        near(p.power().dbm, dbm(rf.K_B * 290 * 1e6), 0.1);
        near(g.spectrum(256).get("x")[0].meta.noiseTemp, 290, 1e-6);
    });
    it('should ripple between mismatched ports, less with an isolator', () => {
        const m = new rf.Mismatch({ vswr1: 2, vswr2: 2, lengthM: 20, velocityFactor: 1 });
        near(m.rippleDb, 20 * Math.log10((1 + 1 / 9) / (1 - 1 / 9)), 1e-9);
        const period = 299792458 / 40;                         // 1 / (2 l / c)
        const level = (offset, p = {}) => chain(new rf.Mismatch({ vswr1: 2, vswr2: 2, lengthM: 20, velocityFactor: 1, taps: 511, ...p }),
            { offset, fc: Math.round(12e9 / period) * period }).p.power(4096).dbm;
        near(level(0) - level(period / 2), m.rippleDb, 0.15, "peak to trough");
        near(level(0, { isolationDb: 40 }) - level(period / 2, { isolationDb: 40 }), 0, 0.05);
    });
    it('should compute waveguide loss and cut off below TE10', () => {
        near(rf.waveguideDbPerM("WR-90", 10e9), 0.108, 0.003, "textbook copper WR-90 at 10 GHz");
        const wg = new rf.Waveguide({ size: "WR-75", lengthM: 10 });
        near(wg.cutoffHz, 7.869e9, 1e7);
        assert.ok(wg.lossDb(6e9) > 100 && wg.lossDb(12e9) < 3);
        const { g, p } = chain(wg);
        near(p.power().dbm, -wg.lossDb(12e9), 0.05);
        engines(g, p);
        assert.equal(chain(new rf.Waveguide({ size: "WR-75", lengthM: 1 }), { fc: 4e9 }).g.output("x").length, 0);
    });
    it('should tilt and ripple the gain', () => {
        const at = (offset) => chain(new rf.GainShape({ slopeDbPerGHz: 100, refHz: 12e9, taps: 255 }), { offset }).p.power(4096).dbm;
        near(at(20e6) - at(-20e6), 4, 0.1);
    });
    it('should leak the transmitter into the receive port, and let a filter remove it', () => {
        const g = new block.Graph();
        g.add("rx", new block.ToneSource({ powerDbm: -90, Fs: 100e6, fc: 11.7e9 }));
        g.add("tx", new block.ToneSource({ powerDbm: 40, Fs: 100e6, fc: 14.25e9 }));
        g.add("d", new rf.Diplexer({ isolationDb: 40, lossDb: 0, physTempK: 0 }), ["rx", "tx"]);
        g.add("f", new block.BandFilter({ centerHz: 11.7e9, bandwidthHz: 500e6, order: 6, insertionLossDb: 0, stopbandDb: 70 }), ["d"]);
        const d = g.probe("d"), f = g.probe("f"); g.run(8192);
        assert.equal(d.bands.length, 2);
        near(d.power(4096, "TX leakage").dbm, 0, 0.01);
        assert.equal(f.bands.length, 1);
        assert.equal(g.spectrum(256).get("d").length, 2);
    });
    it('should add ground noise through spillover', () => {
        const dish = new rf.Antenna({ role: "rx", antennaTempK: 20, spillover: 0.1, groundTempK: 290 });
        const g = new block.Graph();
        g.add("s", new block.ToneSource({ powerDbm: -100, Fs: 1e6, fc: 12e9 }));
        g.add("x", dish, ["s"]);
        g.step(64);
        near(g.output("x")[0].meta.noiseTemp, 49, 1e-6);
    });
    it('should lose gain to spillover, transmitting and receiving, by the share that misses the reflector', () => {
        for (const role of ["tx", "rx"]) for (const pattern of ["aperture", "envelope"]) {
            const gain = (spillover) => new rf.Antenna({ role, pattern, spillover, noiseless: true }).effectiveGainDbi(12e9);
            near(gain(0.2) - gain(0), 10 * Math.log10(0.8), 1e-9);
        }
        const a = new rf.Antenna({ spillover: 0.1 }), b = new rf.Antenna({});
        near(a.gainDbi(12e9) - b.gainDbi(12e9), 10 * Math.log10(0.9), 1e-9);
    });
});

describe("open-loop power control", () => {
    it('should raise the level by the fade scaled to its own frequency, as the setting changes', () => {
        const pc = new rf.PowerControl({ measureHz: 11.7e9, uplinkHz: 14.25e9, rangeDb: 10, rateDbPerS: 1e9 });
        const g = new block.Graph();
        g.add("s", new block.ToneSource({ powerDbm: -50, Fs: 1e4, fc: 14.25e9 })).add("p", pc, ["s"]);
        g.step(64);
        assert.equal(pc.correctionDb, 0);
        pc.set("fadeDb", 3); g.step(64);
        near(pc.correctionDb, rf.scaleRainAttenuation(3, 11.7e9, 14.25e9), 1e-6);
        pc.set("fadeDb", 30); g.step(64);
        near(pc.correctionDb, 10, 1e-6);          // the range limits it
    });
});

describe("uplink power control", () => {
    it('should scale rain attenuation with frequency', () => {
        const up = rf.scaleRainAttenuation(3, 11.7e9, 14.25e9);
        assert.ok(up > 4 && up < 4.7, `${up}`);                       // between f^1.5 and f^2
        near(rf.scaleRainAttenuation(3, 12e9, 12e9), 3, 1e-9);
    });
    it('should follow the fade at its slew rate, up to its range, in any chunking', () => {
        let fade = 0;
        const run = (sizes) => {
            const upc = new rf.UplinkPowerControl(() => fade, { rateDbPerS: 1000, rangeDb: 6 });
            const g = new block.Graph();
            g.add("s", new block.ToneSource({ powerDbm: 0, Fs: 1e6, fc: 14.25e9 }));
            g.add("x", upc, ["s"]);
            const p = g.probe("x", 1 << 16);
            fade = 3;
            for (const n of sizes) g.step(n);
            return { upc, p };
        };
        const a = run([8000]), b = run([1, 999, 7000]);
        near(a.p.power(1000).dbm, rf.scaleRainAttenuation(3, 11.7e9, 14.25e9), 0.01);
        for (let i = 0; i < 16000; i++) assert.ok(Math.abs(a.p.latest().data[i] - b.p.latest().data[i]) < 1e-6);
        assert.ok(a.p.latest().data[0] < 1.05, "starts from no correction");
        fade = 20; assert.equal(a.upc.targetDb(), 6);
    });
});

describe("LNB options", () => {
    const run = (p, fc, Fs = 10e6) => {
        const g = new block.Graph();
        g.add("s", new block.ToneSource({ powerDbm: 0, Fs, fc }));
        g.add("x", new rf.Converter({ direction: "down", loHz: 10e9, phaseNoise: false, nfDb: 0, ...p }), ["s"]);
        const probe = g.probe("x", 1 << 15); g.run(1 << 15);
        return probe;
    };
    it('should reject the image side of the LO', () => {
        near(run({ imageRejectionDb: 30 }, 11e9).power().dbm, 0, 0.01);
        near(run({ imageRejectionDb: 30 }, 9e9).power().dbm, -30, 0.01);
        near(run({}, 9e9).power().dbm, 0, 0.01);
    });
    it('should drift in frequency, and have more phase noise as a DRO', () => {
        const x = run({ driftPpmPerS: 100 }, 11e9).latest(), n = x.size, Fs = 10e6;
        const freq = (i) => Math.atan2(x.data[2 * i + 1] * x.data[2 * i - 2] - x.data[2 * i] * x.data[2 * i - 1], x.data[2 * i] * x.data[2 * i - 2] + x.data[2 * i + 1] * x.data[2 * i - 1]) * Fs / (2 * Math.PI);
        // down-conversion: an LO drifting upward lowers the output frequency by f_LO * rate * t
        near(freq(n - 1) - freq(1), -10e9 * 100e-6 * (n - 2) / Fs, 20);
        const dro = new rf.Converter({ loType: "dro" }), pll = new rf.Converter();
        assert.ok(rf.maskLinear(dro.effectiveMask(), 1e3) > 100 * rf.maskLinear(pll.effectiveMask(), 1e3));
    });
});
