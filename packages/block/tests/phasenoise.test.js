// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as block from "../dist/rsl.block.esm.js";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";

const dB = (x) => 10 * Math.log10(x);
const generate = (mask, seed, fs, n, chunk = n) => {
    const g = new block.PhaseNoise(mask, seed, fs), out = new Float64Array(n);
    for (let i = 0; i < n; i += chunk) out.set(g.generate(Math.min(chunk, n - i)), i);
    return out;
};
const wrap = (x) => { const a = ndarray._raw(dt.f64, [x.length]); a.data.set(x); return a; };

/**
 * Compares the two-sided density of a record with `want(f)` in bands of ratio 1.25 from `from` to `to`, each estimated
 * with the shortest segment that puts at least 3 bins, 6 or more away from 0 Hz, in it. Returns the errors in dB of the
 * bands that hold at least 300 independent estimates.
 */
function bandErrors(x, fs, want, from, to) {
    const estimates = [];
    for (const n of [2 ** 8, 2 ** 10, 2 ** 12, 2 ** 14, 2 ** 16, 2 ** 18, 2 ** 20]) {
        if (n > x.length / 8) break;
        const w = dsp.welch(wrap(x), { fs, nperseg: n });
        estimates.push({ n, w, segments: Math.floor(x.length / (n / 2)) - 1 });
    }
    const out = [];
    for (let lo = from; lo * 1.25 <= to; lo *= 1.25) {
        for (const { n, w, segments } of estimates) {
            const df = fs / n, first = Math.ceil(lo / df), last = Math.ceil(lo * 1.25 / df) - 1, bins = last - first + 1;
            if (first < 6 || bins < 3) continue;
            if (bins * segments < 300) continue;
            let got = 0, target = 0;
            for (let k = first; k <= last; k++) { got += w.psd[n / 2 + k]; target += want(k * df); }
            out.push({ f: lo, error: dB(got / target) });
            break;
        }
    }
    return out;
}
const worst = (e) => e.reduce((a, b) => (Math.abs(b.error) > Math.abs(a.error) ? b : a));

describe("phase noise", () => {
    for (const [name, mask] of [["PLL", block.PLL_PHASE_NOISE], ["DRO", block.DRO_PHASE_NOISE]]) {
        for (const [fs, n] of [[1e6, 2 ** 22], [56e6, 2 ** 23], [1e9, 2 ** 23]]) {
            it(`follows the ${name} mask within 1 dB at ${fs / 1e6} MHz${fs > 1e6 ? " [slow]" : ""}`, () => {
                const x = generate(mask, 3, fs, n, 2 ** 18);
                const e = bandErrors(x, fs, (f) => block.maskLinear(mask, f), Math.max(mask[0][0], 20 * fs / n), 0.4 * fs);
                assert.ok(e.length >= 10, `${e.length} bands`);
                const w = worst(e);
                assert.ok(Math.abs(w.error) < 1, `${w.error.toFixed(2)} dB at ${w.f.toFixed(0)} Hz (from ${e[0].f.toFixed(0)} Hz)`);
            });
        }
    }

    it("does not depend on chunk size, and repeats after a reset", () => {
        const n = 2 ** 16, whole = generate(block.PLL_PHASE_NOISE, 5, 4e6, n);
        for (const chunk of [1, 7, 4096]) assert.deepEqual(generate(block.PLL_PHASE_NOISE, 5, 4e6, n, chunk), whole, `chunks of ${chunk}`);
        const g = new block.PhaseNoise(block.PLL_PHASE_NOISE, 5, 4e6);
        g.generate(1000); g.reset();
        assert.deepEqual(g.generate(n), whole);
    });

    // averages over blocks of 25 us: what both rates share lies far below 20 kHz
    const slow = (x, fs) => { const k = fs * 25e-6; return Float64Array.from({ length: Math.floor(x.length / k) }, (_, i) => x.subarray(i * k, (i + 1) * k).reduce((a, b) => a + b, 0) / k); };
    const rms = (x) => Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length);

    it("is the same oscillator at different sample rates", () => {
        const a = slow(generate(block.DRO_PHASE_NOISE, 9, 1e6, 2 ** 20), 1e6);
        const b = slow(generate(block.DRO_PHASE_NOISE, 9, 4e6, 2 ** 22), 4e6);
        const n = Math.min(a.length, b.length), diff = Float64Array.from({ length: n }, (_, i) => a[i] - b[i]);
        assert.ok(rms(diff) < 0.1 * Math.min(rms(a), rms(b)), `${rms(diff)} against ${rms(a)}`);
    });

    it("is another oscillator with another seed", () => {
        const sum = [0, 0, 0];
        // the phase wanders slowly, so one record holds few independent values: average over several pairs
        for (let s = 0; s < 40; s++) {
            const a = generate(block.DRO_PHASE_NOISE, 100 + s, 1e6, 2 ** 15), b = generate(block.DRO_PHASE_NOISE, 500 + s, 1e6, 2 ** 15);
            for (let i = 0; i < a.length; i++) { sum[0] += a[i] * b[i]; sum[1] += a[i] * a[i]; sum[2] += b[i] * b[i]; }
        }
        assert.ok(Math.abs(sum[0]) / Math.sqrt(sum[1] * sum[2]) < 0.2);
    });

    it("is stationary from the first sample", () => {
        let first = 0, late = 0;
        for (let s = 1; s <= 200; s++) {
            const x = generate(block.DRO_PHASE_NOISE, s, 1e6, 2 ** 14);
            first += x[0] ** 2; late += x[x.length - 1] ** 2;
        }
        assert.ok(Math.abs(first / late - 1) < 0.3, `${first / late}`);
    });

    it("gives nothing wrong at a sample rate below the mask", () => {
        assert.ok(generate(block.PLL_PHASE_NOISE, 1, 50, 100).every(Number.isFinite));
        assert.ok(block.phaseNoiseDensity(block.PLL_PHASE_NOISE, 50, 64).every(Number.isFinite));
    });

    it("has the density the spectrum path is told", () => {
        const fs = 56e6, bins = 1024, x = generate(block.PLL_PHASE_NOISE, 4, fs, 2 ** 22, 2 ** 18);
        const d = block.phaseNoiseDensity(block.PLL_PHASE_NOISE, fs, bins), w = dsp.welch(wrap(x), { fs, nperseg: bins });
        // the bins away from 0 Hz, in groups; and the total variance, most of which lies in the middle bin
        for (let k = 4; k + 16 <= bins / 2; k += 16) {
            let got = 0, want = 0;
            for (let j = k; j < k + 16; j++) { got += w.psd[bins / 2 + j]; want += d[bins / 2 + j]; }
            assert.ok(Math.abs(dB(got / want)) < 1, `${dB(got / want).toFixed(2)} dB at bin ${k}`);
        }
        const variance = d.reduce((a, b) => a + b, 0) * fs / bins, measured = x.reduce((a, b) => a + b * b, 0) / x.length;
        assert.ok(Math.abs(measured / variance - 1) < 0.2, `${measured} against ${variance}`);
    });
});
