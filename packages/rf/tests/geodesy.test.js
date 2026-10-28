// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* WGS 84 geometry and pointing (sources: docs/REFERENCES.md, "Geometry and orbits"). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as rf from "@rsl/rf";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);
const DEG = Math.PI / 180;

describe("WGS 84 geometry", () => {
    it('should place points on the ellipsoid', () => {
        near(Math.hypot(...rf.geodeticToEcef(0, 25)), 6378137, 1e-6);
        near(rf.geodeticToEcef(90, 0)[2], 6356752.3142, 1e-3);
        near(Math.hypot(...rf.geodeticToEcef(45, 0, 0, "sphere")), 6378137, 1e-6);
    });
    it('should give the pointing offset of a target as seen from behind the dish', () => {
        const right = rf.pointingOffset(180, 30, 180.5, 30), up = rf.pointingOffset(180, 30, 180, 30.4);
        near(right.offAxisDeg, 0.5 * Math.cos(30 * DEG), 1e-4);
        near(right.directionDeg, 0, 0.5);
        near(up.offAxisDeg, 0.4, 1e-9);
        near(up.directionDeg, 90, 1e-6);
    });
});
