// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Reflector model against published values and the physical-optics reference (sources: docs/REFERENCES.md). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadGolden } from "../../../tests/helpers.js";
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);
const C = 299792458, DEG = Math.PI / 180;

/** half-power width in units of lambda/D, first null u, and first sidelobe level of the pattern */
function features(taper) {
    const f = (u) => rf.aperturePattern(u, taper);
    let u = 0.001;
    while (f(u) ** 2 > 0.5) u += 0.0005;
    const half = u;
    while (f(u) > 0) u += 0.001;
    const nullU = u;
    let peak = 0;
    while (f(u) <= 0) { peak = Math.max(peak, Math.abs(f(u))); u += 0.001; }
    return { hpbw: 2 * half / Math.PI, nullU, sllDb: 20 * Math.log10(peak) };
}

describe("reflector pattern: circular aperture", () => {
    it('should be the Airy pattern when uniformly illuminated', () => {
        const a = features(0);
        near(a.hpbw, 1.029, 0.01, "HPBW");                 // 1.02 lambda/D
        near(a.nullU, 3.8317, 0.002, "first null");         // first zero of J1: sin(theta) = 1.22 lambda/D
        near(a.sllDb, -17.57, 0.05, "first sidelobe");
    });
    // GMRT "Low Frequency Radio Astronomy", Table 19.1, parabolic-on-pedestal n = 1
    for (const [taper, hpbw, sll] of [[8, 1.12, -21.5], [10, 1.14, -22.3], [12, 1.16, -22.9], [14, 1.17, -23.4], [16, 1.19, -23.8], [18, 1.20, -24.1]]) {
        it(`should match the published beamwidth and sidelobe level at ${taper} dB edge taper`, () => {
            const a = features(taper);
            near(a.hpbw, hpbw, 0.011, "HPBW");
            near(a.sllDb, sll, 0.15, "SLL");
        });
    }
    it('should reach the parabolic limit as the edge goes dark', () => {
        near(features(200).sllDb, -24.6, 0.1);
        near(features(200).hpbw, 1.27, 0.01);
    });
    it('should raise the first sidelobe and lose gain with central blockage', () => {
        const side = (b) => Math.max(...Array.from({ length: 200 }, (_, i) => Math.abs(rf.aperturePattern(4 + i * 0.015, 10, b))));
        assert.ok(side(0.2) > side(0) * 1.2);
        near(rf.blockageFactor(0, 0.2), (1 - 0.04) ** 2, 1e-9);
    });
    it('should lose gain by the Ruze factor and scatter it into a broad beam that fills the nulls', () => {
        const eps = 0.5, f = 14e9;
        near(rf.ruzeFactor(eps, f), Math.exp(-((4 * Math.PI * eps * 1e-3 * f / C) ** 2)), 1e-12);
        const ant = (extra) => new rf.Antenna({ role: "rx", diameterM: 1.8, edgeTaperDb: 0, floorDbi: -60, ...extra });
        const nullDeg = Math.asin(3.8317 * C / f / (Math.PI * 1.8)) / DEG;
        assert.ok(ant().effectiveGainDbi(f, nullDeg) < ant().effectiveGainDbi(f, 0) - 60, "deep null without errors");
        assert.ok(ant({ surfaceRmsMm: eps }).effectiveGainDbi(f, nullDeg) > 0, "filled null with errors");
        near(ant().effectiveGainDbi(f, 0) - ant({ surfaceRmsMm: eps }).effectiveGainDbi(f, 0), -10 * Math.log10(rf.ruzeFactor(eps, f)), 0.01);
    });
    it('should show peaks, nulls and sidelobes as a dish is moved off a satellite', () => {
        const f = 11.95e9, a = new rf.Antenna({ role: "rx", diameterM: 1.2, edgeTaperDb: 0 });
        const g = Array.from({ length: 600 }, (_, i) => a.effectiveGainDbi(f, i * 0.01));
        const minima = g.map((v, i) => i > 0 && i < 599 && v < g[i - 1] && v < g[i + 1] ? i * 0.01 : null).filter(v => v !== null);
        assert.ok(minima.length >= 3, `${minima}`);
        near(minima[0], Math.asin(1.2197 * C / f / 1.2) / DEG, 0.011);
        const lobe = Math.max(...g.slice(Math.round(minima[0] * 100), Math.round(minima[1] * 100)));
        near(lobe - g[0], -17.6, 0.2);
    });
    it('should keep the default sidelobes under the 29 - 25 log mask that dish datasheets quote', () => {
        const f = 12e9, a = new rf.Antenna({ role: "rx", diameterM: 1.2 });
        for (let d = 1.5; d <= 20; d += 0.005) assert.ok(a.effectiveGainDbi(f, d) < 29 - 25 * Math.log10(d) || d < 1.9, `${d} deg: ${a.effectiveGainDbi(f, d)}`);
    });
    it('should follow the S.465 limits for small and large dishes', () => {
        near(rf.sidelobeEnvelopeDbi(0.5, 200), 32, 1e-9);                          // phi_min = 1 deg
        near(rf.sidelobeEnvelopeDbi(1.5, 60), 32 - 25 * Math.log10(100 / 60), 1e-9);
        near(rf.sidelobeEnvelopeDbi(2, 30), 32 - 25 * Math.log10(114 * 30 ** -1.09), 1e-9);
        near(rf.sidelobeEnvelopeDbi(60, 100), -10, 0);
    });
});

describe("reflector pattern: offset feed", () => {
    const cases = loadGolden("antenna").offsetReflector;
    const make = (c, extra = {}) => new rf.Antenna({ role: "rx", diameterM: c.diameterM, optics: "offset", fOverD: c.fOverD,
        feedAngleDeg: c.offsetDeg, edgeTaperDb: 10, floorDbi: -80, ...extra });

    for (const c of cases) {
        const name = `${c.diameterM} m, f/D ${c.fOverD}, ${c.offsetDeg} deg`;
        it(`should squint like the physical-optics reference (${name})`, () => {
            near(rf.beamSquintDeg(make(c).reflector, c.freqHz) * DEG, c.formulaRad, 1e-9);
            near(rf.beamSquintDeg(make(c).reflector, c.freqHz) * DEG, Math.abs(c.rhcp.squintRad), 0.01 * c.formulaRad);
            for (const hand of ["rhcp", "lhcp"]) {
                const a = make(c, { pol: hand, axialRatioDb: 0 });
                let best = 0, bg = -Infinity;
                for (let x = -1; x <= 1; x += 0.0005) {
                    const off = x * a.beamwidthDeg(c.freqHz) / 4, g = a.effectiveGainDbi(c.freqHz, Math.abs(off), off < 0 ? 180 : 0);
                    if (g > bg) { bg = g; best = off; }
                }
                // reference frame: +x is left of an observer behind the dish; the library's directionDeg 0 is right
                near(best * DEG, -c[hand].squintRad, 0.03 * c.formulaRad, hand);
            }
        });
        it(`should produce cross-polar lobes beside boresight (${name})`, () => {
            const a = make(c, { tiltDeg: 90 }), cross = rf.jones("linear", 0);
            const peak = a.toward(c.freqHz, 0).coupling(a.jones);
            const level = (deg, dir) => 10 * Math.log10(a.toward(c.freqHz, deg, dir).coupling(cross) / peak + 1e-30);
            assert.ok(level(0, 0) < -55, "null on boresight");
            let best = -Infinity, at = 0;
            for (let d = 0; d < 2 * a.beamwidthDeg(c.freqHz); d += a.beamwidthDeg(c.freqHz) / 200) if (level(d, 0) > best) { best = level(d, 0); at = d; }
            near(best, c.linear.crossPeakDb, 1.5, "peak level");
            near(at * DEG, c.linear.crossPeakRad, 0.25 * c.linear.crossPeakRad, "peak angle");
            assert.ok(level(at, 90) < -55, "none in the symmetry plane");
        });
    }
    it('should have neither effect on a center-fed dish', () => {
        const a = new rf.Antenna({ role: "rx", diameterM: 1.2, pol: "rhcp", axialRatioDb: 0 });
        assert.equal(a.squintDeg(12e9), 0);
        near(a.effectiveGainDbi(12e9, 0.4, 0), a.effectiveGainDbi(12e9, 0.4, 180), 1e-9);
    });
    it('should give the dish offset angle from the feed angle or the rim', () => {
        near(new rf.Antenna({ optics: "offset", feedAngleDeg: 40 }).faceOffsetDeg, 20, 1e-12);
        near(rf.offsetFromRimDeg(0.460, 0.500), 90 - 66.93, 0.05);          // RCA 18 in dish, tilt arcsin(460/500)
    });
});

describe("reflector pattern vs manufacturer data", () => {
    // [antenna, diameter m, frequency Hz, gain dBi, half-power beamwidth deg]  (docs/REFERENCES.md, "Validation")
    const SHEETS = [["Skyware 123 Rx", 1.2, 12.0e9, 41.8, 1.5], ["Skyware 123 Tx", 1.2, 14.3e9, 43.3, 1.2],
        ["Prodelin 1184 Rx", 1.8, 11.85e9, 44.8, 1.0], ["Prodelin 1184 Tx", 1.8, 14.25e9, 46.8, 0.8],
        ["CPI C240M C Rx", 2.4, 3.8e9, 38.0, 2.21], ["CPI C240M C Tx", 2.4, 6.2875e9, 42.1, 1.34],
        ["CPI C240M Ku Rx", 2.4, 11.725e9, 47.65, 0.74], ["CPI C240M Ku Tx", 2.4, 14.125e9, 49.10, 0.63]];
    for (const [name, d, f, gain, bw] of SHEETS) {
        it(`should match ${name} with the default taper`, () => {
            const efficiency = 10 ** (gain / 10) / (Math.PI * d * f / C) ** 2;
            assert.ok(efficiency > 0.55 && efficiency < 0.75, `efficiency ${efficiency}`);
            const a = new rf.Antenna({ diameterM: d, efficiency });
            near(a.beamwidthDeg(f), bw, 0.055 * bw);
        });
    }
});
