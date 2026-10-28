// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as rf from "@rsl/rf";

// what the climate of each kind of place has to look like: [name, lat, lon, rain mm/h, rain height km, N_wet, vapour kg/m^2]
const PLACES = [
    ["Kuala Lumpur", 3.13, 101.7, [75, 130], [4.5, 5.7], [100, 140], [40, 60]],
    ["Manaus", -3.1, -60.0, [75, 130], [4.5, 5.7], [100, 140], [40, 60]],
    ["Seattle", 47.6, -122.3, [18, 40], [1.5, 3.0], [30, 55], [8, 18]],
    ["Madrid", 40.4, -3.7, [18, 40], [2.2, 3.8], [30, 55], [9, 19]],
    ["Cairo", 30.0, 31.2, [0, 14], [2.8, 4.5], [45, 75], [10, 22]],
    ["Oslo", 59.9, 10.7, [18, 40], [1.3, 2.8], [25, 45], [7, 16]],
];

describe("climate maps", () => {
    it('cities of different climates come out as such', () => {
        for (const [name, lat, lon, ...expected] of PLACES) {
            const c = rf.climateAt(lat, lon);
            const values = [c.rate001, c.rainHeightKm, c.nWet, c.vapourKgM2];
            expected.forEach(([low, high], k) => assert.ok(values[k] >= low && values[k] <= high, `${name} #${k}: ${values[k]}`));
        }
    });
    it('longitudes wrap, the poles and the date line are valid, and nothing comes out negative or NaN', () => {
        const a = rf.climateAt(10, -170), b = rf.climateAt(10, 190);
        assert.deepEqual(a, b);
        for (const lat of [-90, -45, 0, 45, 90]) for (const lon of [-180, -90, 0, 90, 179.9, 359.9]) {
            const c = rf.climateAt(lat, lon);
            assert.ok(Object.values(c).every(v => Number.isFinite(v) && v >= 0), `${lat} ${lon} ${JSON.stringify(c)}`);
        }
    });
    it('the rain and gas loss of a site: tropics above temperate above desert, and rain grows with frequency', () => {
        const at = (lat, lon, f) => rf.siteAttenuationDb({ latDeg: lat, lonDeg: lon, freqHz: f, elevationDeg: 30 });
        const kl = at(3.13, 101.7, 20e9), se = at(47.6, -122.3, 20e9), ca = at(30, 31.2, 20e9);
        assert.ok(kl.rainDb > se.rainDb && se.rainDb > ca.rainDb, `${kl.rainDb} ${se.rainDb} ${ca.rainDb}`);
        assert.ok(kl.gasDb > ca.gasDb);
        assert.ok(at(47.6, -122.3, 30e9).rainDb > se.rainDb);
        assert.ok(se.rainDb > 1 && se.rainDb < 30, `${se.rainDb}`);
    });
});
