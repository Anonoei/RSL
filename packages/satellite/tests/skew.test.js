// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Polarization skew at a ground station (sources: docs/REFERENCES.md, "Polarization"). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as rf from "@rsl/rf";
import * as satellite from "@rsl/satellite";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);
const DEG = Math.PI / 180;

describe("polarization skew", () => {
    const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const unit = (a) => a.map(v => v / Math.hypot(...a));
    const reject = (a, n) => unit(sub(a, n.map(v => v * dot(a, n))));

    for (const [lat, lon, sat] of [[40, -100, -70], [40, -100, -130], [-35, 150, 170], [-35, 150, 130], [50.85, 0.5, 28.2]]) {
        it(`should match the angle between the satellite's north axis and local up (${lat}, ${lon} to ${sat})`, () => {
            const s = rf.geodeticToEcef(lat, lon), l = sat * DEG, target = [satellite.R_GEO * Math.cos(l), satellite.R_GEO * Math.sin(l), 0];
            const view = unit(sub(target, s));
            const up = reject([Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)], view);
            const right = unit(cross(view, up)), north = reject([0, 0, 1], view);
            let ccw = Math.atan2(-dot(north, right), dot(north, up)) / DEG;      // counter-clockwise seen from behind the dish
            if (ccw > 90) ccw -= 180; else if (ccw <= -90) ccw += 180;
            near(satellite.geoLook(lat, lon, sat).skewDeg, ccw, 0.5);                  // the standard formula neglects parallax
        });
    }
    it('should reproduce the published magnitude for the UK looking at 28.2 E', () => {
        near(Math.abs(satellite.geoLook(50.85, 0.5, 28.2).skewDeg), 20.73, 0.02);
    });
    for (const direction of ["uplink", "downlink"]) {
        it(`should align a station feed turned by the skew angle (${direction})`, () => {
            // satellite horizontal antenna; geometric skew rotates the frame the station sees
            const skew = 23, f = 12e9;
            const coupling = (feed) => rf.plf(rf.jones("linear", 0), rf.jones("linear", satellite.stationFeedTilt(feed, skew, direction)));
            near(coupling(skew), 1, 1e-12);
            near(coupling(skew + 30), Math.cos(30 * DEG) ** 2, 1e-12);
            near(coupling(skew + 90), 0, 1e-12);
            void f;
        });
    }
});
