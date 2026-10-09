// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";

const spec = (s = {}) => ({ frequencyHz: 12e9, ppm: 0, driftPpmPerS: 0, mask: null, spurs: [], seed: 1, ...s });
const read = (o, what, n, chunk = n) => {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i += chunk) out.set(o[what](Math.min(chunk, n - i)), i);
    return out;
};
const near = (a, b, tol, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} is not within ${tol} of ${b}`);
/** power of exp(j phase) within `width` of `f`, against the power at 0 Hz, dB */
function sideband(phase, fs, f, width = 500) {
    const x = ndarray._raw(dt.cf64, [phase.length]);
    phase.forEach((p, i) => { x.data[2 * i] = Math.cos(p); x.data[2 * i + 1] = Math.sin(p); });
    const w = dsp.welch(x, { fs, nperseg: 8192 });
    const power = (c) => w.freq.reduce((s, v, k) => s + (Math.abs(v - c) <= width ? w.psd[k] : 0), 0);
    return 10 * Math.log10(power(f) / power(0));
}

describe("oscillator", () => {
    it("moves by its static error", () => {
        const o = new block.Oscillator(spec({ ppm: 0.5 }), 1e6), p = read(o, "error", 1000);
        near(o.errorHz(), 6000, 1e-9);
        assert.equal(p[0], 0);
        near(p[999], 2 * Math.PI * 6000 * 999e-6, 1e-9);
    });

    it("drifts with the square of the time", () => {
        const o = new block.Oscillator(spec({ frequencyHz: 1e6, driftPpmPerS: 2 }), 1e4), p = read(o, "error", 20000, 77);
        for (const i of [1, 5000, 19999]) near(p[i], Math.PI * 1e6 * 2e-6 * (i / 1e4) ** 2, 1e-9, `sample ${i}`);
    });

    it("keeps its phase when it is retuned", () => {
        const o = new block.Oscillator(spec({ ppm: 0.1 }), 1e6);
        const a = read(o, "error", 1000);
        o.retune(spec({ ppm: -0.2 }));
        const b = read(o, "error", 1000);
        near(b[0] - a[999], 2 * Math.PI * 1200e-6, 1e-9, "the step across the change");
        near(b[999] - b[998], -2 * Math.PI * 2400e-6, 1e-9, "the new slope");
    });

    it("has spurs at their level on both sides", () => {
        const o = new block.Oscillator(spec({ spurs: [{ offsetHz: 10e3, dbc: -40 }] }), 1e6), p = read(o, "noise", 2 ** 18, 1000);
        for (const f of [10e3, -10e3]) near(sideband(p, 1e6, f), -40, 0.5, `${f}`);
    });

    it("gives the same phase in any chunks, and again after a reset", () => {
        const s = spec({ ppm: 0.1, driftPpmPerS: 0.01, mask: block.DRO_PHASE_NOISE, spurs: [{ offsetHz: 3e3, dbc: -50 }] });
        const o = new block.Oscillator(s, 1e6), noise = read(o, "noise", 20000), error = read(o, "error", 20000);
        o.reset();
        assert.deepEqual(read(o, "noise", 20000, 333), noise);
        assert.deepEqual(read(o, "error", 20000, 333), error);
    });

    it("states the density of its noise and spurs", () => {
        const fs = 1e6, bins = 1024, spur = { offsetHz: 100e3, dbc: -30 };
        const quiet = new block.Oscillator(spec({ spurs: [spur] }), fs).density(bins);
        near(quiet.reduce((a, b) => a + b, 0) * fs / bins, (2 * 10 ** (-30 / 20)) ** 2 / 2, 1e-9);
        const o = new block.Oscillator(spec({ mask: block.PLL_PHASE_NOISE }), fs);
        assert.deepEqual(o.density(bins), block.phaseNoiseDensity(block.PLL_PHASE_NOISE, fs, bins));
        assert.ok(new block.Oscillator(spec(), fs).density(bins).every((v) => v === 0));
    });

    it("runs through a drift that leaves the window", () => {
        const o = new block.Oscillator(spec({ driftPpmPerS: 1 }), 1e4);
        assert.ok(read(o, "error", 20000).every(Number.isFinite));
    });

    it("reads its settings the same way in every unit", () => {
        const names = block.oscillatorParams({ phaseNoise: false }).map((p) => p.name);
        assert.deepEqual(names, ["ppm", "driftPpmPerS", "phaseNoise", "loType", "spurHz", "spurDbc"]);
        const params = Object.fromEntries(block.oscillatorParams({ phaseNoise: true }).map((p) => [p.name, p.default]));
        const of = (p, o = {}) => block.oscillatorSpec({ ...params, ...p }, 12e9, { seed: 7, ...o });
        assert.deepEqual(of({}).mask, block.PLL_PHASE_NOISE);
        assert.deepEqual(of({ loType: "dro" }).mask, block.DRO_PHASE_NOISE);
        assert.equal(of({ phaseNoise: false }).mask, null);
        assert.deepEqual(of({}).spurs, []);
        assert.deepEqual(of({ spurHz: 1e4, spurDbc: -45 }).spurs, [{ offsetHz: 1e4, dbc: -45 }]);
        assert.deepEqual([of({ ppm: 2 }).ppm, of({}).seed, of({}).frequencyHz], [2, 7, 12e9]);
        const locked = { state: "holdover", ppm: 0.5, muted: false };
        assert.equal(of({ ppm: 2 }, { ref: locked }).ppm, 2.5);
        assert.equal(of({}, { ref: { ...locked, ppm: block.NEGLIGIBLE_PPM / 2 } }).ppm, 0);
        // a quiet oscillator locked to a noisy reference shows the reference close in
        const floored = of({}, { ref: locked, refNoiseDb: 60, refLoopHz: 1e3 }).mask;
        assert.ok(block.maskLinear(floored, 100) > 10 * block.maskLinear(block.PLL_PHASE_NOISE, 100));
        assert.deepEqual(of({}, { ref: { state: "no-reference", ppm: 2, muted: false } }).mask, block.PLL_PHASE_NOISE);
        const own = [[10, -60], [1e5, -100]];
        assert.deepEqual(of({}, { pll: own }).mask, own);
    });
});

describe("oscillator cost", () => {
    it("states a density without making any noise", () => {
        const s = { frequencyHz: 1e9, ppm: 0, driftPpmPerS: 0, mask: block.PLL_PHASE_NOISE, spurs: [], seed: 1 };
        const time = (f) => {
            const start = performance.now();
            for (let i = 0; i < 50; i++) f();
            return performance.now() - start;
        };
        // against the density alone, so that a busy machine slows both: a noise generator would cost ten times as much
        time(() => block.phaseNoiseDensity(s.mask, 56e6, 512));
        const alone = time(() => block.phaseNoiseDensity(s.mask, 56e6, 512));
        const through = time(() => new block.Oscillator(s, 56e6).density(512));
        assert.ok(through < 3 * alone + 50, `${through.toFixed(0)} ms for 50 spectra, ${alone.toFixed(0)} ms for the densities`);
    });
});
