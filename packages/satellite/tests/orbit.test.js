// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Geometry and ephemerides against textbook formulas (sources: docs/REFERENCES.md, "Geometry and orbits"). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";
import * as satellite from "@rsl/satellite";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);
const DEG = Math.PI / 180, DAY = 86400, T0 = 1767225600;      // 2026-01-01T00:00:00Z

describe("WGS 84 geometry", () => {
    for (const [lat, dlon] of [[10, 5], [45, -30], [60, 20]]) {
        it(`should match the handbook elevation formula on a sphere (lat ${lat}, dlon ${dlon})`, () => {
            const K = satellite.R_GEO / rf.R_EARTH, c = Math.cos(lat * DEG) * Math.cos(dlon * DEG);
            const el = Math.asin((K * c - 1) / Math.sqrt(K * K + 1 - 2 * K * c)) / DEG;
            near(satellite.geoLook(lat, 0, dlon, 0, "sphere").elevationDeg, el, 1e-9);
        });
    }
    it('should differ from the sphere by a fraction of a degree', () => {
        const a = satellite.geoLook(45, -100, -80), b = satellite.geoLook(45, -100, -80, 0, "sphere");
        assert.ok(Math.abs(a.elevationDeg - b.elevationDeg) > 0.01 && Math.abs(a.elevationDeg - b.elevationDeg) < 0.3);
        assert.ok(Math.abs(a.rangeM - b.rangeM) < 20e3);
    });
    // Soler and Eisemann (NOAA), "Determination of look angles to geostationary communication satellites", Table 2:
    // station at 45 N on the satellite reference meridian, ellipsoidal Earth. The paper states r = 42 200 km, but its
    // numbers correspond to 42 241.5 km (one fitted constant for the whole table).
    it('should reproduce the published ellipsoidal look angles', () => {
        const r = 42241.5e3;
        for (const [lon, az, el] of [[0, 180, 38.2164], [10, 165.9883, 37.2629], [20, 152.7459, 34.5215], [30, 140.7453, 30.2941],
            [40, 130.0943, 24.9504], [50, 120.6540, 18.8367], [60, 112.1789, 12.2358], [70, 104.4038, 5.3646], [-40, 229.9057, 24.9504]]) {
            const a = satellite.lookTo(45, 0, [r * Math.cos(lon * DEG), r * Math.sin(lon * DEG), 0]);
            near(a.azimuthDeg, az, 2e-4, `az ${lon}`);
            near(a.elevationDeg, el, 2e-4, `el ${lon}`);
        }
    });
});

describe("ephemerides", () => {
    const orbit = (a, i, extra = {}, j2 = true) => new satellite.KeplerOrbit(
        { epoch: T0, semiMajorAxisM: a, eccentricity: 0, inclinationDeg: i, raanDeg: 0, argPerigeeDeg: 0, meanAnomalyDeg: 0, ...extra }, j2);

    it('should give Greenwich sidereal time at J2000', () => {
        near(satellite.gmstRad(946728000) / DEG, 280.46061837, 1e-6);
    });
    it('should follow Kepler: period and radius', () => {
        const a = 26560e3, o = orbit(a, 55, { eccentricity: 0.1 }, false), T = 2 * Math.PI * Math.sqrt(a ** 3 / satellite.MU_EARTH);
        near(Math.hypot(...o.positionEci(T0)), a * 0.9, 1);
        near(Math.hypot(...o.positionEci(T0 + T / 2)), a * 1.1, 1);
        const p = o.positionEci(T0), q = o.positionEci(T0 + T);
        near(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), 0, 1e-3);
    });
    it('should precess a sun-synchronous orbit once a year (J2)', () => {
        const o = orbit(rf.R_EARTH + 800e3, 98.6);
        near(o.raanRate / DEG * DAY, 360 / 365.2422, 0.01);
    });
    it('should hold the perigee at the critical inclination', () => {
        near(orbit(26560e3, Math.acos(Math.sqrt(0.2)) / DEG, { eccentricity: 0.7 }).argPerigeeRate, 0, 1e-15);
    });
    it('should keep a geostationary orbit over one longitude', () => {
        const o = orbit(satellite.R_GEO, 0, { raanDeg: 0 }, false);
        const lon = (t) => { const p = o.position(t); return Math.atan2(p[1], p[0]) / DEG; };
        near(lon(T0 + DAY), lon(T0), 0.01);
    });
    it('should interpolate a tabulated ephemeris', () => {
        const o = orbit(rf.R_EARTH + 550e3, 53);
        const table = new satellite.TabulatedEphemeris(Array.from({ length: 61 }, (_, i) => ({ t: T0 + 60 * i, p: o.position(T0 + 60 * i) })));
        for (const t of [T0 + 31, T0 + 1234.5, T0 + 3569]) {
            const a = table.position(t), b = o.position(t);
            assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.5);
        }
        assert.throws(() => table.position(T0 - 1), /outside/);
        const end = satellite.observe(table, { latDeg: 0, lonDeg: 0 }, T0);
        assert.ok(Number.isFinite(end.rangeRateMps));
    });
    it('should give look angles, range rate and Doppler for a low orbit pass', () => {
        const o = orbit(rf.R_EARTH + 550e3, 53), sub = o.position(T0 + 600);
        const station = { latDeg: Math.asin(sub[2] / Math.hypot(...sub)) / DEG, lonDeg: Math.atan2(sub[1], sub[0]) / DEG };
        const before = satellite.observe(o, station, T0 + 480), over = satellite.observe(o, station, T0 + 600), after = satellite.observe(o, station, T0 + 720);
        assert.ok(over.elevationDeg > 85 && before.elevationDeg < over.elevationDeg);
        assert.ok(before.rangeRateMps < -3000 && after.rangeRateMps > 3000);
        const fd = (satellite.observe(o, station, T0 + 481).rangeM - satellite.observe(o, station, T0 + 479).rangeM) / 2;
        near(before.rangeRateMps, fd, 1);
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ powerDbm: 0, Fs: 1e6, fc: 12e9 }));
        g.add("p", new rf.FreeSpacePath({ distanceM: before.rangeM, rangeRateMps: before.rangeRateMps }), ["t"]);
        const p = g.probe("p"); g.run(1 << 15, 4096);
        const s = p.psd({ nfft: 4096 }), peak = s.freq[s.dbmPerHz.indexOf(Math.max(...s.dbmPerHz))];
        near(peak - 12e9 - 100e3, -12e9 * before.rangeRateMps / 299792458, 400);
    });
});
