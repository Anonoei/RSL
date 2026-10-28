// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Cable types against the published data points (sources: docs/REFERENCES.md, "Cables"). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);

// published typical dB per 100 ft, independent of the coefficients used by the library
const SHEETS = {
    "LMR-195": [[30, 2.0], [450, 7.8], [900, 11.1], [2500, 19.0], [5800, 29.9]],
    "LMR-240": [[30, 1.3], [450, 5.3], [900, 7.6], [2500, 12.9], [5800, 20.4]],
    "LMR-400": [[30, 0.7], [450, 2.7], [900, 3.9], [2500, 6.8], [5800, 10.8], [8000, 13.0]],
    "LMR-600": [[30, 0.4], [450, 1.7], [900, 2.5], [2500, 4.4], [5800, 7.3]],
    "LMR-900": [[450, 1.2], [900, 1.7], [2500, 3.0], [5800, 4.9]],
    "LDF4-50A": [[1, 0.064], [100, 0.661], [450, 1.447], [894, 2.089], [2000, 3.251], [4000, 4.820], [6000, 6.113], [8800, 7.694]],
    "RG-58": [[10, 1.1], [400, 8.4], [1000, 14.5]],
    "RG-213": [[100, 1.9], [900, 7.6], [4000, 21.5]],
    "RG-6": [[100, 1.95], [1000, 6.3], [3000, 11.5]],
    "RG-11": [[100, 1.28], [1000, 4.3], [3000, 8.2]],
};

describe("cable types", () => {
    for (const [type, points] of Object.entries(SHEETS)) {
        it(`should match the ${type} datasheet`, () => {
            for (const [mhz, db] of points) near(new rf.Cable({ type, lengthFt: 100 }).lossDb(mhz * 1e6), db, 0.08 + 0.015 * db, `${mhz} MHz`);
        });
    }
    it('should list every type, with loss rising with frequency', () => {
        assert.deepEqual(Object.keys(rf.CABLES).sort(), Object.keys(SHEETS).sort());
        for (const c of Object.values(rf.CABLES)) {
            let last = 0;
            for (let f = 1e6; f <= c.dataMaxHz; f *= 1.2) { const v = rf.cableDbPer100ft(c, f); assert.ok(v > last, `${c.name} at ${f}`); last = v; }
        }
    });
    it('should scale loss and delay with length', () => {
        const a = new rf.Cable({ type: "LMR-400", lengthFt: 50 }), b = new rf.Cable({ type: "LMR-400", lengthFt: 250 });
        near(b.lossDb(1.2e9), 5 * a.lossDb(1.2e9), 1e-9);
        near(b.delayS, 250 * 0.3048 / (299792458 * 0.84), 1e-15);
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ powerDbm: 0, offset: 0, Fs: 1e6, fc: 1.2e9 }));
        g.add("c", b, ["t"]);
        const p = g.probe("c"); g.run(8192);
        near(-p.power(4096).dbm, b.lossDb(1.2e9), 0.05);
        near(p.meta.delay, b.delayS, 1e-12);
    });
    it('should make the default custom cable agree with LMR-400 away from its reference point', () => {
        near(new rf.Cable().lossDb(5.8e9), new rf.Cable({ type: "LMR-400" }).lossDb(5.8e9), 0.15);
    });
});
