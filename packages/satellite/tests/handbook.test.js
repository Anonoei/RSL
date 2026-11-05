// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Handbook on Satellite Communications (HDB-42, docs/REFERENCES.md). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from "@rsl/satellite";

describe("Handbook on Satellite Communications (HDB-42): geometry", () => {
    it('should put the satellite 38 607 km away at 30 degrees elevation (2.3.2)', () => {
        const look = (lat) => satellite.geoLook(lat, 0, 0, 0, "sphere");
        let lo = 0, hi = 80;
        for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (look(mid).elevationDeg > 30) lo = mid; else hi = mid; }
        assert.ok(Math.abs(look(lo).rangeM / 1e3 - 38607) < 10, `${look(lo).rangeM / 1e3}`);
    });
});
