// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (+/- ${tol})`);

describe("ground permittivity (P.527)", () => {
    it('should give the known values for sea and fresh water', () => {
        const sea = rf.waterGround(1e8, 20, 35);
        near(sea.ionicSm, 4.8, 0.1, "sea water conductivity at 20 C");
        near(sea.permittivity, 72, 5);
        near(rf.waterGround(1e8, 20, 0).permittivity, 80, 1);
        assert.ok(rf.waterGround(3e10, 20, 0).permittivity < 40, "dispersion toward millimetre waves");
    });
    it('should make wet soil more conductive and reflective than dry', () => {
        const at = (moisture) => rf.soilGround(1.4e9, { sandPct: 40, clayPct: 20, moisture });
        const dry = at(0.05), wet = at(0.4);
        assert.ok(dry.permittivity > 2.5 && dry.permittivity < 6, `${dry.permittivity}`);
        assert.ok(wet.permittivity > 18 && wet.permittivity < 35, `${wet.permittivity}`);
        assert.ok(wet.conductivity > 3 * dry.conductivity);
    });
});

describe("diffraction (P.526)", () => {
    const base = { freqHz: 100e6, txHeightM: 50, rxHeightM: 10, polarization: "horizontal" };
    it('should vanish with clearance and grow beyond the horizon', () => {
        assert.equal(rf.smoothEarthLossDb({ ...base, distanceM: 1000 }), 0);
        const losses = [20e3, 40e3, 60e3, 100e3, 200e3].map(distanceM => rf.smoothEarthLossDb({ ...base, distanceM }));
        for (let i = 1; i < losses.length; i++) assert.ok(losses[i] > losses[i - 1], `${losses}`);
        assert.ok(losses[2] > 20 && losses[2] < 50, `${losses}`);
        const los = Math.sqrt(2 * 4 / 3 * 6371e3) * (Math.sqrt(50) + Math.sqrt(10));
        near(rf.smoothEarthLossDb({ ...base, distanceM: los * 0.999 }), rf.smoothEarthLossDb({ ...base, distanceM: los * 1.001 }), 1.5, "continuous at the horizon");
    });
    it('should travel farther as ground wave over sea than over dry land, and at lower frequency', () => {
        const at = (f, d, g) => rf.groundWaveLossDb(f, d, rf.ground(g));
        assert.ok(at(1e6, 100e3, "sea") < 6, `${at(1e6, 100e3, "sea")}`);
        assert.ok(at(1e6, 100e3, "dry-ground") > at(1e6, 100e3, "sea") + 25);
        assert.ok(at(5e6, 100e3, "land") > at(1e6, 100e3, "land") + 10);
        for (let d = 1e3, last = -1; d < 400e3; d *= 1.5) { const v = at(2e6, d, "land"); assert.ok(v >= last - 0.2, `${d} ${v} ${last}`); last = v; }
    });
    const profile = (...hills) => Array.from({ length: 201 }, (_, i) => ({ distanceM: i * 200, heightM: hills.reduce((h, [at, high]) => h + (i === at ? high : 0), 0) }));
    it('should add loss for each obstacle along a profile', () => {
        const L = (p) => rf.profileDiffractionDb(p, 30, 10, 600e6);
        const smooth = L(profile()), one = L(profile([60, 150])), two = L(profile([60, 150], [140, 150]));
        assert.ok(one > smooth + 5 || one > 15, `${smooth} ${one}`);
        assert.ok(two > one + 3, `${one} ${two}`);
        // a short, high, line-of-sight path over flat ground loses nothing
        near(rf.profileDiffractionDb(profile().slice(0, 6), 100, 100, 600e6), 0, 0.2);
    });
});

describe("scatter and sporadic E", () => {
    it('should follow the troposcatter formula and its time distribution', () => {
        const p = { freqHz: 2e9, distanceM: 300e3, txGainDbi: 35, rxGainDbi: 35 };
        const median = rf.troposcatterLossDb(p);
        // F = 49.3, 22 log f = 72.6, angle term 55.6, 17 log d = 42.1, coupling loss 3.3
        near(median, 222.9, 0.3);
        assert.ok(median > rf.fspl(300e3, 2e9) + 20);
        assert.ok(rf.troposcatterLossDb({ ...p, percent: 99 }) > median && rf.troposcatterLossDb({ ...p, percent: 10 }) < median);
        near(rf.troposcatterLossDb({ ...p, distanceM: 400e3 }) - median, 12, 8);
    });
    it('should evaluate the sporadic-E field strength formula', () => {
        const r = rf.sporadicE(50e6, 1500e3, 10e6);
        assert.equal(r.hops, 1); assert.ok(r.valid);
        const d = 1500;
        near(r.ionosphericDb, 40 / (1 + d / 130 + (d / 250) ** 2) + 0.2 * (d / 2600) ** 2 * 5 + Math.exp((d - 1660) / 280), 1e-12);
        near(r.lengthM, 2e3 * Math.sqrt(8500 ** 2 + 8620 ** 2 - 2 * 8500 * 8620 * Math.cos(d / 17000)), 1);
        assert.equal(rf.sporadicE(50e6, 3500e3, 15e6).hops, 2);
        assert.ok(!rf.sporadicE(144e6, 1500e3, 10e6).valid);
    });
    it('should run as a block in both engines', () => {
        for (const model of ["ground-wave", "smooth-earth", "troposcatter", "sporadic-e"]) {
            const g = new block.Graph(), path = new rf.LongPath({ model, distanceM: 300e3 }), fc = 50e6;
            g.add("s", new block.ToneSource({ powerDbm: 60, Fs: 1e5, fc }));
            g.add("p", path, ["s"]);
            const probe = g.probe("p"); g.run(4096);
            near(probe.power().dbm, 60 - path.lossDb(fc), 0.01, model);
            near(block.psdSpectrum(g.spectrum(256).get("p"))[0].powerDbm, 60 - path.lossDb(fc), 0.01, model);
        }
    });
});

describe("dual-reflector optics", () => {
    it('should give the magnification and block the aperture for a Cassegrain', () => {
        const c = rf.dualReflector({ fOverD: 0.35, eccentricity: 1.5 });
        assert.equal(c.type, "cassegrain"); near(c.magnification, 5, 1e-12); near(c.equivalentFOverD, 1.75, 1e-12);
        assert.equal(rf.dualReflector({ fOverD: 0.35, eccentricity: 0.5 }).type, "gregorian");
        const gain = (p) => new rf.Antenna({ diameterM: 4.5, ...p }).effectiveGainDbi(12e9, 0);
        assert.ok(gain({ optics: "cassegrain", subreflectorRatio: 0.2 }) < gain({}) - 0.2);
        near(gain({ optics: "gregorian-offset" }), gain({}), 1e-9);
        assert.equal(new rf.Antenna({ optics: "gregorian-offset" }).squintDeg(12e9), 0);
    });
});
