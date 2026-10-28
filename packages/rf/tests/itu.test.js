// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Values checked against the ITU-R Recommendations cited in src/propagation/itu.ts */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (+/- ${tol})`);

describe("ITU-R P.838-3 rain", () => {
    // Table 5: frequency GHz, kH, alphaH, kV, alphaV
    const table = [[1, 0.0000259, 0.9691, 0.0000308, 0.8592], [4, 0.0001071, 1.6009, 0.0002461, 1.2476], [6, 0.0007056, 1.5900, 0.0004878, 1.5728],
        [12, 0.02386, 1.1825, 0.02455, 1.1216], [14, 0.03738, 1.1396, 0.04126, 1.0646], [20, 0.09164, 1.0568, 0.09611, 0.9847],
        [30, 0.2403, 0.9485, 0.2291, 0.9129], [50, 0.6600, 0.8084, 0.6472, 0.7871], [100, 1.3671, 0.6815, 1.3680, 0.6765]];
    it('should reproduce the tabulated coefficients', () => {
        for (const [f, kH, aH, kV, aV] of table) {
            const h = rf.rainCoefficients(f * 1e9, 0, 0), v = rf.rainCoefficients(f * 1e9, 0, 90);
            near(h.k / kH, 1, 0.002, `kH ${f}`); near(h.alpha, aH, 2e-4, `aH ${f}`);
            near(v.k / kV, 1, 0.002, `kV ${f}`); near(v.alpha, aV, 2e-4, `aV ${f}`);
        }
    });
    it('should grow with rain rate, frequency and lower elevation on a slant path', () => {
        const base = { freqHz: 12e9, elevationDeg: 40, latDeg: 45, rate001: 35, rainHeightKm: 3 };
        const a = rf.rainAttenuationDb(base);
        assert.ok(a > 4 && a < 10, `${a} dB at Ku`);
        assert.ok(rf.rainAttenuationDb({ ...base, freqHz: 20e9 }) > 1.8 * a);
        assert.ok(rf.rainAttenuationDb({ ...base, elevationDeg: 10 }) > a);
        assert.ok(rf.rainAttenuationDb({ ...base, percent: 0.1 }) < a / 2);
        assert.ok(rf.rainAttenuationDb({ ...base, percent: 0.001 }) > a);
        assert.equal(rf.rainAttenuationDb({ ...base, stationHeightKm: 4 }), 0);
    });
    it('should lose cross-polar isolation as the fade deepens', () => {
        const x = (a) => rf.rainXpdDb(12e9, 40, a, 45);
        assert.ok(x(1) > x(5) && x(5) > x(15) && x(5) > 10 && x(5) < 35, `${x(1)} ${x(5)} ${x(15)}`);
        assert.ok(rf.rainXpdDb(12e9, 40, 5, 0) > x(5) + 10, "linear aligned with the drops does better than circular");
    });
});

describe("ITU-R P.676 and P.840", () => {
    it('should give the textbook sea-level specific attenuation', () => {
        const total = (f) => { const g = rf.gasSpecificDbPerKm(f * 1e9, 1013.25, 288.15, 7.5); return g.oxygen + g.water; };
        near(total(60), 15.0, 1.0, "oxygen complex");
        near(total(22.235), 0.19, 0.03, "water line");
        near(total(10), 0.015, 0.004);
        assert.ok(total(22.235) > total(18) && total(22.235) > total(28));
    });
    it('should integrate to typical zenith values', () => {
        near(rf.gasAttenuationDb(12e9, 90), 0.08, 0.03);
        near(rf.gasAttenuationDb(30e9, 90), 0.23, 0.08);
        near(rf.gasAttenuationDb(12e9, 30), 2 * rf.gasAttenuationDb(12e9, 90), 1e-9);
    });
    it('should attenuate in cloud as frequency rises', () => {
        // liquid water coefficient near 0 C is about 0.1 to 0.2 at 12 GHz and about 0.8 at 30 GHz
        near(rf.cloudKl(30e9, 273.75), 0.8, 0.15);
        assert.ok(rf.cloudAttenuationDb(30e9, 40, 0.5) > 4 * rf.cloudAttenuationDb(12e9, 40, 0.5));
    });
    it('should scintillate more at low elevation and with a small dish', () => {
        const a = (p) => rf.scintillationFadeDb({ freqHz: 14e9, elevationDeg: 20, diameterM: 1.2, nWet: 60, percent: 1, ...p });
        assert.ok(a({}) > 0.1 && a({}) < 2, `${a({})}`);
        assert.ok(a({ elevationDeg: 7 }) > 2 * a({}) && a({ diameterM: 10 }) < a({}) && a({ percent: 0.1 }) > a({}));
    });
});

describe("polarization and path effects", () => {
    const path = (stage, pol = [1, 0, 0, 0], fc = 1.5e9) => stage.process1({ data: new block.ToneSource().generate(4).data, meta: block.makeMeta({ Fs: 1e6, fc, pol }) }).meta;
    it('should rotate linear polarization by the Faraday angle', () => {
        const s = new rf.Ionosphere({ tecu: 100, fieldUt: 50 }), m = path(s, [1, 0, 0, 0], 1e9);
        near(s.rotationDeg(1e9), 2.36e-14 * 5e-5 * 1e18 * 180 / Math.PI, 1e-9);
        near(Math.atan2(m.pol[2], m.pol[0]) * 180 / Math.PI, s.rotationDeg(1e9), 1e-9);
        near(m.delay, 1.345e-7 * 1e18 / 1e18, 1e-12);
    });
    it('should leak the requested share into the orthogonal polarization', () => {
        for (const pol of ["linear", "rhcp"]) {
            const p = rf.jones(pol, 30, 0), m = path(new rf.Depolarizer({ xpdDb: 20, phaseDeg: 35 }), p);
            const dot = (a, b) => [a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], a[0] * b[1] - a[1] * b[0] + a[2] * b[3] - a[3] * b[2]];
            const co = Math.hypot(...dot(p, m.pol)) ** 2;
            near(10 * Math.log10(co / (1 - co)), 20, 1e-6, pol);
        }
    });
    it('should fade and enhance a low-elevation path periodically', () => {
        const m = new rf.LowElevationMultipath({ elevationDeg: 3, heightM: 30, ground: "perfect", discriminationDb: 6 });
        const levels = Array.from({ length: 400 }, (_, i) => m.transfer(12e9 + i * 1e6)[0]);
        near(Math.max(...levels), 1 + 10 ** -0.3, 0.01); near(Math.min(...levels), 1 - 10 ** -0.3, 0.01);
        near(m.excessDelayS, 2 * 30 * Math.sin(3 * Math.PI / 180) / 299792458, 1e-15);
    });
});

describe("interference", () => {
    const dish = () => new rf.Antenna({ role: "rx", diameterM: 1.2, pattern: "envelope", antennaTempK: 40 });
    it('should discriminate against adjacent satellites by the antenna pattern', () => {
        const a = dish(), d2 = rf.offAxisDiscriminationDb(a, 12e9, 3);
        near(d2, a.effectiveGainDbi(12e9, 0) - (32 - 25 * Math.log10(3)), 0.5);
        near(rf.adjacentSatelliteCiDb(a, 12e9, [{ separationDeg: 3 }, { separationDeg: -3 }]), d2 - 10 * Math.log10(2), 1e-9);
    });
    /** received C/(N+I) in the symbol-rate bandwidth for a wanted carrier, neighbours and noise, from both engines */
    it('should agree with the simulated total C/(N+I) within 0.5 dB', () => {
        const Rs = 1e6, sps = 8, g = new block.Graph();
        const carrier = (id, p) => g.add(id, new block.ModSource({ symbolRate: Rs, sps, powerDbm: -80, fc: 12e9, ...p }));
        carrier("want", {}); carrier("asi", { seed: 5 }); carrier("aci", { seed: 9 });
        g.add("aciShift", new block.FreqShift({ shiftHz: 1.2e6 }), ["aci"]);
        const rx = (id, from, p) => g.add(id, new rf.Antenna({ role: "rx", diameterM: 1.2, pattern: "envelope", antennaTempK: 100, ...p }), [from]);
        rx("rw", "want", {}); rx("ra", "asi", { pointingErrorDeg: 2.5, noiseless: true }); rx("rc", "aciShift", { noiseless: true });
        g.add("sum", new block.Sum(), ["rw", "ra", "rc"]);
        const a = g.block("rw");
        // analytic budget
        const cDbm = -80 + a.effectiveGainDbi(12e9, 0), cn = cDbm - 10 * Math.log10(rf.K_B * 100 * Rs) - 30;
        const budget = rf.totalCniDb({ cnDownDb: cn, cAsiDb: rf.adjacentSatelliteCiDb(a, 12e9, [{ separationDeg: 2.5 }]),
            cAciDb: rf.adjacentChannelCiDb({ symbolRate: Rs, rolloff: 0.35, spacingHz: 1.2e6 }) });
        // matched-filtered simulation: wanted power against everything else
        const scenes = g.spectrum(4096);
        const through = (id) => {
            const b = scenes.get(id)[0], n = b.signal.length;
            let s = 0;
            for (let k = 0; k < n; k++) {
                const f = (k - n / 2) * b.meta.Fs / n, x = Math.abs(f) / Rs, lo = 0.325, hi = 0.675;
                const w = x <= lo ? 1 : x >= hi ? 0 : 0.5 * (1 + Math.cos(Math.PI / 0.35 * (x - lo)));
                s += w * (b.signal[k] + b.noise[k] + b.distortion[k]) * b.meta.Fs / n;
            }
            return s;
        };
        const total = through("sum"), wanted = through("rw") - rf.K_B * 100 * Rs;
        // the wanted carrier through the raised-cosine weighting keeps this share of its power
        const share = wanted / 10 ** ((cDbm - 30) / 10), measured = 10 * Math.log10(10 ** ((cDbm - 30) / 10) / (total - wanted));
        assert.ok(share > 0.85 && share <= 1.001, `${share}`);
        near(measured, budget, 0.5, "C/(N+I)");
    });
    it('should raise the noise temperature during a sun outage', () => {
        const t = rf.sunNoiseTempK(12e9, 1.5);
        assert.ok(t > 1000 && t < 3000, `${t}`);
        assert.ok(rf.sunNoiseTempK(12e9, 1.5, 1) < t / 2 && rf.sunNoiseTempK(12e9, 1.5, 5) < 1);
        assert.ok(rf.sunNoiseTempK(12e9, 0.1) > 0.95 * rf.sunBrightnessK(12e9), "a narrow beam sees only the Sun");
        const g = new block.Graph();
        g.add("s", new block.ToneSource({ powerDbm: -150, Fs: 1e6, fc: 12e9 }));
        const rx = new rf.Antenna({ role: "rx", antennaTempK: 40, sunSeparationDeg: 0 });
        g.add("x", rx, ["s"]); g.step(16);
        near(g.output("x")[0].meta.noiseTemp, 40 + rf.sunNoiseTempK(12e9, rx.beamwidthDeg(12e9)), 1e-6);
    });
});
