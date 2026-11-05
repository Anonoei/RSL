// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as block from "@rsl/block";
import * as rf from "@rsl/rf";
import * as satellite from "@rsl/satellite";

const near = (a, b, tol) => Math.abs(a - b) <= tol;

describe("rsl.satellite geostationary geometry", () => {
    it('should compute GEO look angles', () => {
        const a = satellite.geoLook(40, -100, -100);                                   // station directly below the satellite's longitude
        assert.ok(near(a.elevationDeg, 43.7, 0.1), `${a.elevationDeg}`);
        assert.ok(near(a.azimuthDeg, 180, 1e-6));
        assert.ok(near(a.rangeM / 1e3, 37503, 15));
        assert.ok(near(satellite.geoLook(0, -100, -100).rangeM, satellite.R_GEO - rf.R_EARTH, 1));             // subsatellite point
        assert.ok(near(satellite.geoLook(0, -100, -100).elevationDeg, 90, 1e-6));
        const b = satellite.geoLook(40, -100, -70);                                    // satellite to the east: azimuth < 180
        assert.ok(b.azimuthDeg > 120 && b.azimuthDeg < 180 && b.elevationDeg < a.elevationDeg);
        assert.ok(Math.abs(satellite.geoLook(45, -100, -100).skewDeg) < 1e-9 && satellite.geoLook(40, -100, -70).skewDeg !== 0);
    });
    it('should reproduce geoLook for a perfectly stationary satellite and make a figure-eight when inclined', () => {
        const a = satellite.geoLook(40, -100, -90), b = satellite.lookTo(40, -100, satellite.geoSatPosition(-90, -100));
        for (const k of ["elevationDeg", "azimuthDeg", "rangeM", "skewDeg"]) assert.ok(near(a[k], b[k], 1e-6), k);
        const day = 86164.0905;
        const look = (t) => satellite.lookTo(0, 0, satellite.geoSatPosition(0, 0, 3, t));
        assert.ok(near(look(0).elevationDeg, 90, 1e-9));
        assert.ok(near(look(day / 4).elevationDeg, 86.45, 0.05), `${look(day / 4).elevationDeg}`);     // 3 deg of inclination: furthest from zenith when 2207 km north
        assert.ok(near(look(day / 2).elevationDeg, 90, 1e-6));
        assert.ok(near(look(day).elevationDeg, 90, 1e-6));
        assert.ok(look(day / 4).azimuthDeg < 1 || look(day / 4).azimuthDeg > 359, "to the north at the northern extreme");
        assert.ok(near(Math.abs(look(3 * day / 4).azimuthDeg - 180), 0, 1e-6), "to the south at the southern extreme");
        // the range changes by about 10 km over the day (R_GEO(1 - cos i) plus the offset): a small Doppler and tracking source
        assert.ok(near(look(day / 4).rangeM - look(0).rangeM, 10297, 200), `${look(day / 4).rangeM - look(0).rangeM}`);
    });
    it('should keep the mean longitude whatever the orbital phase, which only sets where on the figure-eight it starts', () => {
        const day = 86164.0905, still = satellite.geoSatPosition(-90, -100);
        for (const phase of [1, 90, 217, 360]) {
            satellite.geoSatPosition(-90, -100, 0, 1234, phase).forEach((v, i) => assert.ok(near(v, still[i], 1e-3), `${phase}`));
            const shifted = satellite.geoSatPosition(-90, -100, 3, 1000, phase), later = satellite.geoSatPosition(-90, -100, 3, 1000 + phase / 360 * day);
            shifted.forEach((v, i) => assert.ok(near(v, later[i], 1e-3), `${phase}`));
        }
    });
    it('should separate neighboring GEO satellites by more than their longitude difference', () => {
        // two GEO satellites 2 degrees apart in longitude, seen from the ground, are about 2.3 degrees apart (they are closer to the station than the Earth's center)
        const sep = (lat) => { const a = satellite.geoLook(lat, -100, -90), b = satellite.geoLook(lat, -100, -88); return rf.angularSeparationDeg(a.azimuthDeg, a.elevationDeg, b.azimuthDeg, b.elevationDeg); };
        assert.ok(near(sep(0), 2.35, 0.05) && near(sep(40), 2.24, 0.05), `${sep(0)} ${sep(40)}`);
    });
});
