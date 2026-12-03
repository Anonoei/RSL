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

test("teaching: error bursts are counted by their length, and the sync word fits where it is", () => {
    const flags = new Uint8Array(1024);
    for (const k of [10, 12, 14, 500]) flags[k] = 1;
    const [timeline, bursts] = ModemTeach.errors(flags);
    assert.equal(timeline.series[0].y.reduce((a, v) => a + v, 0), 4);
    assert.match(bursts.title, /of 2 error bursts/);
    const reference = Float64Array.from([1, 0, 1, 0, -1, 0, 1, 0]), symbols = new Float64Array(40);
    symbols.set(reference, 12);
    const { x, y } = ModemTeach.syncPeak(symbols, reference, 0.65).series[0];
    assert.equal(x[y.indexOf(Math.max(...y))], 6);
});

test("teaching: third-order products rise three times as fast as the tones", () => {
    const cubic = (a) => [a - a ** 3, 0];
    const [tone, third] = ModemTeach.twoTone(cubic, 0, 15, 5).series;
    const slope = (s) => (s.y[10] - s.y[0]) / (s.x[10] - s.x[0]);
    assert.ok(Math.abs(slope(tone) - 1) < 0.05 && Math.abs(slope(third) - 3) < 0.05, `${slope(tone)} ${slope(third)}`);
});

test("teaching: through a unit gain, each tone comes out at the power it went in with", () => {
    const [tone] = ModemTeach.twoTone((a) => [a, 0], 10, 20, 15).series;
    assert.ok(tone.x.every((x, k) => Math.abs(tone.y[k] - x) < 0.02), `${tone.x[0]} ${tone.y[0]}`);
});

test("teaching: each stage gives its views once the link has run", () => {
    const m = Modem.create({ "link.code": "hamming", "chan.esn0Db": 14 });
    m.run(32);
    const ids = (stage) => m.views(stage, { sees: () => true }).map((v) => v.id);
    const expected = { scrambler: ["scrambling"], pa: ["two tone"], lnb: ["phase noise"], framesync: ["sync peak"], shaper: ["pulse build", "transitions", "ccdf", "eye q"], mf: ["transitions"], timing: ["timing s-curve"], carrier: ["decisions", "noise histogram", "phase s-curve", "persistence", "mer history"],
        demapper: ["decisions", "noise histogram"], framer: ["frame"], ber: ["efficiency", "error timeline", "bursts"] };
    for (const [stage, want] of Object.entries(expected)) for (const id of want) assert.ok(ids(stage).includes(id), `${stage}: ${id} in ${ids(stage)}`);
    const s = m.views("timing", { sees: () => true }).find((v) => v.id === "timing s-curve").series[0];
    const mid = s.x.indexOf(0);
    assert.ok(s.y[mid - 1] < 0 && s.y[mid + 1] > 0, `${[...s.y]}`);
});

test("teaching: the decoder shows its survivors and CRC, and the modulator names its I/Q flaws", () => {
    const m = Modem.create({ "link.code": "conv 1/2", "link.crc": true, "chan.esn0Db": 14, "mod.loLeakDbm": -20 });
    m.run(32);
    const views = (stage) => new Map(m.views(stage, { sees: () => true }).map((v) => [v.id, v]));
    const paths = views("decoder").get("survivors").series;
    assert.equal(paths.length, 64);
    assert.equal(new Set(paths.map((p) => p.y[0])).size, 1);
    assert.ok(views("decoder").has("crc steps"));
    assert.match(views("mod").get("spectrum").lines[0].label, /carrier leak/);
    assert.ok(views("mf").has("mf steps") && views("mf").has("delay") && views("carrier").has("evm symbols"));
});
