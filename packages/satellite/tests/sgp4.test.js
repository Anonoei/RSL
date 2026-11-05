// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The published verification set of "Revisiting Spacetrack Report #3" (AIAA 2006-6753), as distributed by CelesTrak */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from "@rsl/satellite";
import { loadGolden } from "../../../tests/helpers.js";

const sets = loadGolden("sgp4");

describe("SGP4 verification set", () => {
    it('should report the element set that is meant to fail', () => {
        // object 33334 has an eccentricity chosen so that the perturbed elements leave their range
        const s = sets.find(x => x.sat === "33334");
        assert.throws(() => new satellite.Sgp4Orbit(s.tle[0], s.tle[1], { mode: "afspc" }).propagate(0), /perturbed elements/);
    });
    for (const s of sets.filter(x => x.sat !== "33334")) {
        it(`should reproduce the ephemeris of object ${s.sat} (${s.rows.length} points)`, () => {
            const orbit = new satellite.Sgp4Orbit(s.tle[0], s.tle[1], { mode: "afspc" });
            // the ephemeris epoch matches the element epoch
            assert.ok(Math.abs(Date.parse(s.epoch.replace(/(\.\d{3})\d*$/, "$1") + " UTC") / 1000 - orbit.epoch) < 0.01, s.epoch);
            let worst = 0, worstV = 0;
            for (const [t, x, y, z, vx, vy, vz] of s.rows) {
                const p = orbit.propagate(t / 60);
                worst = Math.max(worst, Math.hypot(p.position[0] - x * 1000, p.position[1] - y * 1000, p.position[2] - z * 1000));
                worstV = Math.max(worstV, Math.hypot(p.velocity[0] - vx * 1000, p.velocity[1] - vy * 1000, p.velocity[2] - vz * 1000));
            }
            assert.ok(worst < 1, `position differs by ${worst} m`);
            assert.ok(worstV < 0.01, `velocity differs by ${worstV} m/s`);
        });
    }
    it('should reject malformed element sets', () => {
        const [a, b] = sets[0].tle;
        assert.throws(() => new satellite.Sgp4Orbit(b, a), /expected lines/);
        assert.throws(() => new satellite.Sgp4Orbit(a, b.slice(0, 40)), /bad/);
    });
    it('should serve look angles through the Ephemeris interface', () => {
        const s = sets[0], orbit = new satellite.Sgp4Orbit(...s.tle);
        const o = satellite.observe(orbit, { latDeg: 40, lonDeg: -100 }, orbit.epoch + 600);
        assert.ok(o.rangeM > 3e5 && Number.isFinite(o.rangeRateMps));
        assert.equal(satellite.tleChecksum(s.tle[0]), Number(s.tle[0][68]));
    });
});
