// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";
import * as block from "@rsl/block";
import { assertClose } from "../../../tests/helpers.js";

const near = (a, b, tol) => Math.abs(a - b) <= tol;
const peakFreq = (s) => s.freq[s.dbmPerHz.indexOf(Math.max(...s.dbmPerHz))];

describe("rsl.block spectral folding", () => {
    it('should fold frequencies into Nyquist zones', () => {
        const f = (x) => block.foldFrequency(x, 100);
        assert.deepEqual(f(30), { f: 30, inverted: false, zone: 0 });
        assert.deepEqual(f(70), { f: 30, inverted: true, zone: 1 });
        assert.deepEqual(f(130), { f: 30, inverted: false, zone: 2 });
        assert.deepEqual(f(-30), { f: 30, inverted: true, zone: 0 });
        assert.deepEqual(f(-70), { f: 30, inverted: false, zone: 1 });
    });
    it('should reflect a band that lies below 0 Hz', () => {
        const meta = block.makeMeta({ Fs: 1e6, fc: -2e9 });
        const r = block.foldBand({ data: new rsl.ndarray(4, { dtype: "cf32" }), meta });
        assert.equal(r.meta.fc, 2e9);
        assert.equal(r.meta.inverted, true);
        assert.equal(block.foldBand(r).meta.inverted, true);   // already positive: unchanged
        // a window straddling 0 Hz is tagged, not reflected
        const s = block.foldBand({ data: new rsl.ndarray(4, { dtype: "cf32" }), meta: block.makeMeta({ Fs: 1e6, fc: 1e5 }) });
        assert.equal(s.meta.tags.straddlesDC, true);
        assert.equal(s.meta.fc, 1e5);
    });
});

describe("rsl.block mixer", () => {
    const run = (extra = {}, tone = {}) => {
        const g = new block.Graph();
        g.add("rf", new block.ToneSource({ fc: 14.25e9, offset: 100e3, Fs: 1e6, powerDbm: -10, ...tone }));
        g.add("mix", new block.Mixer({ loHz: 12.8e9, ...extra }), ["rf"]);
        const p = g.probe("mix");
        g.run(16384);
        return p;
    };
    it('should emit sum, difference, feedthrough, LO leakage and spurs at the right absolute frequencies', () => {
        const p = run(), at = (label) => peakFreq(p.psd({ band: label, nfft: 1024 }));
        assert.ok(near(at("sum"), 14.25e9 + 12.8e9 + 100e3, 2e3), `sum ${at("sum")}`);
        assert.ok(near(at("diff"), 14.25e9 - 12.8e9 + 100e3, 2e3), `diff ${at("diff")}`);
        assert.ok(near(at("RF leak"), 14.25e9 + 100e3, 2e3));
        assert.ok(near(p.bands.find(b => b.label === "LO leak").fc, 12.8e9, 1));
        assert.ok(near(at("1RF+2LO"), 14.25e9 + 2 * 12.8e9 + 100e3, 2e3));
        // 2RF-1LO: fc' = 15.7e9, data phase doubles so the tone sits at 2*100 kHz
        assert.ok(near(at("2RF-1LO"), 2 * 14.25e9 - 12.8e9 + 200e3, 2e3), `${at("2RF-1LO")}`);
    });
    it('should set product levels from loss, isolation and the spur table', () => {
        const p = run(), pw = (l) => p.power(8192, l).dbm;
        assert.ok(near(pw("diff"), -10 - 7, 0.05), `diff ${pw("diff")}`);
        assert.ok(near(pw("sum"), -10 - 7, 0.05));
        assert.ok(near(pw("RF leak"), -10 - 30, 0.05));
        assert.ok(near(pw("LO leak"), -35, 0.05));
        assert.ok(near(pw("1RF+2LO"), -10 - 7 - 55, 0.1));
        // a 3rd-order input product (n=3) rises 2 dB per dB relative to the wanted product
        const lo = run({}, { powerDbm: -20 }), hi = run({}, { powerDbm: -10 });
        const rel = (q) => q.power(8192, "3RF+1LO").dbm - q.power(8192, "diff").dbm;
        assert.ok(near(rel(hi) - rel(lo), 20, 0.2), `${rel(hi) - rel(lo)}`);
    });
    it('should suppress the unwanted product with a single-sideband mixer', () => {
        const p = run({ sideband: "usb", imageRejectDb: 25 });
        assert.ok(near(p.power(8192, "sum").dbm, -17, 0.05));
        assert.ok(near(p.power(8192, "diff").dbm, -17 - 25, 0.05));
    });
    it('should fold a negative difference about 0 Hz and mark the band inverted (high-side LO)', () => {
        const g = new block.Graph();
        g.add("rf", new block.ToneSource({ fc: 4.0e9, offset: 100e3, Fs: 1e6 }));
        g.add("mix", new block.Mixer({ loHz: 5.15e9, spurs: false }), ["rf"]);
        const p = g.probe("mix");
        g.run(8192);
        const d = p.bands.find(b => b.label === "diff");
        assert.equal(d.inverted, true);
        assert.equal(d.fc, 1.15e9);
        // the +100 kHz input tone is at 4.0001 GHz; 5.15 - 4.0001 = 1.1499 GHz: it moves DOWN as the input moves up
        assert.ok(near(peakFreq(p.psd({ band: "diff", nfft: 1024 })), 1.1499e9, 2e3));
    });
    it('should match a brute-force simulation of the real passband signal', () => {
        // Work in normalized units: baseband Fs = 1, real passband simulated at rate 16.
        const R = 16, fc = 2, lo = 5, N = 3000;
        const rng = new dsp.RNG(12);
        const x = new dsp.FIR(dsp.firwin(101, 0.05)).process(dsp.noise(N, 1, rng, "cf64"));   // narrowband, asymmetric spectrum
        const xs = new dsp.NCO().mix(x, 0.01, 1);                                              // push it off-center
        const meta = block.makeMeta({ Fs: 1, fc });
        const mixer = new block.Mixer({ loHz: lo, conversionLossDb: 20 * Math.log10(2), spurs: false, rfLeakDb: 200, loLeakDbm: -300 });
        const scene = mixer.process([[{ data: xs.astype("cf64"), meta }]], N);
        const band = (label) => scene.find(f => f.meta.label === label);

        // real signal r(t) = Re{x e^{j2 pi fc t}}, mixed with cos(2 pi lo t)
        const xu = dsp.resamplePoly(xs, R, 1), n = xu.size;
        const m = new Float64Array(n);
        for (let i = 0; i < n; i++) {
            const a = 2 * Math.PI * fc * i / R, r = xu.data[2 * i] * Math.cos(a) - xu.data[2 * i + 1] * Math.sin(a);
            m[i] = r * Math.cos(2 * Math.PI * lo * i / R);
        }
        const lp = new dsp.FIR(dsp.firwin(385, 0.15 / (R / 2)));
        const measure = (fAbs) => {
            const y = new rsl.ndarray(n, { dtype: "cf64" });
            for (let i = 0; i < n; i++) { const a = -2 * Math.PI * fAbs * i / R; y.data[2 * i] = m[i] * Math.cos(a); y.data[2 * i + 1] = m[i] * Math.sin(a); }
            const f = lp.process(y); lp.reset();
            return (k) => [2 * f.data[2 * (R * k + 192)], 2 * f.data[2 * (R * k + 192) + 1]];   // decimate, undo filter delay; x2: a real signal splits its envelope between +f and -f
        };
        const check = (label, fAbs, conj) => {
            const b = band(label), est = measure(fAbs);
            assert.equal(b.meta.inverted, conj, `${label} inverted`);
            assert.ok(near(b.meta.fc, fAbs, 1e-12), `${label} fc ${b.meta.fc}`);
            let err = 0, ref = 0;
            for (let k = 150; k < 2500; k++) {
                const [er, ei] = est(k);
                // our band holds data d with envelope conj(d) when inverted; physical envelope = er + j ei
                const dr = b.data.data[2 * k], di = conj ? -b.data.data[2 * k + 1] : b.data.data[2 * k + 1];
                err += (er - dr) ** 2 + (ei - di) ** 2; ref += dr ** 2 + di ** 2;
            }
            assert.ok(Math.sqrt(err / ref) < 0.03, `${label}: relative error ${Math.sqrt(err / ref)}`);
        };
        check("sum", fc + lo, false);          // 7: plain shifted copy
        check("diff", Math.abs(fc - lo), true); // 3: |2 - 5| is below 0, so it folds and the envelope is conjugated
    });
});

describe("rsl.block band filter and scenes", () => {
    it('should keep only the selected product and report the filter delay', () => {
        const g = new block.Graph();
        g.add("rf", new block.ToneSource({ fc: 14.25e9, offset: 5e6, Fs: 100e6, powerDbm: -10 }));
        g.add("mix", new block.Mixer({ loHz: 12.8e9 }), ["rf"]);
        g.add("bpf", new block.BandFilter({ centerHz: 1.45e9, bandwidthHz: 50e6, insertionLossDb: 2 }), ["mix"]);
        const p = g.probe("bpf");
        g.run(8192, 2048);
        assert.deepEqual(p.bands.map(b => b.label), ["diff"]);
        assert.ok(near(p.power(4096).dbm, -10 - 7 - 2 - 0.0, 0.5), `${p.power(4096).dbm}`);
        assert.ok(p.meta.delay > 0);
    });
    it('should shape a band by its absolute frequency', () => {
        const level = (offset) => {
            const g = new block.Graph();
            g.add("t", new block.ToneSource({ fc: 1.45e9, offset, Fs: 100e6, powerDbm: 0 }));
            g.add("f", new block.BandFilter({ centerHz: 1.45e9, bandwidthHz: 50e6, order: 4, insertionLossDb: 0 }), ["t"]);
            const p = g.probe("f"); g.run(6000, 1500);
            return p.power(3000).dbm;
        };
        assert.ok(near(level(10e6), 10 * Math.log10(1 / (1 + (10 / 25) ** 8)), 0.3));
        assert.ok(near(level(40e6), 10 * Math.log10(1 / (1 + (40 / 25) ** 8)), 0.6), `${level(40e6)}`);
        assert.ok(near(level(-40e6), level(40e6), 0.3), "symmetric about the center in absolute frequency");
    });
    it('should be asymmetric in baseband terms when the window is off-center', () => {
        const g = new block.Graph();      // window centered at 1.40 GHz, filter at 1.45 GHz: +25 MHz is the center, -25 MHz is far out
        const lvl = (offset) => {
            const gg = new block.Graph();
            gg.add("t", new block.ToneSource({ fc: 1.4e9, offset, Fs: 100e6 }));
            gg.add("f", new block.BandFilter({ centerHz: 1.45e9, bandwidthHz: 20e6, insertionLossDb: 0 }), ["t"]);
            const p = gg.probe("f"); gg.run(6000, 1500); return p.bands.length ? p.power(3000).dbm : -Infinity;
        };
        assert.ok(lvl(45e6) > -0.3, `${lvl(45e6)}`);
        assert.ok(lvl(-30e6) < -40, `${lvl(-30e6)}`);
        void g;
    });
    it('should drop bands that are fully outside the passband', () => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ fc: 3e9, Fs: 1e6 }));
        g.add("f", new block.BandFilter({ centerHz: 1e9, bandwidthHz: 50e6 }), ["t"]);
        const p = g.probe("f"); g.run(2000);
        assert.equal(p.bands.length, 0);
    });
    it('should add bands in the same window and keep others separate (Sum)', () => {
        const g = new block.Graph();
        g.add("a", new block.ToneSource({ fc: 1e9, offset: 1e4, powerDbm: -10 }));
        g.add("b", new block.ToneSource({ fc: 1e9, offset: -1e4, powerDbm: -10 }));
        g.add("c", new block.ToneSource({ fc: 2e9, powerDbm: -10 }));
        g.add("s", new block.Sum(), ["a", "b", "c"]);
        const p = g.probe("s"); g.run(4096);
        assert.equal(p.bands.length, 2);
        assert.ok(near(p.power(4096, 0).dbm, -10 + 3.01, 0.05));
        assert.ok(near(p.power(4096, 1).dbm, -10, 0.05));
    });
    it('should report the whole scene on the absolute axis, ordered by frequency', () => {
        const g = new block.Graph();
        g.add("rf", new block.ToneSource({ fc: 14.25e9, offset: 100e3, Fs: 1e6 }));
        g.add("mix", new block.Mixer({ loHz: 12.8e9 }), ["rf"]);
        const p = g.probe("mix"); g.run(8192);
        const sp = p.spectrum({ nfft: 256 });
        assert.ok(sp.length >= 5);
        for (let i = 1; i < sp.length; i++) assert.ok(sp[i].freq[0] >= sp[i - 1].freq[0]);
        assert.throws(() => p.power(10, "nope"), /no band labelled/);
    });
    it('should be chunk invariant through mixer and filter', () => {
        const build = () => {
            const g = new block.Graph();
            g.add("tx", new block.ModSource({ modulation: "16qam", sps: 8, symbolRate: 12.5e6, fc: 14.25e9, seed: 3, powerDbm: -10 }));
            // (both add thermal noise now, and a block with no seed has a stream of its own)
            g.add("mix", new block.Mixer({ loHz: 12.8e9, seed: 11 }), ["tx"]);
            g.add("bpf", new block.BandFilter({ centerHz: 1.45e9, bandwidthHz: 40e6, taps: 127, seed: 12 }), ["mix"]);
            return [g, g.probe("bpf", 1 << 14)];
        };
        const [g1, p1] = build(); g1.run(9000, 9000);
        const ref = Array.from(p1.latest(9000).data);
        for (const chunk of [1, 13, 500]) {
            const [g, p] = build(); g.run(9000, chunk);
            assertClose(Array.from(p.latest(9000).data), ref, { rtol: 1e-9, atol: 1e-9 }, `chunk ${chunk}`);
        }
    });
    it('should recover data through a high-side conversion once the inversion is undone', () => {
        const span = 16, sps = 8, seed = 6, c = dsp.constellation("qpsk");
        const g = new block.Graph();
        g.add("tx", new block.ModSource({ modulation: "qpsk", sps, spanSymbols: span, seed, fc: 4.0e9 }));
        g.add("mix", new block.Mixer({ loHz: 5.15e9, spurs: false }), ["tx"]);
        g.add("bpf", new block.BandFilter({ centerHz: 1.15e9, bandwidthHz: 100e6 }), ["mix"]);
        g.add("inv", new block.Orient(), ["bpf"]);
        g.add("mf", new block.FIRBlock(dsp.rrc(span * sps + 1, { sps, beta: 0.35 })), ["inv"]);
        const pInv = g.probe("bpf"), p = g.probe("mf", 1 << 17);
        g.run(8 * 1500);
        assert.equal(pInv.bands[0].inverted, true);
        const { i, q } = p.constellation();
        const syms = new rsl.ndarray(i.length, { dtype: "cf64" });
        let pw = 0; for (let k = 0; k < i.length; k++) pw += i[k] ** 2 + q[k] ** 2;
        const norm = Math.sqrt(pw / i.length);
        for (let k = 0; k < i.length; k++) { syms.data[2 * k] = i[k] / norm; syms.data[2 * k + 1] = q[k] / norm; }
        const rx = dsp.demap(syms, c);
        // the folded band comes out conjugated relative to the transmitted signal: Q (the second bit) is flipped
        const tx = new dsp.RNG(seed).bits(2 * 1500 + 2 * span).map((b, k) => k % 2 ? b ^ 1 : b);
        const lo = 4 * span, hi = 2 * 1400;
        assert.deepEqual(Array.from(rx.slice(lo, hi)), Array.from(tx.slice(lo - 2 * span, hi - 2 * span)));
    });
});
