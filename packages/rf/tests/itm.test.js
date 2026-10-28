// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Test cases of the NTIA reference implementation (https://github.com/NTIA/itm: p2p.csv with pfls.csv, area.csv) */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as rf from "@rsl/rf";
import { loadGolden } from "../../../tests/helpers.js";

const g = loadGolden("itm");
const CLIMATES = ["equatorial", "continental-subtropical", "maritime-subtropical", "desert", "continental-temperate", "maritime-temperate-land", "maritime-temperate-sea"];
const SITING = ["random", "careful", "very-careful"];
const common = (c) => ({
    txHeightM: c.h_tx__meter, rxHeightM: c.h_rx__meter, freqHz: c.f__mhz * 1e6, polarization: c.pol ? "vertical" : "horizontal",
    permittivity: c.epsilon, conductivity: c.sigma, n0: c.N_0, climate: CLIMATES[c.climate - 1], mdvar: c.mdvar,
    time: c.time, location: c.location, situation: c.situation,
});
// the published results are rounded (point-to-point to 0.01 dB, area to 0.1 dB)
describe("Irregular Terrain Model", () => {
    g.p2p.forEach((c, i) => it(`should reproduce point-to-point case ${i + 1}`, () => {
        const r = rf.itmPointToPoint({ ...common(c), heightsM: c.pfl.slice(2), spacingM: c.pfl[1] });
        assert.ok(Math.abs(r.lossDb - c.A__db) <= 0.0051, `${r.lossDb} vs ${c.A__db}`);
    }));
    g.area.forEach((c, i) => it(`should reproduce area case ${i + 1}`, () => {
        const r = rf.itmArea({ ...common(c), distanceM: c.d__km * 1000, deltaHM: c.delta_h__meter, txSiting: SITING[c.tx_siting_criteria], rxSiting: SITING[c.rx_siting_criteria] });
        assert.ok(Math.abs(r.lossDb - c.A__db) <= 0.051, `${r.lossDb} vs ${c.A__db}`);
    }));
    it('should refuse inputs outside its range', () => {
        const ok = { txHeightM: 10, rxHeightM: 2, freqHz: 100e6, distanceM: 20e3, deltaHM: 50 };
        assert.ok(rf.itmArea(ok).lossDb > 90);
        assert.throws(() => rf.itmArea({ ...ok, freqHz: 5e6 }), /frequency/);
        assert.throws(() => rf.itmArea({ ...ok, time: 100 }), /percentage/);
    });
});
