// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";

const near = (a, b, tol, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`);
/** the mask's level at a frequency, dBc/Hz */
const level = (mask, f) => 10 * Math.log10(block.maskLinear(mask, f));

describe("rsl.block oscillator sources", () => {
    it('should give the oscillator its settings: frequency, error, drift, phase noise and spurs', () => {
        const lo = new block.LocalOscillator({ frequencyHz: 12.8e9, ppm: 2, driftPpmPerS: 0.5, phaseNoise: true, spurHz: 50e3, spurDbc: -50 });
        const s = lo.spec(12.8e9);
        assert.deepEqual([s.frequencyHz, s.ppm, s.driftPpmPerS, s.spurs], [12.8e9, 2, 0.5, [{ offsetHz: 50e3, dbc: -50 }]]);
        assert.ok(s.mask && s.mask.length > 2);
        assert.equal(new block.LocalOscillator().spec(1e9).mask, null, "flaws are off until set");
    });
    it('should take its phase noise from the oscillator type, including a good 10 MHz reference', () => {
        const mask = (loType) => new block.LocalOscillator({ frequencyHz: 10e6, phaseNoise: true, loType }).spec(10e6).mask;
        assert.deepEqual(mask("ocxo"), block.OCXO_10MHZ);
        assert.deepEqual(mask("pll"), block.PLL_PHASE_NOISE);
        assert.deepEqual(mask("dro"), block.DRO_PHASE_NOISE);
    });
    it('should scale its noise and spurs to a unit at another frequency, and leave the error alone', () => {
        const clock = new block.ClockGenerator({ frequencyHz: 1e9, ppm: 3, phaseNoise: true, spurHz: 1e6, spurDbc: -60 });
        const at = clock.spec(1e9), slow = clock.spec(100e6);
        assert.equal(slow.frequencyHz, 100e6);
        assert.equal(slow.ppm, 3);
        near(level(slow.mask, 1e4) - level(at.mask, 1e4), -20, 1e-9, "a tenth the frequency: 20 dB less noise");
        near(slow.spurs[0].dbc, -80, 1e-9, "spur");
        assert.equal(slow.spurs[0].offsetHz, 1e6);
        assert.deepEqual(clock.spec(1e9), at, "no change at its own frequency");
    });
    it('should give every instance its own seed unless one is set, and the same one for the same setting', () => {
        const mask = { phaseNoise: true };
        const [a, b] = [new block.LocalOscillator(mask), new block.LocalOscillator(mask)];
        assert.notEqual(a.spec(1e9).seed, b.spec(1e9).seed);
        assert.equal(a.spec(1e9).seed, a.spec(2e9).seed, "one oscillator, one seed, at any frequency");
        assert.equal(new block.LocalOscillator({ seed: 7 }).spec(1e9).seed, new block.LocalOscillator({ seed: 7 }).spec(1e9).seed);
        assert.notEqual(new block.LocalOscillator({ seed: 7 }).spec(1e9).seed, new block.ClockGenerator({ seed: 7 }).spec(1e9).seed, "kinds stay apart");
        const first = a.spec(1e9).seed;
        a.reset();
        assert.equal(a.spec(1e9).seed, first, "a reset repeats the run");
    });
    it('should report its error now: static, and the drift since the start', () => {
        const lo = new block.LocalOscillator({ frequencyHz: 1e9, ppm: 2, driftPpmPerS: 10 });
        assert.deepEqual(lo.oscillatorError(), { ppm: 2, hz: 2000 });
        near(lo.oscillatorError(0.5).ppm, 7, 1e-12);
        near(lo.oscillatorError(0.5).hz, 7000, 1e-9);
    });
    it('should not be a block of the signal graph', () => {
        for (const C of [block.LocalOscillator, block.ClockGenerator, block.Pll]) {
            assert.deepEqual([C.minIn, C.maxIn], [0, 0], C.name);
            assert.throws(() => new C().process([], 10), /oscillator/i, C.name);
            assert.ok(new C().describe().summary, C.name);
        }
    });
});

describe("rsl.block PLL", () => {
    const reference = (p = {}) => new block.LocalOscillator({ frequencyHz: 10e6, loType: "ocxo", phaseNoise: true, ...p });
    const pll = (p = {}, ref = reference()) => { const x = new block.Pll({ frequencyHz: 1e9, loopBwHz: 100e3, ...p }); x.oscillatorInput = ref; return x; };

    it('should unlock without a reference, and then run on its own oscillator', () => {
        const x = new block.Pll({ frequencyHz: 1e9, ppm: 4, phaseNoise: true });
        assert.deepEqual([x.status().locked, x.status().text], [false, "no reference: free-running"]);
        const s = x.spec(1e9);
        assert.equal(s.ppm, 4);
        assert.deepEqual(s.mask, block.PLL_PHASE_NOISE);
        assert.equal(x.oscillatorError().ppm, 4);
    });
    it('should lock to a reference and then carry its error, not its own', () => {
        const x = pll({ ppm: 4 }, reference({ ppm: 0.5, driftPpmPerS: 0.1 }));
        assert.equal(x.status().locked, true);
        const s = x.spec(1e9);
        assert.deepEqual([s.frequencyHz, s.ppm, s.driftPpmPerS], [1e9, 0.5, 0.1]);
        near(x.oscillatorError().hz, 500, 1e-9);
    });
    it('should show the reference\'s noise inside the loop bandwidth and its own outside', () => {
        const own = block.PLL_PHASE_NOISE;
        const quiet = pll({ phaseNoise: true }, reference()).spec(1e9).mask;
        // a noisy reference spoils the inside only
        const poor = new block.LocalOscillator({ frequencyHz: 10e6, phaseNoise: true, loType: "dro" });
        const spoilt = pll({ phaseNoise: true }, poor).spec(1e9).mask;
        assert.ok(level(spoilt, 1e3) > level(quiet, 1e3) + 10, "inside the loop the reference shows");
        near(level(spoilt, 1e6), level(own, 1e6), 0.5, "outside the loop: its own");
        near(level(quiet, 1e6), level(own, 1e6), 0.5, "outside, with a good reference");
        // multiplying a 10 MHz reference up to 1 GHz costs 20 log10(100) = 40 dB
        const floor = level(block.OCXO_10MHZ, 1e3) + 40;
        assert.ok(level(quiet, 1e3) >= Math.max(floor, level(own, 1e3)) - 0.5);
    });
    it('should show a quiet reference through an ideal oscillator, and an ideal one with neither', () => {
        const ideal = pll({ phaseNoise: false }, reference({ phaseNoise: false }));
        assert.equal(ideal.spec(1e9).mask, null);
        const onlyRef = pll({ phaseNoise: false }, reference()).spec(1e9).mask;
        assert.ok(onlyRef && level(onlyRef, 1e3) > -150, "the reference's noise still shows inside the loop");
    });
    it('should follow a reference that is itself locked, and lose the lock when the reference is taken away', () => {
        const top = reference({ ppm: 1 }), mid = new block.Pll({ frequencyHz: 100e6, loopBwHz: 1e3 }), end = new block.Pll({ frequencyHz: 1e9, loopBwHz: 1e5 });
        mid.oscillatorInput = top; end.oscillatorInput = mid;
        assert.equal(end.oscillatorError().ppm, 1);
        end.oscillatorInput = null;
        assert.equal(end.status().locked, false);
        assert.equal(end.oscillatorError().ppm, 0);
    });
    it('should scale like any source for a unit at another frequency', () => {
        const x = pll({ phaseNoise: true });
        near(level(x.spec(100e6).mask, 1e4) - level(x.spec(1e9).mask, 1e4), -20, 1e-9);
    });
});

describe("rsl.block mixer with a wired oscillator", () => {
    const tone = () => new block.ToneSource({ fc: 1e9, offset: 0, Fs: 1e6, powerDbm: 0 });
    const frequency = (p) => {
        const x = p.latest(p.count), d = x.data;
        let re = 0, im = 0;
        for (let i = 1; i < x.size; i++) {
            re += d[2 * i] * d[2 * i - 2] + d[2 * i + 1] * d[2 * i - 1];
            im += d[2 * i + 1] * d[2 * i - 2] - d[2 * i] * d[2 * i - 1];
        }
        return Math.atan2(im, re) * p.meta.Fs / (2 * Math.PI);
    };
    const run = (m, total = 1 << 15) => {
        const g = new block.Graph();
        g.add("t", tone()).add("m", m, ["t"]);
        const p = g.probe("m", 1 << 16);
        g.run(total, 4096);
        return p;
    };
    const mixer = (p = {}) => new block.Mixer({ loHz: 5e9, rfLeakDb: 200, loLeakDbm: -200, spurs: false, ...p });

    it('should use the wired oscillator\'s frequency and ignore its own settings', () => {
        const m = mixer({ loHz: 5e9, ppm: 50 });
        m.oscillatorInput = new block.LocalOscillator({ frequencyHz: 3e9, ppm: 0 });
        const centers = m.process([[tone().generate(1024)]], 1024).map(b => b.meta.fc);
        assert.ok(centers.includes(4e9), `the sum is at 1 + 3 GHz: ${centers}`);
        assert.ok(!centers.includes(6e9), "not at the mixer's own 5 GHz");
        assert.equal(m.oscillatorError().hz, 0, "the wired oscillator has no error, whatever the mixer's own setting says");
        assert.equal(m.oscillatorError().ppm, 0);
        near(frequency(run(m)), 0, 20, "no frequency moved");
    });
    it('should move the signal by the wired oscillator\'s error', () => {
        const m = mixer();
        m.oscillatorInput = new block.LocalOscillator({ frequencyHz: 5e9, ppm: 2 });
        near(frequency(run(m)), 10000, 50, "5 GHz at 2 ppm is 10 kHz");
        const own = mixer({ ppm: 2 });
        near(frequency(run(own)), 10000, 50, "the same from its own oscillator");
    });
    it('should go back to its own oscillator when the wire goes', () => {
        const m = mixer({ ppm: 0.002 });
        m.oscillatorInput = new block.LocalOscillator({ frequencyHz: 5e9, ppm: 0.004 });
        m.oscillatorInput = null;
        near(m.oscillatorError().ppm, 0.002, 1e-12);
    });
});
