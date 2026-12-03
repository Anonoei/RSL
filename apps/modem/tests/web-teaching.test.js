// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// The views that show how the link works.
import test from "node:test";
import assert from "node:assert/strict";
import rsl from "../../../packages/rsl/dist/rsl.esm.js";

globalThis.rsl = rsl;
await import("../web/teaching.js");
await import("../web/model.js");
const { Modem, ModemTeach } = globalThis;

const qpsk = Float64Array.from([1, 1, -1, 1, -1, -1, 1, -1], (v) => v / Math.SQRT2);

test("teaching: clean symbols have no close calls, and a lock at every quarter turn", () => {
    const symbols = Float64Array.from({ length: 800 }, (_, k) => qpsk[(2 * Math.floor(k / 2) % 8) + (k % 2)]);
    assert.equal(ModemTeach.decisions(symbols, qpsk).marked.x.length, 0);
    const { x, y } = ModemTeach.phaseCurve(symbols, qpsk).series[0], at = (deg) => y[x.indexOf(deg)];
    for (const deg of [-90, 0, 90]) assert.ok(Math.abs(at(deg)) < 1e-6 && at(deg - 9) < 0 && at(deg + 9) > 0, `${deg}`);
    const h = ModemTeach.noiseHistogram(symbols, qpsk);
    assert.ok(Math.abs(h.series[0].y.reduce((a, v) => a + v, 0) - 1) < 1e-9);
});

test("teaching: each stage gives its views once the link has run", () => {
    const m = Modem.create({ "link.code": "hamming", "chan.esn0Db": 14 });
    m.run(32);
    const ids = (stage) => m.views(stage, { sees: () => true }).map((v) => v.id);
    const expected = { shaper: ["pulse build", "transitions"], mf: ["transitions"], timing: ["timing s-curve"], carrier: ["decisions", "noise histogram", "phase s-curve"],
        demapper: ["decisions", "noise histogram"], framer: ["frame"], ber: ["efficiency"] };
    for (const [stage, want] of Object.entries(expected)) for (const id of want) assert.ok(ids(stage).includes(id), `${stage}: ${id} in ${ids(stage)}`);
    const s = m.views("timing", { sees: () => true }).find((v) => v.id === "timing s-curve").series[0];
    const mid = s.x.indexOf(0);
    assert.ok(s.y[mid - 1] < 0 && s.y[mid + 1] > 0, `${[...s.y]}`);
});
