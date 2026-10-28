// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const near = (a, b, tol, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`);
const Fs = 1e6;
const tone = (fc = 0, offset = 2e5) => new block.ToneSource({ fc, offset, Fs, powerDbm: -10 });
/** a tone through `unit`; the probe, after `total` samples run in chunks of `chunk` */
function run(unit, { total = 1 << 15, chunk = 4096, fc = 0 } = {}) {
    const g = new block.Graph();
    g.add("t", tone(fc)).add("u", unit, ["t"]);
    const p = g.probe("u", 1 << 17);
    g.run(total, chunk);
    return p;
}
function frequency(p) {
    const x = p.latest(p.count), d = x.data;
    let re = 0, im = 0;
    for (let i = 1; i < x.size; i++) {
        re += d[2 * i] * d[2 * i - 2] + d[2 * i + 1] * d[2 * i - 1];
        im += d[2 * i + 1] * d[2 * i - 2] - d[2 * i] * d[2 * i - 1];
    }
    return Math.atan2(im, re) * p.meta.Fs / (2 * Math.PI);
}
const lo = (p = {}) => new block.LocalOscillator({ frequencyHz: 10e9, ...p });

describe("rsl.rf converter with a wired oscillator", () => {
    const converter = (p = {}) => new rf.Converter({ direction: "up", loHz: 12.8e9, nfDb: 0, phaseNoise: false, ...p });
    it('should convert by the wired oscillator\'s frequency and error, and ignore its own settings', () => {
        const c = converter({ ppm: 50 });
        c.oscillatorInput = lo({ ppm: 1 });
        const p = run(c, { fc: 1e9 });
        assert.equal(p.meta.fc, 11e9, "1 GHz plus the wired 10 GHz, not the converter's 12.8 GHz");
        near(frequency(p) - 2e5, 10e3, 100, "1 ppm of 10 GHz is 10 kHz");
        assert.deepEqual([c.oscillatorError().ppm, c.oscillatorError().hz], [1, 10e3]);
    });
    it('should give the same result however the input is cut into chunks, with noise and drift from the wired oscillator', () => {
        const make = () => { const c = converter(); c.oscillatorInput = lo({ ppm: 0.5, driftPpmPerS: 20, phaseNoise: true, loType: "dro", seed: 3 }); return c; };
        const a = run(make(), { chunk: 1000, total: 20000 }).latest(20000), b = run(make(), { chunk: 4096, total: 20000 }).latest(20000);
        let worst = 0;
        for (let i = 0; i < a.data.length; i++) worst = Math.max(worst, Math.abs(a.data[i] - b.data[i]));
        assert.ok(worst < 1e-9, `${worst}`);
    });
    it('should go back to its own oscillator when the wire goes', () => {
        const c = converter({ ppm: 2 });
        c.oscillatorInput = lo({ ppm: 1 });
        c.oscillatorInput = null;
        assert.equal(run(c, { fc: 1e9 }).meta.fc, 13.8e9);
        near(c.oscillatorError().ppm, 2, 1e-9);
    });
});

describe("rsl.rf data converters on a wired clock", () => {
    const clock = (p = {}) => new block.ClockGenerator({ frequencyHz: 1e9, ...p });
    const noisy = { phaseNoise: true, loType: "dro", seed: 11 };
    const adc = (source) => { const a = new rf.Adc({ sampleRateHz: Fs, bits: 24, seed: 5 }); a.oscillatorInput = source; return a; };
    const samples = (a) => Array.from(run(a, { total: 1 << 14 }).latest(1 << 14).data);

    it('should give two converters on one clock the same timing error, and two clocks different ones', () => {
        const shared = clock(noisy);
        const [one, two] = [samples(adc(shared)), samples(adc(shared))];
        assert.deepEqual(one, two, "one clock");
        const apart = samples(adc(clock({ ...noisy, seed: 12 })));
        let worst = 0;
        for (let i = 0; i < one.length; i++) worst = Math.max(worst, Math.abs(one[i] - apart[i]));
        assert.ok(worst > 1e-6, `two clocks differ by ${worst}`);
        const ideal = samples(adc(null));
        worst = 0;
        for (let i = 0; i < one.length; i++) worst = Math.max(worst, Math.abs(one[i] - ideal[i]));
        assert.ok(worst > 1e-6, "and the clock's noise is in the samples");
    });
    it('should take the clock\'s error, scaled to its own sample rate, and keep its own nominal rate', () => {
        const a = adc(clock({ ppm: 3 }));
        run(a);
        near(a.oscillatorError().ppm, 3, 1e-9);
        near(a.oscillatorError().hz, 3, 1e-9, "3 ppm of 1 MS/s");
        assert.equal(a.params.sampleRateHz, Fs);
        assert.equal(run(a).meta.Fs, Fs);
        const d = new rf.Dac({ bits: 24 });
        d.oscillatorInput = clock({ ppm: 3 });
        run(d);
        near(d.oscillatorError().ppm, 3, 1e-9);
    });
    it('should use a wired oscillator\'s frequency for a digital up- or down-converter', () => {
        const u = new rf.Duc({ ifHz: 7e4, ppm: 40 });
        u.oscillatorInput = lo({ frequencyHz: 2e5, ppm: 5 });
        const p = run(u);
        near(u.oscillatorError().hz, 1, 1e-9, "5 ppm of 200 kHz");
        const x = p.latest(4096).data, power = (f) => {
            let re = 0, im = 0;
            x.forEach((v, i) => { re += v * Math.cos(2 * Math.PI * f * i / Fs); im += v * Math.sin(2 * Math.PI * f * i / Fs); });
            return re * re + im * im;
        };
        assert.ok(power(2e5) > 100 * power(7e4), "the carrier is at the wired 200 kHz, not at the unit's own 70 kHz");
        const d = new rf.Ddc({ ifHz: 7e4, bandwidthHz: 1e5, ppm: 40 });
        d.oscillatorInput = lo({ frequencyHz: 2e5, ppm: 5 });
        const g = new block.Graph();
        g.add("t", tone()).add("up", new rf.Duc({ ifHz: 2e5 }), ["t"]).add("d", d, ["up"]);
        const q = g.probe("d", 1 << 16); g.run(1 << 15, 4096);
        assert.equal(q.meta.fc, 2e5);
        near(d.oscillatorError().ppm, 5, 1e-9);
    });
});
