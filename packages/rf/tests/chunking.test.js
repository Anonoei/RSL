// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Streaming rule: the output of a block must not depend on how the stream was cut into chunks. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";
import * as rf from "@rsl/rf";

function run(stages, sizes, fc = 12e9) {
    const g = new block.Graph();
    g.add("src", new block.ModSource({ symbolRate: 5e6, sps: 4, fc, powerDbm: -10, modulation: "16qam" }));
    let prev = "src";
    stages().forEach((b, i) => { g.add(`b${i}`, b, [prev]); prev = `b${i}`; });
    const p = g.probe(prev, 1 << 16);
    for (const n of sizes) g.step(n);
    return p;
}
const cases = {
    "interpolate, up-convert to IF, DAC, filter, down-convert, decimate": [() => [new rf.Interpolator({ factor: 12 }), new rf.Duc({ ifHz: 70e6 }),
        new rf.Dac({ bits: 8, fullScaleDbm: 0, seed: 3 }), new rf.IfFilter({ centerHz: 70e6, bandwidthHz: 20e6 }), new rf.Ddc({ ifHz: 70e6, bandwidthHz: 20e6 }), new rf.Decimator({ factor: 12 })], 0],
    "predistorter and linearized amplifier": [() => { const amp = new rf.Amplifier({ model: "saleh", satInDbm: 0, psatDbm: 40, seed: 5 }); return [new rf.Predistorter(amp), amp]; }],
    "memory polynomial": [() => [new rf.MemoryPolynomial()]],
    "converter with reference, DRO and drift": [() => [new rf.Converter({ direction: "down", loHz: 10.75e9, loType: "dro", driftPpmPerS: 5, ppm: 2, reference: "external", seed: 9 })]],
    "passive parts and multipath": [() => [new rf.Coupler({ seed: 1 }), new rf.Splitter({ seed: 2 }), new rf.Mismatch({ vswr1: 2, vswr2: 2, lengthM: 8 }), new rf.Waveguide({ seed: 4 }),
        new rf.GainShape({ slopeDbPerGHz: 50, rippleDb: 1, ripplePeriodHz: 7e6 }), new rf.LowElevationMultipath()]],
};

describe("chunk invariance of the new RF blocks", () => {
    for (const [name, [stages, fc]] of Object.entries(cases)) {
        it(name, () => {
            const total = 12000, split = [], rng = new dsp.RNG(21);
            for (let done = 0; done < total;) { const n = Math.min(total - done, rng.int(1, 1500)); split.push(n); done += n; }
            const a = run(stages, [total], fc ?? 12e9), b = run(stages, split, fc ?? 12e9);
            assert.equal(b.count, a.count);
            assert.ok(a.count > 5000);
            const x = a.latest(), y = b.latest();
            let peak = 0;
            for (const v of x.data) peak = Math.max(peak, Math.abs(v));
            for (let i = 0; i < x.data.length; i++) if (Math.abs(x.data[i] - y.data[i]) > 2e-5 * peak) assert.fail(`differs at ${i}: ${x.data[i]} vs ${y.data[i]}`);
        });
    }
});

describe("linearizer in a transponder", () => {
    it('should be reachable through the transponder TWTA options', () => {
        const amp = new rf.Amplifier({ model: "saleh", satInDbm: 0, psatDbm: 40, linearizer: true });
        assert.ok(Math.abs(amp.curve()(0.05)[1]) < 1e-3 && Math.abs(amp.deviceCurve()(0.02)[1]) > 1e-3);
    });
});
