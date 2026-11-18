// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { geoLook } from "@rsl/satellite";
import { Acu } from "./helpers.js";

const site = Acu.SITES[0];

test("the same seed gives the same sky, another seed a different one", () => {
    assert.deepEqual(Acu.makeSatellites(7, site), Acu.makeSatellites(7, site));
    assert.notDeepEqual(Acu.makeSatellites(7, site), Acu.makeSatellites(8, site));
});

test("slots, transponders, carriers and beacons are consistent at every site", () => {
    for (const where of Acu.SITES) for (let seed = 1; seed <= 40; seed++) {
        const sats = Acu.makeSatellites(seed, where);
        assert.ok(sats.length >= 16 && sats.length <= 36);
        const gaps = sats.flatMap((a, i) => sats.slice(i + 1).map((b) => Math.abs(Acu.wrap180(a.lonDeg - b.lonDeg))));
        assert.ok(Math.min(...gaps) >= 2, "slots at least 2 degrees apart");
        assert.ok(Acu.makeSky(seed, where).some((a, i, sky) => sky.slice(i + 1).some((b) => Math.abs(Acu.wrap180(a.lonDeg - b.lonDeg)) === 2)), "one adjacent pair");
        assert.equal(new Set(sats.map((s) => s.beacons[0].freqHz)).size, sats.length, "beacon frequencies are unique");
        for (const s of sats) {
            assert.ok(geoLook(where.latDeg, where.lonDeg, s.lonDeg).elevationDeg > Acu.MIN_ELEVATION_DEG);
            for (const pol of ["H", "V"]) {
                const tps = s.transponders.filter((t) => t.pol === pol);
                tps.forEach((t, i) => {
                    assert.ok(t.downlinkHz - t.bandwidthHz / 2 >= Acu.KU.downlinkHz[0] + 5e6 && t.downlinkHz + t.bandwidthHz / 2 <= Acu.KU.downlinkHz[1] - 5e6);
                    assert.equal(t.uplinkHz - t.downlinkHz, Acu.KU.translationHz);
                    assert.notEqual(t.uplinkPol, t.pol);
                    if (i) assert.ok(t.downlinkHz - t.bandwidthHz / 2 >= tps[i - 1].downlinkHz + tps[i - 1].bandwidthHz / 2, "channels overlap");
                    assert.ok(t.carriers.reduce((p, c) => p + 10 ** (c.powerDb / 10), 0) < 0.9, "loaded below saturation");
                    const spans = t.carriers.map((c) => {
                        const half = Math.max(Acu.occupiedHz(c), 20e3) / 2 + (c.drift?.ampHz ?? 0);
                        assert.ok(Math.abs(c.offsetHz) + half <= t.bandwidthHz / 2, "carrier outside its channel");
                        return [c.offsetHz - half, c.offsetHz + half];
                    }).sort((a, b) => a[0] - b[0]);
                    spans.forEach((x, k) => k && assert.ok(x[0] >= spans[k - 1][1], "carriers overlap"));
                });
            }
        }
    }
});

test("footprints peak at the beam center and contours lie at their level", () => {
    const sat = Acu.makeSatellites(3, site)[0], b = sat.beam;
    assert.ok(Acu.beamLossDb(b, sat.lonDeg, b.centerLatDeg, b.centerLonDeg) < 0.01);
    for (const level of [1, 3, 10]) for (const [lat, lon] of Acu.beamContour(b, sat.lonDeg, level, 24).filter((p) => Number.isFinite(p[0]))) {
        assert.ok(Math.abs(Acu.beamLossDb(b, sat.lonDeg, lat, lon) - level) < 0.15, `${level} dB contour`);
    }
});

test("bursting and drifting carriers change with time", () => {
    const c = { offsetHz: 0, burst: { periodS: 2, duty: 0.5, phaseS: 0 }, drift: { ampHz: 1e6, periodS: 8, phaseS: 0 } };
    assert.equal(Acu.carrierAt(c, 0.5).on, true);
    assert.equal(Acu.carrierAt(c, 1.5).on, false);
    assert.ok(Math.abs(Acu.carrierAt(c, 2).offsetHz - 1e6) < 1);
});
