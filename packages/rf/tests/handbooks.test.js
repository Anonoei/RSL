// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Worked examples and formulas from the ITU handbooks listed in docs/REFERENCES.md. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);
const C = 299792458, db = (x) => 10 * Math.log10(x);

/** metadata after a tone has passed through `blocks` (analytic engine) */
function metaAfter(blocks) {
    const g = new block.Graph();
    g.add("t", new block.ToneSource({ powerDbm: -100, Fs: 1e6, fc: 12e9 }));
    const ids = g.chain(blocks.map((b, i) => [`b${i}`, b]), "t");
    return g.spectrum(64).get(ids[ids.length - 1])[0].meta;
}

describe("Handbook on Satellite Communications (HDB-42)", () => {
    it('should give the free-space losses of its link-budget examples (2.3.2, 2.3.3)', () => {
        for (const [ghz, loss, tol] of [[6, 199.75, 0.02], [14, 207.1, 0.05], [4, 196.2, 0.05], [11, 205, 0.05]]) {
            near(rf.fspl(38607e3, ghz * 1e9), loss, tol, `${ghz} GHz`);
        }
    });
    it('should reproduce the table of added antenna noise temperature (7.2.1.2)', () => {
        // feeder loss 0.1 dB, sky 15 K, atmosphere at 270 K
        const temp = (atmDb) => metaAfter([
            new rf.ThermalNoise({ tempK: 15 }), new rf.Atmosphere({ gasDb: atmDb, mediumTempK: 270, noiseMode: "direct" }),
            new rf.Attenuator({ lossDb: 0.1 }),
        ]).noiseTemp;
        for (const [atm, added] of [[0.5, 27], [1, 51], [2, 92], [3, 124], [5, 170]]) near(temp(atm) - temp(0), added, 1, `${atm} dB`);
    });
    it('should lose 0.2 dB to a surface error of 0.017 wavelengths (7.2.3.2, eq. 4)', () => {
        const f = 6e9, mm = 0.017 * C / f * 1e3;
        near(db(rf.ruzeFactor(mm, f)), -0.2, 0.005);
        near(db(rf.ruzeFactor(mm, f)), -686 * 0.017 ** 2, 0.001);
    });
    it('should back off about 3.5 dB at the output for 8 dB at the input (2.1.5, satellite amplifiers)', () => {
        const model = rf.salehModel(1, 1), out = 20 * Math.log10(model(10 ** (-8 / 20))[0]);
        near(out, -3.5, 0.3);
    });
});

describe("Earth-space propagation handbook (HDB-27)", () => {
    it('should give the sky noise of the rain example (4.4): 7 dB at 260 K', () => {
        near(metaAfter([new rf.Atmosphere({ gasDb: 7, mediumTempK: 260 })]).tags.skyTempK, 208, 0.5);
    });
    it('should use the same plane-surface reflection coefficients (8.2.1.1, eq. 8.1)', () => {
        const div = (a, b) => { const d = b[0] ** 2 + b[1] ** 2; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
        const sqrt = (a) => { const r = Math.sqrt(Math.hypot(...a)), t = Math.atan2(a[1], a[0]) / 2; return [r * Math.cos(t), r * Math.sin(t)]; };
        for (const name of ["sea", "dry-ground"]) for (const f of [7e6, 1.5e9]) for (const deg of [1, 10, 45, 90]) {
            const g = rf.ground(name), s = Math.sin(deg * Math.PI / 180), c2 = Math.cos(deg * Math.PI / 180) ** 2;
            const eta = [g.permittivity, -60 * (C / f) * g.conductivity], root = sqrt([eta[0] - c2, eta[1]]);
            const R = (x) => div([s - x[0], -x[1]], [s + x[0], x[1]]);
            const want = { h: R(root), v: R(div(root, eta)) }, got = rf.reflection(g, f, deg);
            for (const p of ["h", "v"]) for (const i of [0, 1]) near(got[p][i], want[p][i], 2e-3, `${name} ${f} ${deg} ${p}${i}`);
        }
    });
});

describe("Land mobile handbook (HDB-44)", () => {
    it('should agree with its field-strength form of Okumura-Hata (eq. 4-3)', () => {
        // E in dB(uV/m) for 1 kW e.r.p.; basic transmission loss = 139.3 - E + 20 log10(f / MHz)
        for (const f of [150, 450, 900, 1500]) for (const hb of [30, 200]) for (const hm of [1.5, 10]) for (const d of [1, 5, 20]) {
            const lf = Math.log10(f), a = (1.1 * lf - 0.7) * hm - (1.56 * lf - 0.8);
            const E = 39.82 + 30 - 6.16 * lf + 13.82 * Math.log10(hb) + a - (44.9 - 6.55 * Math.log10(hb)) * Math.log10(d);
            const got = rf.hataLossDb({ freqHz: f * 1e6, distanceM: d * 1e3, baseHeightM: hb, mobileHeightM: hm, area: "urban" });
            near(got, 139.3 - E + 20 * lf, 0.1, `${f} ${hb} ${hm} ${d}`);
        }
    });
    it('should use its business-area noise for a city above 250 MHz (eq. 8-24)', () => {
        for (const mhz of [300, 450, 900]) near(rf.externalNoiseFigureDb("city", mhz * 1e6), 44.3 - 12.3 * Math.log10(mhz), 1e-9);
        near(rf.externalNoiseFigureDb("city", 900e6), 8, 0.05, "the 900 MHz value of Table 8.1");
        near(rf.externalNoiseFigureDb("city", 250e6), 76.8 - 27.7 * Math.log10(250), 1e-9, "P.372 curve up to 250 MHz");
        near(rf.externalNoiseFigureDb("residential", 900e6), 72.5 - 27.7 * Math.log10(900), 1e-9);
    });
    it('should give the system noise figures of Table 8.1', () => {
        for (const [fam, system] of [[16, 17.1], [8, 12.5]]) {
            const T = rf.systemTemp(rf.T0 * 10 ** (fam / 10), [{ kind: "loss", lossDb: 1 }, { kind: "loss", lossDb: 1 }, { kind: "amp", gainDb: 20, nfDb: 9 }]);
            near(db(T / rf.T0), system, 0.05, `Fam ${fam}`);
        }
    });
});

describe("Terrestrial point-to-point handbook (HDB-54)", () => {
    it('should give the knife-edge losses of its examples (4.1.6)', () => {
        near(rf.knifeEdgeLossDb(3.8), 24.4, 0.05);
        near(rf.knifeEdgeLossDb(0.54), 10.6, 0.05);
    });
    it('should find the diffraction parameter of the single-obstacle example (4.1.6.2)', () => {
        // 300 MHz (1 m), obstacle 1135 m high at 12.5 of 20.5 km, ends at 1086 and 865 m, equivalent radius 8500 km
        const profile = [{ distanceM: 0, heightM: 0 }, { distanceM: 12500, heightM: 1135 }, { distanceM: 20500, heightM: 0 }];
        const r = rf.terrainDiffraction(profile, 1086, 865, C, 8500e3 / rf.R_MEAN);
        near(r.v, 3.8, 0.05);
        near(r.lossDb, 24.4, 0.15);
    });
});

describe("Ground wave handbook (HDB-59)", () => {
    it('should match the field of a short monopole over ground: 300 mV/m at 1 km for 1 kW (eq. 38)', () => {
        // E = sqrt(30 P G) / d  =>  G = (E d)^2 / (30 P)
        const gain = (0.3 * 1000) ** 2 / (30 * 1000);
        const short = new rf.WireAntenna({ kind: "monopole", lengthM: 0.5, ground: "perfect" });
        near(short.toward(1e6, 0).gain, gain, 0.01);
    });
});

describe("HF D-region absorption (CCIR 1970 method, as printed by Japan's Radio Research Laboratories)", () => {
    it('should give the worked coefficients for a 1 MHz gyrofrequency and unit absorption index', () => {
        // eq. 7 and 9 of the article: 30.57 and 5.39 dB per hop at 2.5 and 10 MHz
        for (const [mhz, dbPerHop] of [[2.5, 30.57], [10, 5.39]]) {
            near(rf.absorptionDb({ freqHz: mhz * 1e6, incidence100Deg: 0, sunspot: 0, zenithDeg: 0, gyroHz: 1e6 }), dbPerHop, 0.02, `${mhz} MHz`);
        }
    });
});
