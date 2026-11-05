// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";
import * as satellite from "@rsl/satellite";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (+/- ${tol})`);

describe("transponder gain setting and GEO drift", () => {
    it('should saturate the TWTA at the saturation flux density', () => {
        const g = new block.Graph(), fc = 14.25e9, sfd = -90, range = 38000e3, eirpDbm = sfd + 10 * Math.log10(4 * Math.PI * range ** 2) + 30;
        g.add("tx", new block.ToneSource({ powerDbm: eirpDbm, Fs: 40e6, fc }));
        g.add("up", new rf.FreeSpacePath({ distanceM: range }), ["tx"]);
        const ids = satellite.addTransponder(g, "sat", "up", { translationHz: 2.3e9, uplinkCenterHz: fc, channelBandwidthHz: 36e6, sfdDbWm2: sfd });
        const p = g.probe(ids.sfd, 1 << 14); g.run(1 << 14);
        near(p.power().dbm, 0, 0.1, "TWTA input at saturation");
    });
    it('should swing the range of an inclined geostationary satellite once a day', () => {
        const epoch = 1.7e9, sat = satellite.geoStationKeeping({ lonDeg: -100, inclinationDeg: 0.05, eccentricity: 3e-4, epoch });
        const station = { latDeg: 40, lonDeg: -100 };
        const obs = Array.from({ length: 97 }, (_, i) => satellite.observe(sat, station, epoch + i * 900));
        const r = obs.map(o => o.rangeM), rate = obs.map(o => o.rangeRateMps);
        assert.ok(Math.max(...r) - Math.min(...r) > 15e3 && Math.max(...r) - Math.min(...r) < 80e3, `${Math.max(...r) - Math.min(...r)}`);
        assert.ok(Math.max(...rate.map(Math.abs)) > 0.3 && Math.max(...rate.map(Math.abs)) < 5, `${Math.max(...rate.map(Math.abs))}`);
        near(r[96], r[0], 1500, "a day later (solar day, so slightly past one orbit)");
        near(obs[0].azimuthDeg, 180, 0.5);
    });
});
