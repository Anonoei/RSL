// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";

const K_B = 1.380649e-23, T0 = 290, Fs = 1e6;
const near = (a, b, tol, what = "") => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${what}: ${a} is not within ${100 * tol} % of ${b}`);
/** a tone so weak that all that is left in a band is the noise a block adds */
const quiet = (noiseTemp = 0) => new block.ToneSource({ fc: 1e9, offset: 0, Fs, powerDbm: -300 });
const frame = (src, n = 1 << 16, noiseTemp = 0) => { const f = src.generate(n); f.meta = block.withMeta(f.meta, { noiseTemp }); return f; };
const power = (f) => { let s = 0; for (let i = 0; i < f.data.size; i++) s += f.data.data[2 * i] ** 2 + f.data.data[2 * i + 1] ** 2; return s / f.data.size; };
const band = (scene, label) => scene.find(f => f.meta.label === label);
const psdBand = (scene, label) => scene.find(b => b.meta.label === label);
/** a spectrum band holding only noise, of the given temperature */
const noisy = (fc, T, Fsb = Fs, bins = 64) => block.addNoise(block.emptyBand(block.makeMeta({ Fs: Fsb, fc, noiseTemp: T }), bins), K_B * T);

describe("rsl.block mixer noise", () => {
    const mixer = (p = {}) => new block.Mixer({ loHz: 5e9, spurs: false, rfLeakDb: 200, loLeakDbm: -200, ...p });
    const loss = 10 ** 0.7;

    it('should add the noise of a passive: its figure follows its conversion loss unless set', () => {
        const m = mixer(), T = T0 * (1 - 1 / loss);
        const sum = band(m.process([[frame(quiet())]], 1 << 16), "sum");
        near(power(sum), K_B * T * Fs, 0.03, "sample path");
        near(sum.meta.noiseTemp, T, 1e-9, "temperature");
        const spectrum = m.psd([[block.emptyBand(block.makeMeta({ Fs, fc: 1e9 }), 64)]], 64);
        const b = psdBand(spectrum, "sum");
        near(block.psdPower(b, "noise"), K_B * T * Fs, 1e-9, "spectrum path");
        near(b.meta.noiseTemp, T, 1e-9);
    });
    it('should pass the input noise through its loss and add its own, as a passive at the reference temperature does', () => {
        const sum = band(mixer().process([[frame(quiet(), 1 << 12, 100)]], 1 << 12), "sum");
        near(sum.meta.noiseTemp, 100 / loss + T0 * (1 - 1 / loss), 1e-9);
        const b = psdBand(mixer().psd([[noisy(1e9, 100)]], 64), "sum");
        near(b.meta.noiseTemp, 100 / loss + T0 * (1 - 1 / loss), 1e-9);
        near(block.psdPower(b, "noise"), K_B * (100 / loss + T0 * (1 - 1 / loss)) * Fs, 1e-9, "its input noise is in the spectrum too");
    });
    it('should take another figure when told to', () => {
        const m = mixer({ nfFollowsLoss: false, nfDb: 3 }), T = T0 * (10 ** 0.3 - 1) / loss;
        near(band(m.process([[frame(quiet())]], 1 << 16), "sum").meta.noiseTemp, T, 1e-9);
        near(power(band(m.process([[frame(quiet())]], 1 << 16), "diff")), K_B * T * Fs, 0.03, "both wanted products carry it");
        const lossless = mixer({ conversionLossDb: 0 });
        assert.equal(band(lossless.process([[frame(quiet())]], 1024), "sum").meta.noiseTemp, 0, "a lossless passive adds nothing");
    });
    it('should convert the noise at the image too when told to: double for a double-sideband mixer, less with image rejection', () => {
        const own = T0 * (1 - 1 / loss);
        for (const [params, factor] of [[{}, 0], [{ imageNoise: true }, 1], [{ imageNoise: true, sideband: "usb", imageRejectDb: 20 }, 0.01], [{ imageNoise: true, sideband: "lsb", imageRejectDb: 20 }, 0.01]]) {
            const want = 100 / loss * (1 + factor) + own;
            near(band(mixer(params).process([[frame(quiet(), 1 << 12, 100)]], 1 << 12), "sum").meta.noiseTemp, want, 1e-9, JSON.stringify(params));
            near(psdBand(mixer(params).psd([[noisy(1e9, 100)]], 64), "diff").meta.noiseTemp, want, 1e-9, "spectrum " + JSON.stringify(params));
        }
        // the sample path really carries it
        const m = mixer({ imageNoise: true }), T = 100 / loss + own;
        near(power(band(m.process([[frame(quiet(), 1 << 16, 100)]], 1 << 16), "sum")), K_B * T * Fs, 0.05, "the power of the noise the mixer adds, image included (the input noise is only a temperature on a quiet frame)");
    });
    it('should add no noise to leakage and spurs', () => {
        const m = mixer({ spurs: true, rfLeakDb: 30, loLeakDbm: -35 });
        for (const label of ["RF leak", "LO leak"]) {
            const b = band(m.process([[frame(quiet(), 4096)]], 4096), label);
            assert.ok(b, label);
            assert.ok(b.meta.noiseTemp < 1e-6 || label === "RF leak", label);
        }
    });
    it('should give the same noise whatever the chunk size', () => {
        const run = (chunk) => {
            const g = new block.Graph();
            g.add("t", quiet()).add("m", mixer({ seed: 5 }), ["t"]);
            const p = g.probe("m", 1 << 17);
            g.run(1 << 15, chunk);
            return Array.from(p.latest(1 << 15).data);
        };
        assert.deepEqual(run(1000), run(4096));
    });
});

describe("rsl.block noise temperature when bands are combined", () => {
    it('should add the temperatures of bands that add, since their noise powers do', () => {
        const a = { data: frame(quiet(), 64).data, meta: block.makeMeta({ Fs, fc: 1e9, noiseTemp: 100 }) };
        const b = { data: frame(quiet(), 64).data, meta: block.makeMeta({ Fs, fc: 1e9, noiseTemp: 50 }) };
        assert.equal(block.combine([a, b])[0].meta.noiseTemp, 150);
        assert.equal(block.combinePsd([noisy(1e9, 100), noisy(1e9, 50)])[0].meta.noiseTemp, 150);
        assert.equal(block.combine([a, { ...b, meta: block.makeMeta({ Fs, fc: 2e9, noiseTemp: 50 }) }]).map(f => f.meta.noiseTemp).join(), "100,50", "bands that do not add keep their own");
    });
    it('should agree with the noise the bands really hold, in samples and in the spectrum', () => {
        const x = new block.Awgn({ noiseDbm: -100, seed: 1 }), y = new block.Awgn({ noiseDbm: -100, seed: 2 });
        const g = new block.Graph();
        g.add("a", quiet()).add("x", x, ["a"]).add("b", quiet(), []).add("y", y, ["b"]).add("s", new block.Sum(), ["x", "y"]);
        const p = g.probe("s", 1 << 16);
        g.run(1 << 15, 4096);
        const k = 1.380649e-23, T = 2 * 1e-13 / (k * Fs);
        near(p.meta.noiseTemp, T, 1e-6, "temperature of the sum");
        let s = 0; const d = p.latest(1 << 15).data;
        for (let i = 0; i < d.length / 2; i++) s += d[2 * i] ** 2 + d[2 * i + 1] ** 2;
        near(s / (d.length / 2), 2e-13, 0.05, "the noise power of the sum, in samples");
    });
});

describe("rsl.block band-pass filter noise", () => {
    it('should add the noise of its loss by default, as every other passive does', () => {
        const f = new block.BandFilter({ centerHz: 1e9, bandwidthHz: 2e6, insertionLossDb: 3, taps: 63 });
        const L = 10 ** 0.3, out = f.process1({ ...frame(quiet(), 1 << 13, 100) });
        near(out.meta.noiseTemp, 100 / L + T0 * (1 - 1 / L), 1e-9);
        const b = f.psd1(noisy(1e9, 100, 4e6, 256));
        near(b.meta.noiseTemp, 100 / L + T0 * (1 - 1 / L), 1e-9);
        assert.equal(new block.BandFilter({ centerHz: 1e9, bandwidthHz: 2e6, insertionLossDb: 3, physTempK: 0 }).process1(frame(quiet(), 1 << 13, 100)).meta.noiseTemp, 100 / L, "0 K still gives the ideal, noiseless loss");
    });
});

describe("rsl.block bands that overlap without adding", () => {
    const sample = (fc, Fsb = Fs) => ({ data: frame(quiet(), 64).data, meta: block.makeMeta({ Fs: Fsb, fc }) });
    it('should tag two bands that cover the same frequencies in different windows, since they are not added', () => {
        const scene = block.combine([sample(1e9), sample(1.0004e9)]);
        assert.equal(scene.length, 2);
        for (const f of scene) assert.match(String(f.meta.tags.approx), /overlap/, `${f.meta.fc}`);
        const spectrum = block.combinePsd([noisy(1e9, 0), noisy(1.0004e9, 0)]);
        for (const b of spectrum) assert.match(String(b.meta.tags.approx), /overlap/);
    });
    it('should leave alone bands that only touch, are far apart, or add', () => {
        for (const scene of [block.combine([sample(1e9), sample(1.001e9)]), block.combine([sample(1e9), sample(2e9)]), block.combine([sample(1e9), sample(1e9)])]) {
            for (const f of scene) assert.equal(f.meta.tags.approx, undefined, `${scene.length} bands at ${f.meta.fc}`);
        }
    });
    it('should keep a tag that a band came with', () => {
        const a = sample(1e9); a.meta = block.withMeta(a.meta, { tags: { approx: "its own reason" } });
        const scene = block.combine([a, sample(1.0004e9)]);
        assert.match(String(scene[0].meta.tags.approx), /its own reason/);
        assert.match(String(scene[0].meta.tags.approx), /overlap/);
    });
});
