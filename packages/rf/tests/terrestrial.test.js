// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Bands, antennas near the ground, external noise and terrestrial / HF paths (sources: docs/REFERENCES.md). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import { ndarray } from "@rsl/ndarray";
import * as rf from "@rsl/rf";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);
const C = 299792458, db = (x) => 10 * Math.log10(x), dbm = (w) => db(w) + 30;

/** modulated carrier -> blocks, run in chunks of `chunk`; returns the probe on the last block */
function run(blocks, { fc = 145e6, Rs = 100e3, powerDbm = 0, samples = 1 << 15, chunk = 4096 } = {}) {
    const g = new block.Graph();
    g.add("src", new block.ModSource({ symbolRate: Rs, sps: 8, fc, powerDbm, seed: 3 }));
    const ids = g.chain(blocks().map((b, i) => [`b${i}`, b]), "src");
    const last = ids[ids.length - 1], p = g.probe(last, samples);
    g.run(samples, chunk);
    return { g, p, last };
}
function chunkInvariant(blocks, opts = {}) {
    const a = run(blocks, { ...opts, chunk: 1 << 15 }).p.latest(1 << 15).data, b = run(blocks, { ...opts, chunk: 777 }).p.latest(1 << 15).data;
    assert.equal(a.length, b.length);
    let worst = 0, scale = 0;
    for (let i = 0; i < a.length; i++) { worst = Math.max(worst, Math.abs(a[i] - b[i])); scale = Math.max(scale, Math.abs(a[i])); }
    assert.ok(scale > 0 && worst <= 1e-4 * scale, `${worst} of ${scale}`);
}
/** the analytic spectrum against the samples: total power, 16-slice shape, noise temperature and delay */
function agree(blocks, { power = 0.3, shape = 1, ...opts } = {}) {
    const BINS = 512, { g, p, last } = run(blocks, { samples: 1 << 17, ...opts });
    const band = g.spectrum(BINS).get(last)[0], a = block.psdSpectrum([band])[0], s = p.spectrum({ nfft: BINS, segments: 200 })[0];
    near(a.powerDbm, s.powerDbm, power, "power");
    const slices = (x) => Array.from({ length: 16 }, (_, i) => db(x.dbmPerHz.slice(32 * i, 32 * i + 32).reduce((u, v) => u + 10 ** (v / 10), 0) / 32));
    const S = slices(s), A = slices(a), top = Math.max(...S);
    S.forEach((v, i) => { if (v > top - 40) near(A[i], v, shape, `slice ${i}`); });
    near(band.meta.delay, p.meta.delay, 1e-12, "delay");
    near(band.meta.noiseTemp, p.meta.noiseTemp, 0.01 * p.meta.noiseTemp + 1e-9, "noise temperature");
}

describe("frequency bands", () => {
    it('should name ITU and letter bands with an inclusive upper limit', () => {
        assert.deepEqual(rf.bandsOf(14.2e6), { itu: "HF", letter: undefined });
        assert.deepEqual(rf.bandsOf(30e6), { itu: "HF", letter: undefined });
        assert.equal(rf.bandsOf(145e6).itu, "VHF");
        assert.equal(rf.bandsOf(435e6).itu, "UHF");
        assert.deepEqual(rf.bandsOf(1.575e9), { itu: "UHF", letter: "L" });
        assert.deepEqual(rf.bandsOf(11.95e9), { itu: "SHF", letter: "X" });
        assert.deepEqual(rf.bandsOf(14.25e9), { itu: "SHF", letter: "Ku" });
    });
});

describe("delay line", () => {
    it('should delay a tone by a fractional number of samples', () => {
        const n = 400, f = 0.11, x = new ndarray(n, { dtype: "cf64" });
        for (let i = 0; i < n; i++) { x.data[2 * i] = Math.cos(2 * Math.PI * f * i); x.data[2 * i + 1] = Math.sin(2 * Math.PI * f * i); }
        const y = new rf.DelayLine(3.4).process(x), d = 3.4 + rf.DELAY_BULK;
        for (let i = 40; i < n; i++) {
            near(y.data[2 * i], Math.cos(2 * Math.PI * f * (i - d)), 2e-3);
            near(y.data[2 * i + 1], Math.sin(2 * Math.PI * f * (i - d)), 2e-3);
        }
    });
});

describe("ground and external noise", () => {
    it('should reflect like a perfect mirror, invert at grazing incidence and have a Brewster dip', () => {
        const perfect = rf.reflection(rf.ground("perfect"), 14e6, 20);
        assert.deepEqual([perfect.h, perfect.v], [[-1, 0], [1, 0]]);
        const soil = rf.ground("medium-dry-ground"), graze = rf.reflection(soil, 145e6, 0.001);
        near(graze.h[0], -1, 1e-3); near(graze.v[0], -1, 1e-2);
        // lossless limit: the vertical coefficient vanishes at atan(1 / sqrt(eps))
        const brewster = Math.atan(1 / Math.sqrt(15)) * 180 / Math.PI;
        assert.ok(Math.hypot(...rf.reflection(soil, 1e9, brewster).v) < 0.01);
        const vertical = rf.reflection(soil, 145e6, 90);
        near(vertical.h[0], -vertical.v[0], 1e-9);      // at normal incidence the two differ only by the sign convention
        assert.ok(Math.hypot(...rf.reflection(rf.ground("sea"), 7e6, 30).h) > 0.97);
        assert.throws(() => rf.ground("cheese"), /unknown ground/);
    });
    it('should give the ITU-R P.372 external noise figures', () => {
        near(rf.externalNoiseFigureDb("residential", 1e6), 72.5, 1e-9);
        near(rf.externalNoiseFigureDb("city", 10e6), 76.8 - 27.7, 1e-9);
        near(rf.externalNoiseFigureDb("galactic", 100e6), 52 - 46, 1e-9);
        near(rf.externalNoiseTempK("rural", 10e6), 290 * 10 ** ((67.2 - 27.7) / 10), 1e-6);
    });
    it('should know the range of each noise estimate', () => {
        const out = (e, mhz) => rf.externalNoiseExtrapolated(e, mhz * 1e6);
        for (const [e, top] of [["city", 900], ["residential", 250], ["rural", 250], ["quiet-rural", 30], ["galactic", 100]]) {
            assert.ok(!out(e, top) && out(e, top * 1.01) && out(e, 0.2), e);
        }
    });
});

describe("wire and Yagi antennas", () => {
    const f = 14.2e6;
    it('should have the textbook directivities', () => {
        near(db(rf.dipoleDirectivity(0.001)), 1.76, 0.01, "short dipole");
        near(db(rf.dipoleDirectivity(0.5)), 2.15, 0.01, "half-wave");
        near(db(rf.dipoleDirectivity(1)), 3.82, 0.02, "full-wave");
        near(rf.dipoleDirectivity(0.5, 0), 0, 1e-9, "null along the wire");
        near(new rf.WireAntenna().gainDbi(f), 2.15, 0.01);
        near(new rf.WireAntenna({ kind: "monopole" }).gainDbi(f), 5.16, 0.02);
        near(new rf.WireAntenna({ efficiency: 0.5 }).gainDbi(f), 2.15 - 3.0103, 0.01);
        near(new rf.WireAntenna().lengthAt(f), C / f / 2, 1e-9);
    });
    it('should radiate along the dipole axis only in the other polarization or not at all', () => {
        const h = new rf.WireAntenna();
        assert.ok(h.toward(f, 0, 90).gain < 1e-9, "horizontal dipole end-on");
        assert.ok(h.toward(f, 30, 90).gain > 0.1, "but it radiates upward past its ends, vertically polarized");
        assert.ok(Math.abs(h.toward(f, 30, 90).pol[2]) > 0.99);
        assert.ok(new rf.WireAntenna({ orientation: "vertical" }).toward(f, 90, 0).gain < 1e-9);
    });
    it('should show the ground-reflection lobes of a horizontal dipole over a perfect ground', () => {
        const half = new rf.WireAntenna({ heightM: C / f / 2, ground: "perfect" });
        // at half a wavelength: peak 6 dB up at 30 degrees, nulls at the horizon and overhead
        near(half.gainDbi(f, 30), 2.15 + 6.02, 0.02);
        assert.ok(half.toward(f, 0).gain < 1e-9 && half.toward(f, 90).gain < 1e-9 && half.toward(f, -5).gain === 0);
        const real = new rf.WireAntenna({ heightM: C / f / 2, ground: "medium-dry-ground" });
        assert.ok(real.gainDbi(f, 30) < half.gainDbi(f, 30) && real.gainDbi(f, 30) > 5);
    });
    it('should lose the low-angle radiation of a monopole over real ground', () => {
        const ideal = new rf.WireAntenna({ kind: "monopole", ground: "perfect" }), real = new rf.WireAntenna({ kind: "monopole", ground: "land" });
        near(ideal.gainDbi(f, 0), 5.16, 0.02);
        assert.ok(real.toward(f, 0.001).gain < 1e-3 && real.gainDbi(f, 25) < ideal.gainDbi(f, 25) - 1);
    });
    it('should follow the Yagi data-sheet pattern', () => {
        const y = new rf.YagiAntenna({ gainDbi: 13, eBeamwidthDeg: 40, hBeamwidthDeg: 50, frontToBackDb: 22 });
        near(y.gainDbi(145e6, 0, 0), 13, 1e-9);
        near(y.gainDbi(145e6, 0, 20), 10, 1e-9, "half the E beamwidth");
        near(y.gainDbi(145e6, 25, 0), 10, 1e-9, "half the H beamwidth");
        near(y.gainDbi(145e6, 0, 180), -9, 1e-9);
        const vertical = new rf.YagiAntenna({ gainDbi: 13, tiltDeg: 90, eBeamwidthDeg: 40, hBeamwidthDeg: 50 });
        near(vertical.gainDbi(145e6, 0, 25), 10, 1e-9);
        near(vertical.toward(145e6).coupling(rf.jones("linear", 0)), 0, 1e-12);
    });
    it('should tag bands whose external noise is extrapolated', () => {
        const tag = (noiseEnvironment, fc) => run(() => [new rf.WireAntenna({ role: "rx", noiseEnvironment })], { fc, Rs: 10e3, samples: 2048 }).p.meta.tags.approx;
        assert.equal(tag("rural", 145e6), undefined);
        assert.equal(tag("rural", 435e6), true);
        assert.equal(tag("city", 435e6), undefined);
        assert.equal(tag("none", 435e6), undefined);
    });
    it('should add external noise through its efficiency, in both engines', () => {
        const blocks = () => [new rf.WireAntenna({ role: "rx", noiseEnvironment: "rural", efficiency: 0.8 })];
        const { p } = run(blocks, { fc: 14.2e6, powerDbm: -300, Rs: 10e3 });
        const T = 0.8 * rf.externalNoiseTempK("rural", 14.2e6) + 0.2 * 290;
        near(p.meta.noiseTemp, T, 1e-6);
        near(p.power().dbm, dbm(rf.K_B * T * 80e3), 0.15);
        agree(blocks, { fc: 14.2e6, powerDbm: -300, Rs: 10e3 });
    });
});

describe("atmospheric noise", () => {
    const fam = (o = {}) => rf.atmosphericNoise({ latDeg: 40, lonDeg: -100, month: 7, utcHour: 6, freqHz: 3e6, ...o }).famDb;
    it('should fall with frequency, rise toward the tropics at night, and be continuous through the day', () => {
        assert.ok(fam({ freqHz: 0.5e6 }) > fam({ freqHz: 3e6 }) && fam({ freqHz: 3e6 }) > fam({ freqHz: 10e6 }) && fam({ freqHz: 10e6 }) > fam({ freqHz: 30e6 }));
        assert.ok(fam({ latDeg: 5, lonDeg: 100, utcHour: 12 }) > fam({ latDeg: 55, lonDeg: 10, utcHour: 12 }) + 5, "the tropics in the evening are noisier than the north");
        let worst = 0, last = fam({ utcHour: 0 });
        for (let h = 0.25; h <= 24; h += 0.25) { const v = fam({ utcHour: h }); worst = Math.max(worst, Math.abs(v - last)); last = v; }
        assert.ok(worst < 6, `largest step between 15-minute readings ${worst} dB`);
        near(fam({ utcHour: 0 }), fam({ utcHour: 24 }), 0.5, "wraps around");
        assert.ok(Number.isFinite(rf.atmosphericNoise({ latDeg: -90, lonDeg: 180, month: 12, utcHour: 23.9, freqHz: 10e3 }).famDb));
    });
    it('should be bracketed by its deciles and agree with Report 322 in size (tens of dB above kT0b at 1 MHz)', () => {
        const r = rf.atmosphericNoise({ latDeg: 30, lonDeg: 0, month: 7, utcHour: 20, freqHz: 1e6 });
        assert.ok(r.famDb > 40 && r.famDb < 90, `${r.famDb}`);
        assert.ok(r.duDb > 0 && r.dlDb > 0 && r.duDb < 30 && r.dlDb < 30, JSON.stringify(r));
    });
    it('should add to the antenna noise below 30 MHz as power, and not at all above', () => {
        const T = (atmosphericNoise, fc) => run(() => [new rf.WireAntenna({ role: "rx", atmosphericNoise, siteLatDeg: 40, siteLonDeg: -100, month: 7, utcHour: 6 })], { fc, powerDbm: -300, Rs: 10e3 }).p.meta.noiseTemp;
        near(T(true, 3e6) - T(false, 3e6), 290 * 10 ** (fam({ freqHz: 3e6 }) / 10), 1e-3 * T(true, 3e6));
        assert.equal(T(true, 100e6), T(false, 100e6));
    });
});

describe("terrestrial paths", () => {
    it('should compute great circles and the radio horizon', () => {
        const q = rf.greatCircle(0, 0, 0, 90);
        near(q.distanceM, Math.PI / 2 * rf.R_MEAN, 1); near(q.bearingDeg, 90, 1e-9);
        near(rf.greatCircle(10, 20, 11, 20).bearingDeg, 0, 1e-9);
        near(rf.radioHorizonM(100) / 1000, 4.12 * Math.sqrt(100), 0.05);
    });
    it('should compute knife-edge diffraction', () => {
        near(rf.knifeEdgeLossDb(0), 6.03, 0.01, "grazing");
        near(rf.knifeEdgeLossDb(-0.78), 0, 0.05);
        assert.equal(rf.knifeEdgeLossDb(-2), 0);
        near(rf.knifeEdgeLossDb(2.4), 20.6, 0.2);
        near(rf.knifeEdgeV(10, 1000, 1000, C), 10 * Math.sqrt(2 * 2 / 1000), 1e-12);
    });
    it('should find the dominant edge of a profile, including the Earth bulge', () => {
        const flat = (h) => [0, 2500, 5000, 7500, 10000].map(d => ({ distanceM: d, heightM: d === 7500 ? h : 0 }));
        const r = rf.terrainDiffraction(flat(120), 20, 20, 145e6);
        assert.equal(r.edge.distanceM, 7500);
        const bulge = 7500 * 2500 / (2 * 4 / 3 * rf.R_MEAN);
        near(r.v, rf.knifeEdgeV(120 + bulge - 20, 7500, 2500, 145e6), 1e-9);
        const path = new rf.TerrainPath({ txHeightM: 20, rxHeightM: 20 });
        path.profile = flat(120);
        near(path.lossDb(145e6), rf.fspl(10e3, 145e6) + r.lossDb, 1e-9);
        near(new rf.TerrainPath({ obstacleHeightM: 0 }).lossDb(145e6), rf.fspl(10e3, 145e6) + rf.knifeEdgeLossDb(0), 1e-9);
    });
    it('should give the Okumura-Hata losses and flag extrapolation', () => {
        const i = { freqHz: 900e6, distanceM: 5e3, baseHeightM: 50, mobileHeightM: 1.5, area: "urban" };
        const lf = Math.log10(900), a = (1.1 * lf - 0.7) * 1.5 - (1.56 * lf - 0.8);
        near(rf.hataLossDb(i), 69.55 + 26.16 * lf - 13.82 * Math.log10(50) - a + (44.9 - 6.55 * Math.log10(50)) * Math.log10(5), 1e-9);
        near(rf.hataLossDb(i), 146.9, 0.2);
        assert.ok(rf.hataLossDb({ ...i, area: "suburban" }) < rf.hataLossDb(i));
        assert.ok(rf.hataLossDb({ ...i, area: "open" }) < rf.hataLossDb({ ...i, area: "suburban" }));
        assert.ok(rf.hataValid(i) && !rf.hataValid({ ...i, freqHz: 2e9 }));
        const hata = () => [new rf.TerrainPath({ model: "hata", distanceM: 5e3, txHeightM: 50 })];
        assert.equal(run(hata, { fc: 900e6 }).p.meta.tags.approx, undefined);
        assert.equal(run(hata, { fc: 145e6 }).p.meta.tags.approx, true);
        agree(hata, { fc: 900e6 });
    });
    it('should follow the two-ray model near and far', () => {
        const path = (d, extra = {}) => new rf.TwoRayPath({ distanceM: d, txHeightM: 30, rxHeightM: 2, ground: "perfect", polarization: "horizontal", ...extra });
        const far = 40e3;
        near(path(far).lossDb(145e6), 40 * Math.log10(far) - 20 * Math.log10(30 * 2), 0.05, "fourth-power law");
        // a peak where the path difference is half a wavelength: 6 dB better than free space
        const d = 2 * 30 * 2 / (C / 145e6 / 2), p = path(d);
        near(p.lossDb(145e6), rf.fspl(p.rays(145e6).directM, 145e6) - 6.02, 0.05);
        const { p: probe } = run(() => [path(d)]);
        near(probe.power().dbm, -p.lossDb(145e6), 0.1);
        assert.ok(path(far, { ground: "land", polarization: "auto" }).lossDb(145e6, [0, 0, 1, 0]) !== path(far, { ground: "land" }).lossDb(145e6, [1, 0, 0, 0]));
    });
    it('should be frequency selective over a long reflection, the same in both engines and however chunked', () => {
        // a high-sited link: 2 km apart, 1 km up, extra path about 828 m = 2.8 us
        const blocks = () => [new rf.TwoRayPath({ distanceM: 2e3, txHeightM: 1000, rxHeightM: 1000, ground: "sea" })];
        agree(blocks, { Rs: 500e3 });
        chunkInvariant(blocks, { Rs: 500e3 });
    });
});

describe("HF skywave", () => {
    it('should compute hop geometry and the maximum usable frequency', () => {
        const h = rf.skywaveHop(1500e3, 300e3);
        // check against the triangle: station, reflection point, Earth's center
        const a = 750e3 / rf.R_MEAN, R = rf.R_MEAN, top = R + 300e3;
        near(h.pathM, 2 * Math.hypot(top * Math.sin(a), top * Math.cos(a) - R), 1e-3);
        near(h.incidenceDeg, 90 - h.elevationDeg - a * 180 / Math.PI, 1e-9);
        assert.ok(h.feasible && h.incidence100Deg > h.incidenceDeg);
        assert.ok(!rf.skywaveHop(6000e3, 300e3).feasible && rf.skywaveHop(6000e3, 300e3, 2).feasible);
        near(rf.mufHz(7e6, 60), 14e6, 1e-3);
    });
    it('should absorb more by day, at high solar activity and at low frequencies', () => {
        const i = { freqHz: 7e6, incidence100Deg: 70, sunspot: 100, zenithDeg: 0 };
        near(rf.absorptionDb(i), 677.2 * 1.37 / Math.cos(70 * Math.PI / 180) / (8.4 ** 1.98 + 10.2), 1e-9);
        assert.ok(rf.absorptionDb({ ...i, zenithDeg: 70 }) < rf.absorptionDb(i));
        assert.ok(rf.absorptionDb({ ...i, freqHz: 14e6 }) < rf.absorptionDb(i) / 2);
        assert.ok(rf.absorptionDb({ ...i, zenithDeg: 120 }) < 0.05 * rf.absorptionDb(i));
    });
    it('should carry frequencies below the MUF and lose those above it', () => {
        const path = new rf.SkywavePath({ distanceM: 1500e3, foF2Hz: 7e6 });
        assert.ok(path.open(14e6) && !path.open(28e6));
        near(run(() => [new rf.SkywavePath()], { fc: 14.1e6, Rs: 2400 }).p.power().dbm, -path.lossDb(14.1e6), 0.1);
        const g = new block.Graph();
        g.add("s", new block.ModSource({ symbolRate: 2400, fc: 28e6 }));
        g.add("p", new rf.SkywavePath(), ["s"]);
        g.run(1024);
        assert.equal(g.output("p").length, 0);
        assert.equal(g.spectrum(64).get("p").length, 0);
        agree(() => [new rf.SkywavePath()], { fc: 14.1e6, Rs: 2400 });
    });
    it('should list the ITU-R F.1487 conditions', () => {
        assert.deepEqual(rf.HF_CONDITIONS["mid-moderate"], { delayMs: 1, dopplerSpreadHz: 0.5 });
        assert.deepEqual(new rf.HfChannel({ condition: "high-disturbed" }).condition, { delayMs: 7, dopplerSpreadHz: 30 });
        assert.deepEqual(new rf.HfChannel({ condition: "custom", delayMs: 3, dopplerSpreadHz: 2 }).condition, { delayMs: 3, dopplerSpreadHz: 2 });
    });
    it('should fade as a Rayleigh process of unit mean power with the requested Doppler spread', () => {
        // a tone through one path shows the tap gain itself
        const Fs = 8000, spread = 20, n = 1 << 19;
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ powerDbm: 0, Fs, fc: 14e6, offset: 0 }));
        g.add("c", new rf.HfChannel({ condition: "custom", paths: 1, dopplerSpreadHz: spread, seed: 11 }), ["t"]);
        const p = g.probe("c", n); g.run(n, 4096);
        const x = p.latest(n - 100).data, power = new Float64Array(x.length / 2);
        for (let i = 0; i < power.length; i++) power[i] = (x[2 * i] ** 2 + x[2 * i + 1] ** 2) / 1e-3;
        const mean = power.reduce((s, v) => s + v, 0) / power.length;
        near(mean, 1, 0.1, "mean power");
        near(power.filter(v => v < 0.1).length / power.length, 1 - Math.exp(-0.1), 0.025, "Rayleigh: P(power < -10 dB)");
        // autocorrelation of a Gaussian spectrum: exp(-2 (pi sigma tau)^2), sigma = spread / 2
        const lag = Math.round(0.02 * Fs);
        let re = 0;
        for (let i = 0; i + lag < power.length; i++) re += x[2 * i] * x[2 * (i + lag)] + x[2 * i + 1] * x[2 * (i + lag) + 1];
        near(re / (power.length - lag) / 1e-3, Math.exp(-2 * (Math.PI * spread / 2 * lag / Fs) ** 2), 0.07, "autocorrelation");
    });
    it('should pass the signal unchanged apart from the delay when fading is off', () => {
        const { p } = run(() => [new rf.HfChannel({ condition: "none", lossDb: 3 })], { fc: 14.1e6, Rs: 2400 });
        const clean = run(() => [new block.Gain({ gainDb: -3 })], { fc: 14.1e6, Rs: 2400 }).p;
        const a = p.latest(4000).data, b = clean.latest(4000 + rf.DELAY_BULK).data;
        for (let i = 0; i < a.length; i++) near(a[i], b[i], 1e-6);
    });
    it('should not depend on chunking and should average to the analytic spectrum', () => {
        const blocks = () => [new rf.HfChannel({ condition: "custom", delayMs: 0.5, dopplerSpreadHz: 200, dopplerShiftHz: 5, lossDb: 6, seed: 2 })];
        chunkInvariant(blocks, { fc: 14.1e6, Rs: 2400 });
        agree(blocks, { fc: 14.1e6, Rs: 2400, power: 0.5, shape: 1.5 });
    });
});

describe("terrestrial end-to-end links", () => {
    /** simulated C/N from a run with the signal and one with the noise alone */
    function cn(build, Rs, samples = 1 << 17) {
        const power = (powerDbm) => {
            const g = new block.Graph(), last = build(g, powerDbm), p = g.probe(last, samples);
            g.run(samples, 4096);
            return { watts: p.power().watts, Fs: p.meta.Fs };
        };
        const s = power(30), n = power(-300);
        return db((s.watts - n.watts) / (n.watts * Rs / n.Fs));
    }
    it('VHF over reflecting ground should match the budget within 0.5 dB', () => {
        const Rs = 25e3, f = 145e6;
        const tx = () => new rf.YagiAntenna({ gainDbi: 10 }), path = () => new rf.TwoRayPath({ distanceM: 15e3, txHeightM: 40, rxHeightM: 10 });
        const rx = () => new rf.YagiAntenna({ role: "rx", gainDbi: 10, noiseEnvironment: "residential" });
        const sim = cn((g, powerDbm) => {
            g.add("s", new block.ModSource({ symbolRate: Rs, sps: 8, fc: f, powerDbm }));
            return g.chain([["tx", tx()], ["path", path()], ["rx", rx()], ["lna", new rf.Amplifier({ gainDb: 20, nfDb: 2 })]], "s")[3];
        }, Rs);
        const T = rf.systemTemp(rf.externalNoiseTempK("residential", f), [{ kind: "amp", gainDb: 20, nfDb: 2 }]);
        const want = rf.linkBudget({ eirpDbw: 0 + 10, pathLossDb: path().lossDb(f), gOverTDbK: 10 - db(T), symbolRate: Rs, bitsPerSymbol: 2 });
        near(sim, want.cnDb, 0.5);
    });
    it('HF one-hop skywave should match the budget within 0.5 dB', () => {
        const Rs = 2400, f = 14.1e6, hop = new rf.SkywavePath().hop();
        const dipole = (role) => new rf.WireAntenna({ role, heightM: 10, ground: "land", elevationDeg: hop.elevationDeg, noiseEnvironment: "rural" });
        const sim = cn((g, powerDbm) => {
            g.add("s", new block.ModSource({ symbolRate: Rs, sps: 8, fc: f, powerDbm }));
            return g.chain([["tx", dipole("tx")], ["path", new rf.SkywavePath()], ["rx", dipole("rx")]], "s")[2];
        }, Rs);
        const gain = dipole("tx").gainDbi(f), T = rf.externalNoiseTempK("rural", f);
        const want = rf.linkBudget({ eirpDbw: gain, pathLossDb: new rf.SkywavePath().lossDb(f), gOverTDbK: gain - db(T), symbolRate: Rs, bitsPerSymbol: 2 });
        near(sim, want.cnDb, 0.5);
    });
});
