// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The analytic spectrum of a satellite downlink against the link budget. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";
import * as satellite from "@rsl/satellite";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);
const db = (x) => 10 * Math.log10(x);

describe("downlink analytic spectrum", () => {
    it('should agree with the analytic link budget', () => {
        const g = new block.Graph(), Rs = 1e6, look = satellite.geoLook(35, -105, -90), f = 12e9;
        g.add("tx", new block.ModSource({ symbolRate: Rs, sps: 8, fc: f, powerDbm: 10 }));
        g.add("ta", new rf.Antenna({ role: "tx", diameterM: 1 }), ["tx"]);
        g.add("p", new rf.FreeSpacePath({ distanceM: look.rangeM }), ["ta"]);
        g.add("ra", new rf.Antenna({ role: "rx", diameterM: 1.2, antennaTempK: 40 }), ["p"]);
        g.add("lna", new rf.Amplifier({ gainDb: 40, nfDb: 1 }), ["ra"]);
        const band = g.spectrum(1024).get("lna")[0];
        const eirp = 10 - 30 + new rf.Antenna({ diameterM: 1 }).effectiveGainDbi(f, 0);
        const T = rf.systemTemp(40, [{ kind: "amp", gainDb: 40, nfDb: 1 }]);
        const rx = new rf.Antenna({ role: "rx", diameterM: 1.2 }).effectiveGainDbi(f, 0);
        const want = rf.linkBudget({ eirpDbw: eirp, pathLossDb: rf.fspl(look.rangeM, f), gOverTDbK: rx - db(T), symbolRate: Rs, bitsPerSymbol: 2 });
        near(block.carrierToNoise(band, 4 * Rs).cnDb, want.cn0DbHz - db(4 * Rs), 0.02);
    });
});
