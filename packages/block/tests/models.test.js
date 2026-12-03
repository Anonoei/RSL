// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Regressions for faults in the block models. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const db = (x) => 10 * Math.log10(x);
const dbm = (f) => db(f.data.data.reduce((s, v) => s + v * v, 0) / f.data.size) + 30;
const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);

describe("noise blocks are independent", () => {
    const build = (params) => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ powerDbm: -200 }));
        g.add("a", new block.Awgn(params), ["t"]);
        g.add("b", new block.Awgn(params), ["t"]);
        g.add("s", new block.Sum(), ["a", "b"]);
        g.run(16384);
        return g;
    };
    it('two noise blocks add in power', () => near(dbm(build({ noiseDbm: -30 }).output("s")[0]), -26.99, 0.2));
    it('should record the noise temperature in both paths', () => {
        const g = build({ noiseDbm: -30 }), T = 1e-6 / (1.380649e-23 * 1e6);
        near(g.output("a")[0].meta.noiseTemp, T, 1e-6 * T);
        near(g.spectrum().get("a")[0].meta.noiseTemp, T, 1e-6 * T);
    });
    it('the same non-zero seed repeats', () => {
        const g = build({ noiseDbm: -30, seed: 4 });
        assert.deepEqual([...g.output("a")[0].data.data], [...g.output("b")[0].data.data]);
    });
});

describe("noise streams", () => {
    it('should start from the seed itself, give each later key its own stream, and stay bounded', () => {
        const src = new block.NoiseSource(), first = src.get(1, "k0").normal();
        assert.equal(first, new block.NoiseSource().get(1, "other").normal());
        const second = src.get(1, "k1").normal();
        assert.notEqual(second, first);
        for (let i = 2; i < 400; i++) src.get(1, `k${i}`).normal();
        // k0 was dropped: asked again it starts afresh rather than continuing
        assert.equal(src.get(1, "k0").normal(), first);
    });
});

describe("narrow band filters", () => {
    const run = (Fs, bandwidthHz, centerHz, tone) => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ Fs, fc: 1.2e9, offset: tone - 1.2e9, powerDbm: 0 }));
        g.add("x", new block.BandFilter({ centerHz, bandwidthHz, insertionLossDb: 0 }), ["t"]);
        g.run(16384, 16384);
        return { out: g.output("x"), spec: g.spectrum(8192).get("x") };
    };
    for (const [Fs, bw, f0] of [[1e9, 4e6, 1.2e9], [500e6, 1e6, 1.2e9], [2e9, 4e6, 1.215e9]]) {
        for (const [at, expected, tol] of [[0, 0, 0.1], [0.5, -3, 0.3]]) {
            it(`${bw / 1e6} MHz in ${Fs / 1e6} MHz: ${expected} dB at ${at} bandwidths`, () => {
                const r = run(Fs, bw, f0, f0 + at * bw);
                // the last samples, after the filter has filled
                const d = r.out[0].data.data.slice(-2 * 4096);
                near(db(d.reduce((s, v) => s + v * v, 0) / 4096) + 30, expected, tol, "samples");
                near(db(block.psdPower(r.spec[0])) + 30, expected, tol, "spectrum");
                assert.equal(r.out[0].meta.tags.approx, undefined);
            });
        }
    }
    it('beyond its resolution the filter says so instead of dropping the signal', () => {
        const r = run(2e9, 1e6, 1.215e9, 1.215e9);
        assert.equal(r.out.length, 1); assert.equal(r.spec.length, 1);
        assert.match(r.out[0].meta.tags.approx, /resolution/);
        assert.match(r.spec[0].meta.tags.approx, /resolution/);
    });
    it('a resolved filter keeps its length', () => {
        const r = run(1e9, 36e6, 1.2e9, 1.2e9);
        near(r.out[0].meta.delay, 127 / 1e9, 1e-15);
        assert.equal(r.out[0].meta.tags.approx, undefined);
    });
    it('a filter far outside the window removes the band', () => {
        const r = run(1e9, 1e3, 5e9, 1.2e9);
        assert.equal(r.out.length, 0); assert.equal(r.spec.length, 0);
    });
});

describe("copies of one signal combined", () => {
    const tagged = (build) => {
        const g = new block.Graph();
        g.add("t", new block.ModSource({ symbolRate: 1e6, fc: 1e9 }));
        g.add("a", new block.Gain(), ["t"]);
        g.add("b", new block.Gain(), ["t"]);
        build(g);
        return g.spectrum().get("s")[0].meta.tags.approx;
    };
    const combiners = {
        "a combiner": () => new block.Sum(), "a power combiner": () => new rf.PowerCombiner(),
        "a diplexer": () => new rf.Diplexer({ isolationDb: 0 }),
    };
    for (const [name, make] of Object.entries(combiners)) {
        it(`${name} flags them`, () => assert.match(String(tagged(g => g.add("s", make(), ["a", "b"]))), /copies/));
    }
    it('they are flagged after a nonlinearity', () => assert.match(String(tagged(g => {
        g.add("h", new rf.Amplifier({ model: "rapp" }), ["b"]);
        g.add("s", new block.Sum(), ["a", "h"]);
    })), /copies/));
    it('different sources are not flagged', () => assert.equal(tagged(g => {
        g.add("o", new block.ModSource({ symbolRate: 1e6, fc: 1e9, seed: 2 }));
        g.add("s", new block.Sum(), ["a", "o"]);
    }), undefined));
    it('a copy 60 dB down is not flagged', () => assert.equal(tagged(g => {
        g.add("w", new block.Gain({ gainDb: -60 }), ["b"]);
        g.add("s", new block.Sum(), ["a", "w"]);
    }), undefined));
});

describe("cost and bounds", () => {
    it('many bands keep their own noise streams from chunk to chunk', () => {
        const src = new block.NoiseSource(), first = [], again = [];
        for (let i = 0; i < 100; i++) first.push(src.get(1, `k${i}`).normal());
        for (let i = 0; i < 100; i++) again.push(src.get(1, `k${i}`).normal());
        // a stream that was kept moves on; one that was made again would repeat itself
        again.forEach((v, i) => assert.notEqual(v, first[i], `band ${i} repeats`));
    });
    it('the same shift of the same record is made once', () => {
        const g = new block.Graph();
        g.add("t", new block.ModSource({ symbolRate: 1e6, fc: 1e9 }));
        g.add("s", new block.FreqShift({ shiftHz: 1e5 }), ["t"]);
        g.add("o", new block.Orient(), ["s"]);
        const a = g.spectrum().get("s")[0], b = g.spectrum().get("s")[0];
        assert.equal(a.reference, b.reference);
        assert.equal(block.mirrorPsd(a).reference, block.mirrorPsd(b).reference);
    });
});

describe("mixer oscillator and I/Q flaws", () => {
    const FS = 1e6, LO = 1e9, BINS = 512, OFFSET = 64 / BINS * FS;
    const quiet = { loHz: LO, spurs: false, rfLeakDb: 400, loLeakDbm: -400, conversionLossDb: 6 };
    const graph = (mixer, tone = {}) => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ Fs: FS, fc: 0, offset: OFFSET, powerDbm: 0, ...tone }));
        g.add("m", new block.Mixer({ ...quiet, ...mixer }), ["t"]);
        return g;
    };
    /** the power (dBm) at a baseband frequency of the band centered on `fc`, from either path */
    const sampled = (g, fc, f, n = 1 << 15) => {
        const p = g.probe("m", n);
        g.run(n, 4096);
        const index = p.bands.findIndex((b) => Math.abs(b.meta.fc - fc) < 1), s = p.psd({ nfft: 4096, band: index });
        const at = s.meta?.inverted ?? p.bands[index].meta.inverted ? 2 * fc - (fc + f) : fc + f;
        return db(s.freq.reduce((sum, v, k) => sum + (Math.abs(v - at) < 3.5 * FS / BINS ? 10 ** (s.dbmPerHz[k] / 10) * FS / 4096 : 0), 0));
    };
    const analytic = (g, fc, f) => {
        const b = g.spectrum(BINS).get("m").find((x) => Math.abs(x.meta.fc - fc) < 1), total = block.psdTotal(b);
        let sum = 0;
        for (let k = -3; k <= 3; k++) sum += total[BINS / 2 + Math.round(f / FS * BINS) + k] * FS / BINS;
        return db(sum) + 30;
    };

    it("rejects the image as its gain and phase imbalance allow", () => {
        const g = 10 ** (1 / 20), p = 8 * Math.PI / 180, want = db((1 + 2 * g * Math.cos(p) + g * g) / (1 - 2 * g * Math.cos(p) + g * g));
        const flaws = { sideband: "usb", imageRejectDb: 300, iqGainDb: 1, iqPhaseDeg: 8 };
        near(sampled(graph(flaws), LO, OFFSET) - sampled(graph(flaws), LO, -OFFSET), want, 0.1);
        near(analytic(graph(flaws), LO, OFFSET) - analytic(graph(flaws), LO, -OFFSET), want, 0.1);
    });
    it("puts a DC offset on the carrier, less the conversion loss", () => {
        const flaws = { sideband: "usb", imageRejectDb: 300, dcDbm: -20 };
        near(sampled(graph(flaws), LO, 0), -26, 0.1);
        near(analytic(graph(flaws), LO, 0), -26, 0.1);
    });

    /** mean frequency (Hz) of the samples of the band centered on `fc` */
    const frequency = (g, fc) => {
        g.run(8192, 8192);
        const d = g.output("m").find((x) => Math.abs(x.meta.fc - fc) < 1).data.data;
        let re = 0, im = 0;
        for (let i = 1; i < 8192; i++) {
            re += d[2 * i] * d[2 * i - 2] + d[2 * i + 1] * d[2 * i - 1];
            im += d[2 * i + 1] * d[2 * i - 2] - d[2 * i] * d[2 * i - 1];
        }
        return Math.atan2(im, re) * FS / (2 * Math.PI);
    };
    it("moves each product with its oscillator's error, folded or not", () => {
        const ppm = 20, moved = LO * ppm * 1e-6;
        // input above the LO: the sum moves up with the LO, the difference down
        const above = { fc: 1.5e9 };
        near(frequency(graph({ ppm }, above), 2.5e9) - OFFSET, moved, 1);
        near(frequency(graph({ ppm }, above), 0.5e9) - OFFSET, -moved, 1);
        // input below the LO: the difference folds, comes out inverted, and its radio frequency rises with the LO
        const g = graph({ ppm }, { fc: 0.4e9 });
        const baseband = frequency(g, 0.6e9);
        assert.equal(g.output("m").find((x) => Math.abs(x.meta.fc - 0.6e9) < 1).meta.inverted, true);
        // the samples sit at OFFSET less the error, and an inverted band counts its radio frequency down from fc
        near(OFFSET - baseband, moved, 1);
        const shift = (fc) => {
            const b = graph({ ppm }, { fc: 0.4e9, offset: 0 }).spectrum(2 ** 16).get("m").find((x) => Math.abs(x.meta.fc - fc) < 1);
            const total = block.psdTotal(b);
            return block.binFreq(b, total.indexOf(Math.max(...total)));
        };
        near(shift(0.6e9), -moved, FS / 2 ** 16);
        near(shift(1.4e9), moved, FS / 2 ** 16);
    });

    it("puts its phase noise on both products and the LO leak, not on the RF leak", () => {
        const g = graph({ phaseNoise: true, loType: "dro", rfLeakDb: 20, loLeakDbm: -10, seed: 3 }, { fc: 1.5e9, offset: 0 });
        g.run(8192, 8192);
        const wander = (fc) => {
            const d = g.output("m").find((x) => Math.abs(x.meta.fc - fc) < 1).data.data;
            return Array.from({ length: 8192 }, (_, i) => Math.atan2(d[2 * i + 1], d[2 * i]));
        };
        const sum = wander(2.5e9), diff = wander(0.5e9), leak = wander(LO), rfLeak = wander(1.5e9);
        assert.ok(Math.max(...sum.map(Math.abs)) > 1e-3);
        for (let i = 0; i < 8192; i += 97) {
            near(diff[i], -sum[i], 1e-5);
            near(leak[i], sum[i], 1e-5);
            near(rfLeak[i], 0, 1e-6);
        }
    });
    it("shows the same skirt in both paths", () => {
        const flaws = { sideband: "usb", imageRejectDb: 300, phaseNoise: true, loType: "dro", seed: 2 };
        near(analytic(graph(flaws), LO, OFFSET + 50e3), sampled(graph(flaws), LO, OFFSET + 50e3, 1 << 17), 3);
    });
    it("does not depend on chunk size", () => {
        const make = () => graph({ phaseNoise: true, ppm: 1, spurHz: 3e3, iqPhaseDeg: 3, dcDbm: -30, seed: 2, spurs: true });
        const take = (chunk) => {
            const g = make(), p = g.probe("m", 4096);
            g.run(4096, chunk);
            return p.bands.map((_, k) => Array.from(p.latest(4096, k).data));
        };
        const whole = take(4096);
        take(100).forEach((band, k) => band.forEach((v, i) => near(v, whole[k][i], 1e-5, `band ${k} sample ${i}`)));
    });
    it("is unchanged with its flaws off", () => {
        const g = graph({});
        g.run(1024, 1024);
        near(dbm(g.output("m")[0]), -6, 0.01);
    });
});

describe("RF filter kinds", () => {
    const db = (x) => 20 * Math.log10(x);
    const f = (kind, extra = {}) => new block.BandFilter({ kind, centerHz: 1e9, bandwidthHz: 100e6, order: 4, insertionLossDb: 0, stopbandDb: 120, ...extra });
    it('should be 3 dB down at its cutoff and follow its order away from it', () => {
        const lp = f("lowpass"), hp = f("highpass");
        assert.ok(Math.abs(db(lp.response(1e9)) + 3.01) < 0.01 && Math.abs(db(hp.response(1e9)) + 3.01) < 0.01);
        assert.ok(db(lp.response(2e9)) < -23 && db(lp.response(0.5e9)) > -0.1, "the low-pass passes below and rejects above");
        assert.ok(db(hp.response(0.5e9)) < -23 && db(hp.response(2e9)) > -0.1, "the high-pass the other way");
    });
    it('should reject its band and pass the rest as a band-stop', () => {
        const bs = f("bandstop");
        assert.ok(db(bs.response(1e9)) < -100, "deep at the center");
        assert.ok(Math.abs(db(bs.response(1e9 + 50e6)) + 3.01) < 0.01, "3 dB down at the band edge");
        assert.ok(db(bs.response(1.5e9)) > -0.01 && db(bs.response(0.5e9)) > -0.01);
    });
    it('should attenuate a band by its response, on the sample path and the spectrum path alike', () => {
        for (const [kind, fc] of [["lowpass", 2e9], ["highpass", 0.6e9], ["bandstop", 1.02e9]]) {
            const filt = f(kind);
            const frame = new block.ToneSource({ Fs: 1e6, fc, powerDbm: 0 }).generate(2048);
            const out = filt.process1(frame), want = db(filt.response(fc));
            near(dbm(out) - dbm(frame), want, 0.2, kind + " samples");
            const band = block.emptyBand(block.makeMeta({ Fs: 1e6, fc }), 64), psd = filt.psd1(block.addNoise(band, 1e-20));
            near(10 * Math.log10(block.psdPower(psd, "noise") / block.psdPower(block.addNoise(band, 1e-20), "noise")), want, 0.2, kind + " spectrum");
        }
    });
});
