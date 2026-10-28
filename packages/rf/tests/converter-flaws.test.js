// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import * as rf from "@rsl/rf";

const Fs = 1e6, N = 1 << 16, FULL = 0, BITS = 12;
/** a frequency in the middle of bin k of the 4096-point spectra below, so that a Hann window leaks only into its neighbours */
const bin = (k) => k * Fs / 4096;
const db = (x) => 10 * Math.log10(x);
const near = (a, b, tol, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`);
const within = (a, b, factor, what = "") => assert.ok(a / b < factor && b / a < factor, `${what}: ${a} against ${b}`);
/** amplitude of a full-scale real sine for FULL dBm, volts */
const A = Math.sqrt(2 * 10 ** ((FULL - 30) / 10));

/** a tone about `rel` of full scale, at `f0` Hz, through an ADC at Fs; the samples and the spectrum path's band */
function adc(params, { rel = 0.9, f0 = bin(50), fs = Fs, n = N, chunk = 4096 } = {}) {
    const power = FULL + 20 * Math.log10(rel);
    const tone = () => new block.ToneSource({ fc: 0, offset: f0, Fs: fs, powerDbm: power });
    const unit = () => new rf.Adc({ sampleRateHz: fs, bits: BITS, fullScaleDbm: FULL, seed: 7, ...params });
    const g = new block.Graph();
    g.add("t", tone()).add("a", unit(), ["t"]);
    const p = g.probe("a", 2 * n);
    g.run(n, chunk);
    const scene = new block.Graph().add("t", tone()).add("a", unit(), ["t"]).spectrum(1024).get("a");
    const raw = p.latest(n).data;      // (the probe keeps real samples as complex ones with nothing in Q)
    return { samples: Array.from({ length: n }, (_, i) => raw[2 * i]), band: scene[0], f0 };
}
/** power in a stretch of a real sample record's spectrum, W: [from, to) in Hz */
function bandPower(x, fs, from, to, hole) {
    const c = ndarray._raw(dt.cf64, [x.length]);
    x.forEach((v, i) => { c.data[2 * i] = v; });
    const w = dsp.welch(c, { fs, nperseg: 4096 }), df = fs / 4096;
    let s = 0;
    w.freq.forEach((f, k) => { const a = Math.abs(f); if (a >= from && a < to && !(hole && Math.abs(a - hole) < 6 * df)) s += w.psd[k] * df; });
    return s;
}
/** the same on the spectrum path's band (the real band holds both sides) */
function bandPsd(b, from, to, parts = ["noise", "distortion"], hole) {
    const n = b.signal.length, df = b.meta.Fs / n;
    let s = 0;
    for (let k = 0; k < n; k++) {
        const a = Math.abs(block.binFreq(b, k));
        if (a >= from && a < to && !(hole && Math.abs(a - hole) < 4 * df)) for (const p of parts) s += b[p][k] * df;
    }
    return s;
}
const floor = (r, from = 0, to = Fs / 2) => bandPower(r.samples, Fs, from, to, r.f0);
const spec = (r, from = 0, to = Fs / 2, parts) => bandPsd(r.band, from, to, parts, r.f0);
const lsb = 2 * A / 2 ** BITS;
const q = lsb * lsb / 12;       // quantization noise power per rail, W

describe("rsl.rf converters: noise and quantization", () => {
    it('should change nothing by default', () => {
        const r = adc({});
        within(floor(r), q * 1, 1.15, "the quantization floor");
        assert.equal(r.band.meta.tags.approx, undefined);
    });
    it('should add the input noise of a number of LSB, in samples and on the spectrum', () => {
        const r = adc({ noiseLsb: 2 }), want = q + (2 * lsb) ** 2;
        within(floor(r), want, 1.15, "samples");
        within(spec(r), want, 1.05, "spectrum");
    });
    it('should take dither of three kinds, each adding the power it should unless it is subtracted again', () => {
        for (const [kind, extra] of [["rectangular", 1], ["triangular", 2], ["shaped", 2]]) {
            const r = adc({ dither: kind });
            within(floor(r), q * (1 + extra), 1.2, `${kind} in samples`);
            within(spec(r), q * (1 + extra), 1.1, `${kind} on the spectrum`);
        }
        const subtracted = adc({ dither: "triangular", ditherSubtractive: true });
        within(floor(subtracted), q, 1.2, "taken out again");
        within(spec(subtracted), q, 1.1, "taken out again on the spectrum");
    });
    it('should push shaped dither to the high frequencies', () => {
        const r = adc({ dither: "shaped" });
        assert.ok(floor(r, Fs * 0.4, Fs / 2) > 8 * floor(r, 0, Fs * 0.05), "much more at the top than at the bottom");
    });
    it('should decorrelate the error of a signal a few steps big: spurs without dither, a flat floor with', () => {
        const small = { rel: 3.3 / 2 ** (BITS - 1), f0: bin(18) };
        const peak = (r) => {
            const c = ndarray._raw(dt.cf64, [N]);
            r.samples.forEach((v, i) => { c.data[2 * i] = v; });
            const w = dsp.welch(c, { fs: Fs, nperseg: 4096 });
            const df = Fs / 4096, bins = Array.from(w.freq, (f, k) => [Math.abs(f), w.psd[k]]).filter(([f]) => Math.abs(f - r.f0) > 4 * df && f > 0);
            const mean = bins.reduce((s, [, v]) => s + v, 0) / bins.length;
            return db(Math.max(...bins.map(([, v]) => v)) / mean);
        };
        const plain = peak(adc({ bits: BITS }, small)), dithered = peak(adc({ dither: "triangular" }, small));
        assert.ok(plain > dithered + 6, `spur ${plain} dB over the floor without dither, ${dithered} dB with`);
        assert.match(String(adc({}, small).band.meta.tags.approx), /correlated/);
    });
    it('should be a 1-bit converter if asked', () => {
        const r = adc({ bits: 1 });
        assert.ok(new Set(r.samples.map(v => Math.round(v * 1e6))).size <= 2);
    });
});

describe("rsl.rf converters: static error", () => {
    it('should show an S-shaped integral error as odd harmonics, and the same power on the spectrum', () => {
        const plain = adc({}), r = adc({ inlLsb: 4 });
        const third = (x) => bandPower(x, Fs, 3 * bin(50) - 400, 3 * bin(50) + 400);
        assert.ok(third(r.samples) > 30 * third(plain.samples), "a third harmonic that was not there");
        const extra = floor(r) - floor(plain);
        assert.ok(extra > 0);
        within(spec(r, 0, Fs / 2, ["noise", "distortion"]) - spec(plain, 0, Fs / 2, ["noise", "distortion"]), extra, 3, "the error's power");
        assert.ok(spec(r, 0, Fs / 2, ["distortion"]) > 5 * spec(plain, 0, Fs / 2, ["distortion"]), "as distortion on the spectrum");
    });
    it('should show random code widths as a running error, from the seed, and the same each run', () => {
        const a = adc({ dnlLsb: 0.2 }), b = adc({ dnlLsb: 0.2 }), c = adc({ dnlLsb: 0.2, seed: 9 });
        assert.deepEqual(a.samples, b.samples);
        assert.notDeepEqual(a.samples, c.samples);
        assert.ok(floor(a) > 1.5 * floor(adc({})));
        assert.throws(() => adc({ dnlLsb: 0.2, bits: 20 }), /16 bits/);
    });
});

describe("rsl.rf converters: noise shaping and delta-sigma", () => {
    it('should shape quantization noise by (1 - z^-1)^L, in samples and on the spectrum', () => {
        const r = adc({ noiseShaping: 2 }), plain = adc({});
        const low = floor(r, 0, Fs / 32), top = floor(r, 0.4 * Fs, Fs / 2);
        assert.ok(low < floor(plain, 0, Fs / 32) / 30, `in band ${low} against ${floor(plain, 0, Fs / 32)}`);
        assert.ok(top > 8 * floor(plain, 0.4 * Fs, Fs / 2), "and more at the top");
        within(spec(r, 0, Fs / 32), low, 2.5, "in band, on the spectrum");
        within(spec(r, 0.4 * Fs, Fs / 2), top, 1.4, "at the top, on the spectrum");
    });
    it('should oversample: the same converter at a higher rate has less noise in the band of interest', () => {
        const slow = adc({}, { fs: 1e6, f0: 12345.6 }), fast = adc({}, { fs: 8e6, n: 1 << 18, f0: 12345.6 });
        const lo = 1e5, hi = 2e5;
        const inBand = (r, fs) => bandPower(r.samples, fs, lo, hi);
        within(inBand(slow, 1e6) / inBand(fast, 8e6), 8, 1.3, "9 dB for eight times the rate");
        const spectrum = (r) => bandPsd(r.band, lo, hi, ["noise", "distortion"]);
        within(spectrum(slow) / spectrum(fast), 8, 1.3, "the same on the spectrum path");
    });
    it('should run a delta-sigma loop of order 2 with one bit and keep the signal in band over its noise', () => {
        const fs = 16e6, f0 = 20e3;
        const r = adc({ bits: 1, noiseShaping: 2, shapingLoop: "delta-sigma" }, { fs, f0, rel: 0.4, n: 1 << 18 });
        const signal = bandPower(r.samples, fs, f0 - 700, f0 + 700);
        const noise = bandPower(r.samples, fs, 0, 125e3, f0);
        assert.ok(db(signal / noise) > 45, `${db(signal / noise)} dB in a 125 kHz band at 64 times oversampling`);
        assert.ok(bandPower(r.samples, fs, 3e6, 4e6) > 100 * noise * (1e6 / 125e3), "and the noise is at the top");
        assert.match(String(r.band.meta.tags.approx), /delta-sigma/);
        assert.throws(() => adc({ bits: 1, noiseShaping: 3, shapingLoop: "delta-sigma" }), /order 1 or 2/);
    });
});

describe("rsl.rf time-interleaved ADC", () => {
    const M = 4, image = (f0) => Fs / M - f0;
    const at = (r, f) => bandPower(r.samples, Fs, f - 300, f + 300);
    it('should put the images of a gain mismatch at multiples of Fs/M, and the spectrum path should find them', () => {
        const r = adc({ interleave: M, tiGainPct: 1 }), plain = adc({});
        const f = [image(r.f0), Fs / M + r.f0, Fs / 2 - r.f0 + 0];
        assert.ok(at(r, f[0]) + at(r, f[1]) > 100 * (at(plain, f[0]) + at(plain, f[1])), "images that were not there");
        const total = (x) => at(x, f[0]) + at(x, f[1]);
        const onSpectrum = (b) => bandPsd(b, f[0] - 500, f[0] + 500, ["distortion"]) + bandPsd(b, f[1] - 500, f[1] + 500, ["distortion"]);
        within(onSpectrum(r.band), total(r), 3, "image power");
    });
    it('should put the offsets of the channels at multiples of Fs/M', () => {
        const r = adc({ interleave: M, tiOffsetLsb: 3 }), plain = adc({});
        assert.ok(at(r, Fs / M) + at(r, Fs / 2) > 50 * (at(plain, Fs / M) + at(plain, Fs / 2)));
    });
    it('should show timing skew as images that grow with frequency', () => {
        const low = adc({ interleave: M, tiSkewPs: 2000 }, { f0: bin(82) }), high = adc({ interleave: M, tiSkewPs: 2000 }, { f0: bin(819) });
        const img = (r) => at(r, Fs / M - r.f0) + at(r, Fs / M + r.f0);
        assert.ok(img(high) > 40 * img(low), `${db(img(high) / img(low))} dB for ten times the frequency (20 dB)`);
    });
    it('should take the mismatch down by what calibration removes', () => {
        const raw = adc({ interleave: M, tiGainPct: 1 }), fixed = adc({ interleave: M, tiGainPct: 1, tiCalibrate: true, tiCalibrationDb: 30 });
        const img = (r) => at(r, image(r.f0)) + at(r, Fs / M + r.f0);
        near(db(img(raw) / img(fixed)), 30, 6, "dB");
        const s = (r) => bandPsd(r.band, image(r.f0) - 500, image(r.f0) + 500, ["distortion"]);
        assert.ok(s(raw.band ? raw : raw) > 100 * s(fixed), "on the spectrum too");
    });
    it('should give the same samples whatever the chunk size', () => {
        const p = { interleave: M, tiGainPct: 1, tiSkewPs: 500, tiOffsetLsb: 1, dither: "triangular", noiseShaping: 1, noiseLsb: 0.5, gainRanging: true };
        assert.deepEqual(adc(p, { chunk: 1000, n: 1 << 14, rel: 1.4 }).samples, adc(p, { chunk: 4096, n: 1 << 14, rel: 1.4 }).samples);
    });
});

describe("rsl.rf gain ranging", () => {
    it('should keep a signal above full scale from clipping, and lift the noise by the attenuation', () => {
        const hot = { rel: 1.8 }, off = adc({}, hot), on = adc({ gainRanging: true, rangeStepDb: 6 }, hot);
        const peak = (r) => Math.max(...r.samples.map(Math.abs));
        assert.ok(peak(off) <= A * 1.001, "clipped");
        assert.ok(peak(on) > 1.5 * A, `${peak(on) / A} of full scale after the gain is given back`);
        const bad = (r) => bandPower(r.samples, Fs, 3 * bin(50) - 400, 3 * bin(50) + 400) + bandPower(r.samples, Fs, 5 * bin(50) - 400, 5 * bin(50) + 400);
        assert.ok(bad(off) > 100 * bad(on), "the clipping's harmonics are gone");
        assert.ok(floor(on) > 2 * floor(adc({}, { rel: 0.9 })), "at the cost of noise");
    });
    it('should give the range back after a quiet spell, and not before', () => {
        const a = new rf.Adc({ sampleRateHz: Fs, bits: BITS, fullScaleDbm: FULL, gainRanging: true, rangeStepDb: 6, rangeReleaseSamples: 500 });
        const run = (x) => {
            const d = ndarray._raw(dt.cf32, [x.length]);
            x.forEach((v, i) => { d.data[2 * i] = v; });
            return Array.from(a.process([[{ data: d, meta: block.makeMeta({ Fs, fc: 0 }) }]])[0].data.data);
        };
        run(Float64Array.from({ length: 100 }, () => 2 * A));       // 6.02 dB over: two steps of 6 dB
        const slow = Float64Array.from({ length: 2400 }, (_, i) => 0.1 * A * Math.sin(2 * Math.PI * i / 2400));
        const out = run(slow);
        // the smallest step between different outputs is the converter's step at that range
        const smallest = (x) => Math.min(...x.slice(1).map((v, i) => Math.abs(v - x[i])).filter(d => d > 1e-12));
        near(smallest(out.slice(0, 300)) / lsb, 4, 0.2, "coarse while the range is held (two steps down: 4 LSB)");
        near(smallest(out.slice(1500)) / lsb, 1, 0.05, "fine again after it is given back");
    });
    it('should be tagged as taken from the signal on the spectrum, and clip nothing', () => {
        const r = adc({ gainRanging: true }, { rel: 1.8 });
        assert.match(String(r.band.meta.tags.approx), /gain ranging/);
        assert.ok(bandPsd(r.band, 0, Fs / 2, ["distortion"]) < 1e-3 * bandPsd(adc({}, { rel: 1.8 }).band, 0, Fs / 2, ["distortion"]));
    });
});

describe("rsl.rf DAC flaws and remedies", () => {
    // (not in the middle of a bin: a tone that repeats exactly turns the quantization error into a comb of lines)
    const f0 = 12345.6;
    /** an I/Q DAC fed a tone about `rel` of full scale */
    function dac(params, { rel = 0.9, n = N, chunk = 4096, f = f0 } = {}) {
        const power = FULL + 20 * Math.log10(rel);
        const unit = () => new rf.Dac({ bits: 10, fullScaleDbm: FULL, zoh: false, images: 0, seed: 7, ...params });
        const tone = () => new block.ToneSource({ fc: 1e9, offset: f, Fs, powerDbm: power - 3 });
        const g = new block.Graph();
        g.add("t", tone()).add("d", unit(), ["t"]);
        const p = g.probe("d", 2 * n);
        g.run(n, chunk);
        const band = new block.Graph().add("t", tone()).add("d", unit(), ["t"]).spectrum(1024).get("d")[0];
        const x = p.latest(n).data, re = new Float64Array(n);
        for (let i = 0; i < n; i++) re[i] = x[2 * i];
        return { samples: re, band, f0: f };
    }
    const spurs = (r, from = 0, to = Fs / 2) => {
        const c = ndarray._raw(dt.cf64, [N]);
        r.samples.forEach((v, i) => { c.data[2 * i] = v; });
        const w = dsp.welch(c, { fs: Fs, nperseg: 4096 }), df = Fs / 4096;
        const noise = [], tone = r.f0;
        w.freq.forEach((f, k) => { const a = Math.abs(f); if (a >= Math.max(from, 2e3) && a < to && Math.abs(a - tone) > 30 * df) noise.push(w.psd[k]); });   // (the d.c. a mismatch leaves is not a spur)
        return db(Math.max(...noise) / (noise.reduce((s, v) => s + v, 0) / noise.length));
    };
    const inBand = (r, to) => {
        const c = ndarray._raw(dt.cf64, [N]);
        r.samples.forEach((v, i) => { c.data[2 * i] = v; });
        const w = dsp.welch(c, { fs: Fs, nperseg: 4096 }), df = Fs / 4096;
        let s = 0;
        w.freq.forEach((f, k) => { if (Math.abs(f) >= 2e3 && Math.abs(f) < to && Math.abs(Math.abs(f) - r.f0) > 30 * df) s += w.psd[k] * df; });
        return s;
    };

    it('should leave a DAC alone by default', () => {
        const r = dac({});
        assert.equal(r.band.meta.tags.approx, undefined);
    });
    it('should bend the transfer curve with element mismatch, and let predistortion measure it out', () => {
        const bent = dac({ elementMismatchPct: 10 }), fixed = dac({ elementMismatchPct: 10, dpd: true }), ideal = dac({});
        assert.ok(inBand(bent, Fs / 2) > 1.5 * inBand(ideal, Fs / 2), "the mismatch makes error");
        assert.ok(inBand(fixed, Fs / 2) < inBand(bent, Fs / 2) / 4, "predistortion takes most of it out");
    });
    it('should turn the mismatch into noise with dynamic element matching, shaped if the matching is data-weighted', () => {
        const none = dac({ elementMismatchPct: 3 }), random = dac({ elementMismatchPct: 3, dem: "random" }), dwa = dac({ elementMismatchPct: 3, dem: "data-weighted" });
        assert.ok(spurs(random) < spurs(none) - 6, `${spurs(random)} dB peak over the floor, against ${spurs(none)} without it`);
        assert.ok(inBand(dwa, Fs / 32) < inBand(random, Fs / 32) / 3, "data-weighted matching moves the noise out of the low band");
        assert.match(String(random.band.meta.tags.approx), /element-matching/);
    });
    it('should flatten the hold\'s droop with the inverse-sinc equalizer', () => {
        const droop = (extra) => {
            const gain = (f) => {
                const unit = new rf.Dac({ bits: 16, fullScaleDbm: FULL, zoh: true, images: 0, seed: 1, ...extra });
                const g = new block.Graph();
                g.add("t", new block.ToneSource({ fc: 1e9, offset: f, Fs, powerDbm: -10 })).add("d", unit, ["t"]);
                const p = g.probe("d", N); g.run(N, 4096);
                const x = p.latest(N / 2).data;
                let s = 0;
                for (let i = 0; i < x.length / 2; i++) s += x[2 * i] ** 2 + x[2 * i + 1] ** 2;
                return db(s / (x.length / 2));
            };
            return gain(0.4 * Fs) - gain(0.02 * Fs);
        };
        near(droop({}), 20 * Math.log10(Math.abs(Math.sin(Math.PI * 0.4) / (Math.PI * 0.4)) / Math.abs(Math.sin(Math.PI * 0.02) / (Math.PI * 0.02))), 0.3, "the hold's droop");
        near(droop({ inverseSinc: true }), 0, 0.6, "with the equalizer");
    });
    it('should put the output of a mix-mode DAC in the second Nyquist zone', () => {
        const frame = (f) => ({ data: Float32Array.from({ length: 4096 }, (_, i) => 0.1 * Math.sin(2 * Math.PI * f * i / Fs)), meta: block.makeMeta({ Fs, fc: 0, domain: "real-if" }) });
        const powers = (mode) => {
            const unit = new rf.Dac({ bits: 16, fullScaleDbm: 10, zoh: true, images: 1, mode, seed: 1 });
            const f = frame(0.3 * Fs), a = ndarray._raw(dt.f32, [4096]);
            a.data.set(f.data);
            const out = unit.process1({ data: a, meta: f.meta });
            const p = (x) => { let s = 0; const d = x.data.data; for (let i = 0; i < d.length; i++) s += d[i] ** 2; return s / (x.data.dtype.complex ? 1 : 1); };
            return [p(out[0]), p(out[1])];
        };
        const [mainN, imageN] = powers("normal"), [mainM, imageM] = powers("mix");
        assert.ok(imageN < mainN, "a plain hold: the image is weaker");
        assert.ok(imageM > mainM, "mix mode: the image in the second zone is the stronger");
        assert.throws(() => new rf.Dac({ mode: "mix" }).process1({ data: ndarray._raw(dt.cf32, [16]), meta: block.makeMeta({ Fs, fc: 1e9 }) }), /real IF/);
    });
    it('should give the same samples whatever the chunk size', () => {
        const p = { elementMismatchPct: 2, dem: "random", dither: "triangular", noiseShaping: 1, noiseLsb: 0.3, dnlLsb: 0.1, inverseSinc: true, zoh: true };
        assert.deepEqual(Array.from(dac(p, { chunk: 1000, n: 1 << 14 }).samples), Array.from(dac(p, { chunk: 4096, n: 1 << 14 }).samples));
    });
});

describe("rsl.rf crest factor reduction", () => {
    /** noise that fills a 2 MHz channel of an 8 MHz window: a crest factor of about 10 dB */
    const sig = (n = 1 << 14) => {
        const rng = new dsp.RNG(5), raw = ndarray._raw(dt.cf32, [n]);
        for (let i = 0; i < 2 * n; i++) raw.data[i] = 0.01 * rng.normal();
        const h = dsp.firFromResponse(63, fn => (Math.abs(fn) * 8e6 <= 1e6 ? 1 : 0)), taps = new Float64Array(63);
        for (let i = 0; i < 63; i++) taps[i] = h.data[2 * i];
        return { data: new dsp.FIR(taps).process(raw).astype("cf32"), meta: block.makeMeta({ Fs: 8e6, fc: 1e9 }) };
    };
    const mean = (x) => { let m = 0; for (let i = 0; i < x.size; i++) m += x.data[2 * i] ** 2 + x.data[2 * i + 1] ** 2; return m / x.size; };
    const papr = (x) => { let peak = 0; for (let i = 0; i < x.size; i++) peak = Math.max(peak, x.data[2 * i] ** 2 + x.data[2 * i + 1] ** 2); return db(peak / mean(x)); };
    const limit = (input, over) => db(mean(input.data)) + 30 + over;
    it('should bring the peaks down and keep the power in the channel', () => {
        const input = sig(), unit = new rf.CrestFactorReduction({ peakDbm: limit(input, 4), iterations: 3, bandwidthHz: 3e6 });
        const out = unit.process1(input);
        assert.ok(papr(out.data) < papr(input.data) - 1.5, `${papr(input.data)} dB to ${papr(out.data)} dB`);
        near(out.meta.delay, 3 * 62 / 2 / 8e6, 1e-12, "delay");
    });
    it('should agree on the spectrum: less power and error added in the channel, as a tagged estimate', () => {
        const n = 1024, b = block.addNoise(block.emptyBand(block.makeMeta({ Fs: 8e6, fc: 1e9 }), n), 2e-4 / 8e6);
        b.signal.set(b.noise); b.noise.fill(0);
        const unit = new rf.CrestFactorReduction({ peakDbm: db(2e-4 * 2) + 30, bandwidthHz: 2e6, iterations: 2 });
        const out = unit.psd1(b);
        assert.ok(block.psdPower(out) < block.psdPower(b));
        assert.ok(block.psdPower(out, "distortion") > 0, "some error");
        assert.match(String(out.meta.tags.approx), /clip/);
        // far outside the channel the clipping's regrowth is filtered away
        const far = out.distortion[8] / (out.distortion[n / 2] + 1e-300);
        assert.ok(far < 0.01, `${far}`);
    });
    it('should give the same samples whatever the chunk size', () => {
        const run = (chunk) => {
            const unit = new rf.CrestFactorReduction({ peakDbm: -12, bandwidthHz: 2e6 }), input = sig(8192), out = [];
            for (let i = 0; i < 8192; i += chunk) {
                const part = ndarray._raw(dt.cf32, [chunk]);
                part.data.set(input.data.data.subarray(2 * i, 2 * (i + chunk)));
                out.push(...unit.process1({ data: part, meta: input.meta }).data.data);
            }
            return out;
        };
        assert.deepEqual(run(1024), run(2048));
    });
});
