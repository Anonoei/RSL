// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Regressions for faults in the RF models. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import * as rf from "@rsl/rf";
import { agree } from "./helpers.js";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);

const db = (x) => 10 * Math.log10(x);
const dbm = (f) => db(f.data.data.reduce((s, v) => s + v * v, 0) / f.data.size) + 30;

/** run `chunks` and return the concatenated data of each output band of node "x" */
function bands(build, chunks) {
    const g = new block.Graph(), out = [];
    build(g);
    for (const n of chunks) { g.step(n); g.output("x").forEach((f, i) => (out[i] ??= []).push(...f.data.data)); }
    return out;
}
function sameInChunks(build, extra = 0) {
    const a = bands(build, [4000]), b = bands(build, [700, 1300, 2000]);
    assert.equal(b.length, a.length);
    a.forEach((x, i) => {
        const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
        x.forEach((v, j) => { if (Math.abs(v - b[i][j]) > 1e-4 * peak + extra) assert.fail(`band ${i} differs at ${j}: ${v} vs ${b[i][j]}`); });
    });
}
const twoBands = (make, gainDb = 0) => (g) => {
    g.add("a", new block.ModSource({ symbolRate: 1e6, fc: 1e9, seed: 1 }));
    g.add("b", new block.ModSource({ symbolRate: 1e6, fc: 1.1e9, seed: 2 }));
    g.add("s", new block.Sum(), ["a", "b"]);
    g.add("q", new block.Gain({ gainDb }), ["s"]);
    g.add("x", make(), ["q"]);
};
const hot = { physTempK: 1e12, seed: 3 };

describe("chunk size does not matter with several bands", () => {
    const direct = () => new rf.Atmosphere({ noiseMode: "direct", scintillationDb: 1, mediumTempK: 1e6, seed: 3 });
    const cases = {
        "thermal noise": () => new rf.ThermalNoise({ tempK: 1e12, seed: 3 }),
        "attenuator": () => new rf.Attenuator(hot),
        "cable": () => new rf.Cable(hot),
        "splitter": () => new rf.Splitter(hot),
        "AWGN": () => new block.Awgn({ noiseDbm: 0 , seed: 3 }),
        "band filter": () => new block.BandFilter({ centerHz: 1.05e9, bandwidthHz: 2e8, ...hot }),
        "amplifier": () => new rf.Amplifier({ nfDb: 60, seed: 3 }),
        "converter": () => new rf.Converter({ nfDb: 60, seed: 3, phaseNoise: false }),
        "RF over fiber": () => new rf.Rfof({ seed: 3 }),
        "atmosphere": direct,
        "power control": () => new rf.UplinkPowerControl(() => 5, { rateDbPerS: 1000 }),
    };
    for (const [name, make] of Object.entries(cases)) it(name, () => sameInChunks(twoBands(make)));
    // the antenna's noise is weak: silence the signal so that it is what is compared
    it('antenna', () => sameInChunks(twoBands(() => new rf.Antenna({ role: "rx", seed: 3 }), -300)));
    it('atmosphere with one band', () => sameInChunks((g) => {
        g.add("a", new block.ModSource({ symbolRate: 1e6, fc: 1e9, seed: 1 }));
        g.add("x", direct(), ["a"]);
    }));
    it('power control slews once, not once per band', () => {
        const upc = new rf.UplinkPowerControl(() => 5, { rateDbPerS: 1000 });
        bands(twoBands(() => upc), [4000]);
        near(upc.correctionDb, 1000 * 4000 / 8e6, 1e-9);
    });
});

describe("real-IF signals", () => {
    const ifGraph = (x, quiet = false) => {
        const g = new block.Graph();
        g.add("a", new block.ModSource({ symbolRate: 10e6, sps: 8, fc: 0, powerDbm: -10 }));
        g.add("u", new rf.Duc({ ifHz: 20e6 }), ["a"]);
        g.add("q", new block.Gain({ gainDb: quiet ? -300 : 0 }), ["u"]);
        g.add("x", x, ["q"]);
        return g;
    };
    const both = (x, quiet) => {
        const g = ifGraph(x, quiet);
        g.run(8192, 8192);
        const o = g.output("x")[0], spec = g.spectrum(512).get("x")[0];
        return { o, sample: dbm(o), analytic: db(block.psdPower(spec)) + 30 };
    };
    const kept = {
        "noise": () => new rf.ThermalNoise({ tempK: 1e9 }),
        "attenuator": () => new rf.Attenuator({ lossDb: 20, physTempK: 1e9 }),
        "cable": () => new rf.Cable({ type: "RG-58", lengthFt: 500 }),
        "splitter": () => new rf.Splitter(),
        "gain shape": () => new rf.GainShape({ slopeDbPerGHz: 100, refHz: 0 }),
        "mismatch": () => new rf.Mismatch({ vswr1: 2, vswr2: 2 }),
        "band filter": () => new block.BandFilter({ centerHz: 20e6, bandwidthHz: 30e6, insertionLossDb: 0 }),
        "lossy filter": () => new block.BandFilter({ centerHz: 20e6, bandwidthHz: 30e6, insertionLossDb: 20, physTempK: 1e9 }),
    };
    for (const [name, make] of Object.entries(kept)) {
        it(`${name} keeps a real signal real, and both paths agree`, () => {
            const r = both(make());
            assert.equal(r.o.data.dtype.complex, false);
            assert.equal(r.o.meta.domain, "real-if");
            near(r.sample, r.analytic, 0.25);
        });
    }
    it('a filter that passes the carrier keeps its power', () =>
        near(both(new block.BandFilter({ centerHz: 20e6, bandwidthHz: 30e6, insertionLossDb: 0 })).sample, -10, 0.3));
    it('thermal noise on a real signal has the bandwidth Fs / 2', () => {
        const r = both(new rf.ThermalNoise({ tempK: 1e9 }), true), expected = db(1.380649e-23 * 1e9 * 80e6 / 2) + 30;
        near(r.sample, expected, 0.2); near(r.analytic, expected, 0.05);
    });
    it('a lossy part on a real signal adds k Tp (1 - 1/L) Fs / 2', () => {
        const expected = db(1.380649e-23 * 1e9 * 0.99 * 80e6 / 2) + 30;
        near(both(new rf.Attenuator({ lossDb: 20, physTempK: 1e9 }), true).sample, expected, 0.2);
    });
    it('a cable on a real signal adds noise for its loss at the middle of the band', () => {
        const cable = new rf.Cable({ type: "RG-58", lengthFt: 500, physTempK: 1e9 }), L = 10 ** (cable.lossDb(20e6) / 10);
        near(both(cable, true).sample, db(1.380649e-23 * 1e9 * (1 - 1 / L) * 80e6 / 2) + 30, 0.2);
    });
    const amp = () => new rf.Amplifier({ model: "rapp" });
    const refused = {
        "amplifier": amp, "RF over fiber": () => new rf.Rfof(), "frequency shift": () => new block.FreqShift(),
        "converter": () => new rf.Converter(), "mixer": () => new block.Mixer(), "atmosphere": () => new rf.Atmosphere(),
        "predistorter": () => new rf.Predistorter(amp()), "memory polynomial": () => new rf.MemoryPolynomial(), "HF channel": () => new rf.HfChannel(),
    };
    for (const [name, make] of Object.entries(refused)) {
        it(`${name} refuses a real signal in both paths`, () => {
            assert.throws(() => ifGraph(make()).run(256), /real-if/);
            assert.throws(() => ifGraph(make()).spectrum(), /real-if/);
        });
    }
});

describe("converter phase noise", () => {
    const build = (Fs, params = {}, seed = 5) => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ Fs, fc: 1e9, offset: 0, powerDbm: 30 }));
        g.add("c", new rf.Converter({ loHz: 10e9, nfDb: 0, seed, ...params }), ["t"]);
        return g;
    };
    /** the phase of node `at`'s first band over `n` samples, taken `chunk` at a time */
    const phase = (g, at, n, chunk = 8192) => {
        const out = new Float64Array(n);
        for (let i = 0; i < n; i += chunk) {
            const c = Math.min(chunk, n - i);
            g.step(c);
            const d = g.output(at)[0].data.data;
            for (let k = 0; k < c; k++) out[i + k] = Math.atan2(d[2 * k + 1], d[2 * k]);
        }
        return out;
    };
    const power = (x) => x.reduce((a, b) => a + b * b, 0) / x.length;
    /** the mean-square phase over many oscillators: what lies slower than a record shows only as an offset in each */
    const meanSquare = (make, seeds, n) => {
        let sum = 0;
        for (let s = 1; s <= seeds; s++) sum += power(phase(make(s), "c", n));
        return sum / seeds;
    };
    for (const Fs of [1e6, 100e6, 1e9]) {
        it(`rms phase matches the mask integral at ${Fs / 1e6} MHz`, () =>
            near(Math.sqrt(meanSquare((s) => build(Fs, {}, s), 40, 16384)) / rf.integratedPhaseNoise(rf.PLL_PHASE_NOISE, 1, Fs / 2), 1, 0.2));
    }
    it("the skirt of a wide window follows the mask close in [slow]", () => {
        const Fs = 1e9, n = 2 ** 23, x = phase(build(Fs), "c", n, 2 ** 18);
        const a = ndarray._raw(dt.f64, [n]); a.data.set(x);
        for (const [at, nperseg, tol] of [[100e3, 2 ** 18, 1.5], [10e3, 2 ** 20, 2]]) {
            const w = dsp.welch(a, { fs: Fs, nperseg }), df = Fs / nperseg;
            let got = 0, want = 0;
            for (let k = Math.ceil(0.8 * at / df); k <= 1.25 * at / df; k++) {
                got += w.psd[nperseg / 2 + k]; want += rf.maskLinear(rf.PLL_PHASE_NOISE, k * df);
            }
            near(db(got / want), 0, tol, `${at} Hz`);
        }
    });
    it("a spur shows in both paths", () => {
        const make = () => build(1e6, { phaseNoise: false, spurHz: 125e3, spurDbc: -30 });
        const x = phase(make(), "c", 2 ** 14), peak = Math.max(...x);
        near(peak, 2 * 10 ** (-30 / 20), 1e-3);
        const band = make().spectrum(512).get("c")[0], total = block.psdTotal(band);
        near(db(total[256 + 64] / total[256]), -30, 0.5);
    });
    it("every band through one converter has the same LO phase", () => {
        const g = new block.Graph();
        g.add("a", new block.ToneSource({ Fs: 1e6, fc: 1e9, offset: 0, powerDbm: 30 }));
        g.add("b", new block.ToneSource({ Fs: 1e6, fc: 1.2e9, offset: 0, powerDbm: 30 }));
        g.add("s", new block.Sum(), ["a", "b"]);
        g.add("c", new rf.Converter({ loHz: 10e9, nfDb: 0, ppm: 0.001, loType: "dro" }), ["s"]);
        g.run(4096, 4096);
        const [p, q] = g.output("c");
        for (let i = 0; i < 4096; i++) {
            near(p.data.data[2 * i], q.data.data[2 * i], 1e-4, `sample ${i}`);
            near(p.data.data[2 * i + 1], q.data.data[2 * i + 1], 1e-4, `sample ${i}`);
        }
    });
    it("going up and then down adds the noise of two oscillators, whatever their seed settings", () => {
        const pair = (s) => {
            const g = build(1e6, { loType: "dro" }, s);
            g.add("d", new rf.Converter({ direction: "down", loHz: 10e9, nfDb: 0, seed: s, loType: "dro" }), ["c"]);
            return g;
        };
        let one = 0, two = 0;
        for (let s = 1; s <= 40; s++) {
            one += power(phase(build(1e6, { loType: "dro" }, s), "c", 16384));
            two += power(phase(pair(s), "d", 16384));
        }
        near(two / one, 2, 0.4);
    });
    it("does not depend on chunk size", () => {
        const make = () => build(1e6, { loType: "dro", spurHz: 3e3, spurDbc: -30, ppm: 0.01, driftPpmPerS: 0.5 });
        const whole = phase(make(), "c", 20000, 20000);
        for (const chunk of [1, 333]) phase(make(), "c", 20000, chunk).forEach((v, i) => near(v, whole[i], 1e-5, `chunk ${chunk}, sample ${i}`));
    });
    it("says that a spectrum leaves the drift out", () => {
        assert.match(String(build(1e6, { driftPpmPerS: 1 }).spectrum(512).get("c")[0].meta.tags.approx), /drift/);
        assert.equal(build(1e6).spectrum(512).get("c")[0].meta.tags.approx, undefined);
    });
    it("a very low sample rate stays finite", () => {
        const g = build(2000);
        g.run(4096);
        assert.ok(g.output("c")[0].data.data.every(Number.isFinite));
    });
});

describe("data converter clipping and jitter", () => {
    const dac = (powerDbm) => (g) => {
        g.add("t", new block.ModSource({ symbolRate: 1e6, sps: 8, fc: 1e9, powerDbm }));
        g.add("x", new rf.Dac({ bits: 12, zoh: false, images: 0 }), ["t"]);
    };
    const adc = (powerDbm) => (g) => {
        g.add("t", new block.ModSource({ symbolRate: 50e6, sps: 20, fc: 1.1e9, powerDbm }));
        g.add("x", new rf.Adc({ sampleRateHz: 1e9, bits: 10 }), ["t"]);
    };
    const realDac = (powerDbm) => (g) => {
        g.add("t", new block.ModSource({ symbolRate: 1e6, sps: 8, fc: 0, powerDbm }));
        // not a simple fraction of Fs, so that the carrier is sampled at every phase
        g.add("u", new rf.Duc({ ifHz: 2.3e6 }), ["t"]);
        g.add("x", new rf.Dac({ bits: 12, zoh: false }), ["u"]);
    };
    const powers = (build) => {
        const g = new block.Graph();
        build(g);
        g.run(32768, 32768);
        return { sample: dbm(g.output("x")[0]), analytic: db(block.psdPower(g.spectrum(512).get("x")[0])) + 30 };
    };
    for (const [name, build, over] of [["I/Q DAC", dac, 0.4], ["ADC", adc, 0.4], ["real DAC", realDac, 0.75]]) {
        for (const P of [-10, 3, 6]) {
            if (name === "real DAC" && P === 6) continue;
            it(`${name} at ${P} dBm: both paths give the same power`, () => {
                const r = powers(build(P));
                near(r.analytic, r.sample, P > 0 ? over : 0.1);
            });
        }
        it(`${name} stays finite on silence`, () => {
            const g = new block.Graph();
            build(-400)(g);
            const b = g.spectrum(512).get("x")[0];
            assert.ok(block.psdTotal(b).every(Number.isFinite));
        });
    }

    /** error and signal of a converter with jitter against one without */
    const jitter = (source, make, jitterPs, ifHz) => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource(source));
        let from = "t";
        if (ifHz) { g.add("u", new rf.Duc({ ifHz }), ["t"]); from = "u"; }
        g.add("x", make(jitterPs), [from]);
        g.add("r", make(0), [from]);
        g.run(8192, 8192);
        const x = g.output("x")[0].data.data, y = g.output("r")[0].data.data;
        let e = 0, s = 0;
        for (let i = 0; i < x.length; i++) { e += (x[i] - y[i]) ** 2; s += y[i] ** 2; }
        const m = g.spectrum(1024), noisy = m.get("x")[0], clean = m.get("r")[0];
        return { sample: db(e / s), analytic: db((block.psdPower(noisy, "noise") - block.psdPower(clean, "noise")) / block.psdPower(clean)) };
    };
    const expected = (f, ps) => db((2 * Math.PI * f * ps * 1e-12) ** 2);
    const iq = (ps) => new rf.Dac({ bits: 24, zoh: false, images: 0, jitterPs: ps, seed: 3 });
    const check = (r, e) => { near(r.sample, e, 1, "samples"); near(r.analytic, e, 1, "spectrum"); };
    for (const fc of [0, 1e9]) {
        it(`I/Q DAC jitter acts on the baseband frequency (center ${fc / 1e9} GHz)`, () =>
            check(jitter({ Fs: 1e9, fc, offset: 100e6, powerDbm: -10 }, iq, 100), expected(100e6, 100)));
    }
    it('real DAC jitter appears in both paths', () =>
        check(jitter({ Fs: 1e9, fc: 0, offset: 0, powerDbm: -10 }, iq, 100, 100e6), expected(100e6, 100)));
    it('ADC jitter acts on the frequency at the input', () =>
        check(jitter({ Fs: 1e9, fc: 1e9, offset: 130e6, powerDbm: -10 }, (ps) => new rf.Adc({ sampleRateHz: 1e9, bits: 24, jitterPs: ps, seed: 3 }), 5), expected(1.13e9, 5)));

    describe("jitter does not depend on the chunk size", () => {
        it('I/Q DAC', () => sameInChunks(twoBands(() => iq(100))));
        it('real DAC', () => sameInChunks((g) => {
            g.add("t", new block.ModSource({ symbolRate: 1e6, sps: 8, fc: 0, powerDbm: -10 }));
            g.add("u", new rf.Duc({ ifHz: 2e6 }), ["t"]);
            g.add("x", iq(100), ["u"]);
        }));
        it('ADC with two bands', () => sameInChunks((g) => {
            g.add("a", new block.ModSource({ symbolRate: 50e6, sps: 20, fc: 1.1e9, seed: 1 }));
            g.add("b", new block.ModSource({ symbolRate: 50e6, sps: 20, fc: 1.3e9, seed: 2 }));
            g.add("s", new block.Sum(), ["a", "b"]);
            g.add("x", new rf.Adc({ sampleRateHz: 1e9, bits: 24, jitterPs: 100, seed: 3 }), ["s"]);
        }));
    });
});

describe("distortion follows shifts and cascades", () => {
    const tx = (g) => g.add("t", new block.ModSource({ symbolRate: 1e6, sps: 16, fc: 1e9, powerDbm: 0 }));
    const amp = (psatDbm = 2) => new rf.Amplifier({ model: "rapp", gainDb: 0, psatDbm, nfDb: 0 });
    const centroid = (b) => {
        let s = 0, c = 0;
        b.distortion.forEach((v, k) => { s += v; c += v * block.binFreq(b, k); });
        return c / s;
    };
    const shifts = {
        "a frequency shift": [() => new block.FreqShift({ shiftHz: 4e6 }), 4e6],
        "an LO error": [() => new rf.Converter({ loHz: 10e9, ppm: 400, phaseNoise: false, nfDb: 0 }), 4e6],
    };
    for (const [name, [make, offset]] of Object.entries(shifts)) {
        it(`distortion made after ${name} sits on the carrier`, () => {
            const g = new block.Graph();
            tx(g); g.add("s", make(), ["t"]); g.add("a", amp(), ["s"]);
            near(centroid(g.spectrum(512).get("a")[0]), offset, 1e5);
        });
    }
    it('samples and spectrum agree for a shifted carrier into an amplifier', () => agree(g => {
        tx(g); g.add("s", new block.FreqShift({ shiftHz: 4e6 }), ["t"]); g.add("a", amp(), ["s"]);
    }, "a", { shape: 1.5, range: 45 }));
    it('samples and spectrum agree for two amplifiers in series', () => agree(g => {
        tx(g); g.add("a", amp(4), ["t"]); g.add("b", amp(3), ["a"]);
    }, "b", { shape: 1.5, range: 45 }));
});

describe("blocks that had no spectrum model", () => {
    const tx = (g, extra = {}) => g.add("t", new block.ModSource({ symbolRate: 1e6, sps: 8, fc: 1e9, powerDbm: -6, seed: 3, ...extra }));
    const amp = () => new rf.Amplifier({ model: "saleh", satInDbm: 0, psatDbm: 40, nfDb: 0 });
    it('decimator', () => agree(g => { tx(g); g.add("d", new rf.Decimator({ factor: 4 }), ["t"]); }, "d", { shape: 1 }));
    it('interpolator then decimator', () => agree(g => {
        tx(g); g.add("i", new rf.Interpolator({ factor: 12 }), ["t"]); g.add("d", new rf.Decimator({ factor: 12 }), ["i"]);
    }, "d", { shape: 2 }));
    const cascade = (g, powerDbm = -6) => {
        tx(g, { sps: 16, powerDbm });
        const a = amp();
        g.add("p", new rf.Predistorter(a), ["t"]); g.add("a", a, ["p"]);
    };
    it('predistorter into its amplifier', () => agree(g => cascade(g), "a", { power: 0.3, shape: 2, range: 40 }));
    it('predistortion lowers the distortion in the spectrum path too', () => {
        // backed off to where the amplifier can be linearized: past saturation no predistorter helps
        const dist = (build) => { const g = new block.Graph(); build(g); return db(block.psdPower(g.spectrum(512).get("a")[0], "distortion")); };
        const alone = dist(g => { tx(g, { sps: 16, powerDbm: -12 }); g.add("a", amp(), ["t"]); });
        const linearized = dist(g => cascade(g, -12));
        assert.ok(linearized < alone - 10, `${linearized} vs ${alone}`);
    });
    it('memory polynomial', () => agree(g => { tx(g); g.add("m", new rf.MemoryPolynomial(), ["t"]); }, "m", { power: 0.3, shape: 2, range: 40 }));
    it('memory polynomial with two carriers', () => agree(g => {
        g.add("a", new block.ModSource({ symbolRate: 1e6, sps: 16, fc: 1e9, powerDbm: -9, seed: 1 }));
        g.add("b", new block.ModSource({ symbolRate: 1e6, sps: 16, fc: 1e9, powerDbm: -9, seed: 2 }));
        g.add("as", new block.FreqShift({ shiftHz: -2e6 }), ["a"]);
        g.add("bs", new block.FreqShift({ shiftHz: 2e6 }), ["b"]);
        g.add("s", new block.Sum(), ["as", "bs"]);
        g.add("m", new rf.MemoryPolynomial(), ["s"]);
    }, "m", { power: 0.4, shape: 3, range: 35 }));
    it('a tone and silence give finite spectra', () => {
        for (const powerDbm of [0, -400]) {
            const g = new block.Graph();
            g.add("t", new block.ToneSource({ powerDbm }));
            g.add("m", new rf.MemoryPolynomial(), ["t"]);
            g.add("p", new rf.Predistorter(amp()), ["t"]);
            for (const id of ["m", "p"]) assert.ok(block.psdTotal(g.spectrum(512).get(id)[0]).every(Number.isFinite), `${id} ${powerDbm}`);
        }
    });
    it('a memory polynomial gives a tone the same gain in both paths', () => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ powerDbm: 0, offset: 200e3 }));
        g.add("m", new rf.MemoryPolynomial(), ["t"]);
        g.run(4096, 4096);
        near(db(block.psdPower(g.spectrum(512).get("m")[0])) + 30, dbm(g.output("m")[0]), 0.1);
    });
});

describe("sample clocks and digital oscillators", () => {
    /** the mean frequency (Hz) near `f0` and the phase wander about it, of the real or complex samples of node `at` */
    const quadrature = (g, at, f0, n, block_ = 256) => {
        const re = [], im = [];
        let pos = 0, a = 0, b = 0, k = 0, Fs = 0, wander = [];
        while (pos < n) {
            g.step(8192);
            const f = g.output(at)[0], d = f.data.data, cplx = f.data.dtype.complex;
            Fs = f.meta.Fs;
            for (let i = 0; i < f.data.size; i++, pos++) {
                const t = -2 * Math.PI * ((pos * f0 / Fs) % 1), c = Math.cos(t), s = Math.sin(t);
                const x = cplx ? d[2 * i] : d[i], y = cplx ? d[2 * i + 1] : 0;
                a += x * c - y * s; b += x * s + y * c;
                if (++k === block_) { re.push(a); im.push(b); a = b = k = 0; }
            }
        }
        let turn = 0, last = Math.atan2(im[1], re[1]);
        for (let i = 1; i < re.length; i++) {
            let p = Math.atan2(im[i], re[i]) + turn;
            while (p - last > Math.PI) { p -= 2 * Math.PI; turn -= 2 * Math.PI; }
            while (p - last < -Math.PI) { p += 2 * Math.PI; turn += 2 * Math.PI; }
            wander.push(p); last = p;
        }
        // a straight line through the phase: its slope is the frequency offset
        const m = wander.length, mx = (m - 1) / 2, my = wander.reduce((s, v) => s + v, 0) / m;
        let xy = 0, xx = 0;
        wander.forEach((v, i) => { xy += (i - mx) * (v - my); xx += (i - mx) ** 2; });
        const slope = xy / xx;
        return { hz: f0 + slope * Fs / (2 * Math.PI * block_), rms: Math.sqrt(wander.reduce((s, v, i) => s + (v - my - slope * (i - mx)) ** 2, 0) / m) };
    };
    const tone = (g, id, fc, offset, Fs, powerDbm = -6) => g.add(id, new block.ToneSource({ Fs, fc, offset, powerDbm }));
    const adc = (params, fc = 1.1e9) => {
        const g = new block.Graph();
        tone(g, "t", fc, 0, 1e9);
        g.add("x", new rf.Adc({ sampleRateHz: 1e9, bits: 14, ...params }), ["t"]);
        return g;
    };
    const dac = (params) => {
        const g = new block.Graph();
        tone(g, "t", 0, 0, 16e6);
        g.add("u", new rf.Duc({ ifHz: 2.3e6 }), ["t"]).add("x", new rf.Dac({ bits: 14, zoh: false, ...params }), ["u"]);
        return g;
    };

    it("a sample clock's error moves a sampled frequency down, and a converted one up", () => {
        near(quadrature(adc({ ppm: 1 }), "x", 100e6, 2 ** 18).hz, 100e6 - 1100, 1, "ADC");
        near(quadrature(dac({ ppm: 100 }), "x", 2.3e6, 2 ** 18).hz, 2.3e6 + 230, 1, "DAC");
        near(quadrature(adc({}), "x", 100e6, 2 ** 16).hz, 100e6, 1, "ideal");
    });
    it("a sampled tone carries the clock's skirt, raised by its frequency over the clock's [slow]", () => {
        // the alias sits on a bin of the estimate, so that the window leaks nothing of the carrier into its skirt
        const alias = 6554 * 1e9 / 2 ** 16, g = adc({ phaseNoise: true, loType: "dro", seed: 3 }, 1e9 + alias), n = 2 ** 22;
        const a = ndarray._raw(dt.f64, [n]);
        for (let i = 0; i < n; i += 2 ** 16) { g.step(2 ** 16); a.data.set(g.output("x")[0].data.data, i); }
        const w = dsp.welch(a, { fs: 1e9, nperseg: 2 ** 16 }), df = 1e9 / 2 ** 16, at = (f) => w.psd[2 ** 15 + Math.round(f / df)];
        let carrier = 0;
        for (let k = -4; k <= 4; k++) carrier += at(alias + k * df) * df;
        let got = 0, want = 0;
        for (let k = Math.ceil(80e3 / df); k <= 125e3 / df; k++) {
            got += at(alias + k * df) + at(alias - k * df); want += 2 * rf.maskLinear(rf.DRO_PHASE_NOISE, k * df);
        }
        near(db(got / carrier / want), 20 * Math.log10((1e9 + alias) / 1e9), 1.5);
    });
    it("every band into an ADC sees one clock", () => {
        const wander = (fc, alias) => {
            const g = new block.Graph();
            tone(g, "a", 1.05e9, 0, 1e9); tone(g, "b", 1.4e9, 0, 1e9);
            g.add("s", new block.Sum(), ["a", "b"]);
            g.add("x", new rf.Adc({ sampleRateHz: 1e9, bits: 14, phaseNoise: true, loType: "dro", seed: 5 }), ["s"]);
            return quadrature(g, "x", alias, 2 ** 18, 1024).rms;
        };
        near(wander(1.4e9, 400e6) / wander(1.05e9, 50e6), 1.4 / 1.05, 0.1);
    });
    it("a signal that appears during a run is read by the same clock", () => {
        const frame = (fc, n) => ({ data: new dsp.NCO().generate(n, 0, 1e9, "cf64").mul(0.1), meta: block.makeMeta({ Fs: 1e9, fc }) });
        for (const clock of [{ ppm: 50 }, { driftPpmPerS: 1e4 }, { phaseNoise: true }]) {
            const x = new rf.Adc({ sampleRateHz: 1e9, bits: 14, ...clock });
            let total = 0;
            for (let k = 0; k < 6; k++) {
                // the second signal comes and goes
                const bands = k % 3 ? [frame(1.05e9, 4096), frame(1.4e9, 4096)] : [frame(1.05e9, 4096)];
                const [out] = x.process([bands], 4096);
                assert.ok(out.data.data.every(Number.isFinite));
                total += out.data.size;
            }
            assert.ok(Math.abs(total - 6 * 4096) < 16, `${JSON.stringify(clock)}: ${total}`);
        }
    });
    it("the up- and down-converter oscillators move the carrier", () => {
        const up = new block.Graph();
        tone(up, "t", 0, 0, 16e6);
        up.add("x", new rf.Duc({ ifHz: 2.3e6, ppm: 100 }), ["t"]);
        near(quadrature(up, "x", 2.3e6, 2 ** 18).hz, 2.3e6 + 230, 1, "DUC");
        const down = new block.Graph();
        tone(down, "t", 0, 0, 16e6);
        down.add("u", new rf.Duc({ ifHz: 2.3e6 }), ["t"]).add("x", new rf.Ddc({ ifHz: 2.3e6, bandwidthHz: 1e6, ppm: 100 }), ["u"]);
        near(quadrature(down, "x", 0, 2 ** 18).hz, -230, 1, "DDC");
    });
    it("a spur of a digital oscillator shows at its offset in both paths", () => {
        for (const kind of ["Duc", "Ddc"]) {
            const make = () => {
                const g = new block.Graph();
                tone(g, "t", 0, 0, 16e6);
                if (kind === "Duc") g.add("x", new rf.Duc({ ifHz: 4e6, spurHz: 1e6, spurDbc: -30 }), ["t"]);
                else g.add("u", new rf.Duc({ ifHz: 4e6 }), ["t"]).add("x", new rf.Ddc({ ifHz: 4e6, bandwidthHz: 6e6, spurHz: 1e6, spurDbc: -30 }), ["u"]);
                return g;
            };
            // both put the carrier at 4 MHz: the DUC's band is centered on 0 Hz, the DDC's on the carrier
            const center = kind === "Duc" ? 4e6 : 0;
            const g = make(), p = g.probe("x", 2 ** 15);
            g.run(2 ** 15, 4096);
            const s = p.psd({ nfft: 4096 });
            const sampled = (f) => s.freq.reduce((a, v, k) => a + (Math.abs(v - f) < 3e4 ? 10 ** (s.dbmPerHz[k] / 10) : 0), 0);
            near(db(sampled(5e6) / sampled(4e6)), -30, 0.7, `${kind} sampled`);
            const total = block.psdTotal(make().spectrum(512).get("x")[0]), analytic = (f) => total[256 + Math.round(f / 16e6 * 512)];
            near(db(analytic(center + 1e6) / analytic(center)), -30, 0.7, `${kind} analytic`);
        }
    });
    it("both paths agree on clock phase noise, and say it is approximate", () => {
        const build = (params) => { const g = adc(params); return g.spectrum(512).get("x")[0]; };
        const noisy = build({ phaseNoise: true, loType: "dro" });
        assert.match(String(noisy.meta.tags.approx), /clock/);
        assert.ok(block.psdTotal(noisy)[256 + Math.round(100e6 / 1e9 * 512) + 3] > 3 * block.psdTotal(build({}))[256 + Math.round(100e6 / 1e9 * 512) + 3]);
        near(db(block.psdPower(noisy) / block.psdPower(build({}))), 0, 0.1);
        assert.match(String(build({ ppm: 5 }).meta.tags.approx), /clock/);
        assert.equal(build({}).meta.tags.approx, undefined);
    });
    it("does not depend on chunk size", () => {
        const flaws = { ppm: 50, driftPpmPerS: 100, phaseNoise: true, loType: "dro", spurHz: 3e3, spurDbc: -30, seed: 2 };
        for (const [name, make] of [["ADC", () => adc(flaws)], ["DAC", () => dac(flaws)], ["DUC and DDC", () => {
            const g = new block.Graph();
            tone(g, "t", 0, 0, 16e6);
            g.add("u", new rf.Duc({ ifHz: 2.3e6, ...flaws }), ["t"]).add("x", new rf.Ddc({ ifHz: 2.3e6, bandwidthHz: 1e6, ...flaws }), ["u"]);
            return g;
        }]]) {
            const take = (chunk) => { const g = make(), p = g.probe("x", 2 ** 13); g.run(2 ** 13, chunk); return Array.from(p.latest(8000).data); };
            const whole = take(2 ** 13), pieces = take(97);
            pieces.forEach((v, i) => near(v, whole[i], 1e-4, `${name} ${i}`));
        }
    });
});
