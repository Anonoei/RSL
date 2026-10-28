// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);
const Fs = 1e6, N = 1 << 16;
const run = (u) => {
    const g = new block.Graph();
    g.add("t", new block.ToneSource({ fc: 0, offset: 1e5, Fs, powerDbm: -10 })).add("u", u, ["t"]);
    g.probe("u", 1024); g.run(N, 4096);
    return u;
};

describe("rsl.rf the oscillator's error now", () => {
    const grown = 2 + 10 * N / Fs;
    it('should be a converter\'s static error and drift, and nothing while it is muted', () => {
        const c = run(new rf.Converter({ loHz: 1e9, ppm: 2, driftPpmPerS: 10 }));
        near(c.oscillatorError().ppm, grown, 0.02, "converter");
        near(c.oscillatorError().hz, 1000 * c.oscillatorError().ppm, 1e-6, "Hz");
        assert.equal(new rf.Converter({ reference: "unconnected", onLoss: "mute" }).oscillatorError(), null);
    });
    it('should be a digital converter\'s numerically controlled oscillator\'s', () => {
        const u = new rf.Duc({ ifHz: 2e5, ppm: 2, driftPpmPerS: 10 });
        assert.equal(u.oscillatorError(), null, "not yet run");
        near(run(u).oscillatorError().ppm, grown, 0.02, "DUC");
        near(u.oscillatorError().hz, 0.2 * u.oscillatorError().ppm, 1e-6, "Hz at the IF");
        const g = new block.Graph(), down = new rf.Ddc({ ifHz: 1e5, bandwidthHz: 1e5, ppm: 2 });
        g.add("t", new block.ToneSource({ fc: 0, offset: 1e5, Fs, powerDbm: -10 }))
            .add("up", new rf.Duc({ ifHz: 2e5 }), ["t"]).add("d", down, ["up"]);
        g.probe("d", 1024); g.run(N, 4096);
        near(down.oscillatorError().ppm, 2, 1e-9, "DDC");
    });
    it('should be a data converter\'s sample clock\'s, in Hz at the sample rate', () => {
        const dac = new rf.Dac({ ppm: 2, driftPpmPerS: 10 });
        assert.equal(dac.oscillatorError(), null, "no sample rate yet");
        near(run(dac).oscillatorError().ppm, grown, 0.05, "DAC");
        near(dac.oscillatorError().hz, dac.oscillatorError().ppm, 1e-6, "Hz at 1 MS/s");
        const adc = run(new rf.Adc({ sampleRateHz: Fs, ppm: 2 }));
        near(adc.oscillatorError().ppm, 2, 1e-9, "ADC");
        near(new rf.Adc({ sampleRateHz: Fs, ppm: 3 }).oscillatorError().hz, 3, 1e-9, "an ADC knows its rate from the start");
    });
});
