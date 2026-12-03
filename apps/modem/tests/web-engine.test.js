// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// The engine the modem page runs, here or in a worker: it matches a model run directly, and everything it takes and
// returns can be posted.
import test from "node:test";
import assert from "node:assert/strict";
import rsl from "../../../packages/rsl/dist/rsl.esm.js";

globalThis.rsl = rsl;
await import("../web/teaching.js");
await import("../web/model.js");
const { Modem } = globalThis;

const request = { see: { hide: [], show: [] }, privileged: true, stage: "carrier", passband: false, overview: true, readings: true,
    cards: ["source", "mf"], owners: ["carrier", "@link"], context: { level: "expert", lesson: {}, values: Modem.valuesFor(), locks: [], highlight: [], show: [], selected: "carrier" } };

test("engine: the same bits and readings as a model run directly", () => {
    const engine = Modem.engine(), model = Modem.create(), pinned = { "chan.esn0Db": 9 };
    engine.load({ live: {}, lock: [], override: false, a: pinned, goal: { holdS: 0, conditions: [{ kind: "sync" }] } });
    model.run(32);
    const t = model.stepSeconds, slice = t / 4;
    for (let k = 0; k < 4; k++) model.advance(slice);
    let reply;
    do reply = engine.tick(0, 1e9, null); while (reply.warming);
    reply = structuredClone(engine.tick(t, 1e9, structuredClone(request)));
    assert.ok(Math.abs(reply.got - t) < 1e-12);
    const mine = (rows) => rows.filter((r) => r[3] !== "@link/reading/time").map((r) => r[1]);
    assert.deepEqual(mine(reply.frame.stats), mine(model.stats({ sees: () => true })));
    assert.ok(reply.frame.views.length && reply.frame.overview.length && reply.frame.pinnedStats && reply.frame.goal.state);
    assert.ok(reply.frame.stages.mf[1], "the second run's plot comes with the live one's");
});

test("waterfall: one row for each piece of the newest samples, and a dropout shows in some rows only", () => {
    const m = Modem.create({ "chan.esn0Db": 40, "chan.burstSymbols": 100, "chan.burstPeriod": 2000 });
    m.run(32);
    const w = m.views("channel", { sees: () => true }).find((v) => v.id === "waterfall");
    assert.equal(w.values.length, w.rows * w.cols);
    assert.equal(w.freq.length, w.cols);
    assert.ok(w.spanS > 0);
    // power at the lower edge of the band, row by row
    const edge = Array.from({ length: w.rows }, (_, r) => w.values.slice(r * w.cols, r * w.cols + 20).reduce((a, v) => a + v, 0) / 20);
    assert.ok(Math.max(...edge) - Math.min(...edge) > 10);
});

test("equalizer: against an echo its gain is the echo's inverse, up where the channel is down", () => {
    const m = Modem.create({ "chan.esn0Db": 40, "chan.echoDb": -8, "chan.echoSymbols": 1, "eq.enabled": true, "eq.mu": 0.002 });
    m.run(64);
    const views = m.views("equalizer", { sees: () => true }), of = (id) => views.find((v) => v.id === id);
    assert.ok(of("eq taps") && of("eq response") && of("eq delay") && !of("eq feedback"));
    // this echo, one symbol late and a quarter turn round, adds at +1/4 of the symbol rate and cancels at -1/4
    const { x, y } = of("eq response").series[0], gain = (f) => y[x.findIndex((v) => v >= f - 1e-9)];
    assert.ok(gain(-0.25) - gain(0.25) > 3, `${gain(-0.25)} ${gain(0.25)}`);
});

test("measured curve: fewer errors with more Eb/N0, and a changed set-up starts again", () => {
    const m = Modem.create(), curve = Modem.sweep({ ebn0: [4, 7], errors: 40, bits: 40000 });
    m.run(2);
    const offset = m.values["chan.esn0Db"] - m.ebn0Db;
    curve.follow(m.values, offset);
    while (curve.step());
    const [low, high] = curve.points;
    assert.ok(low.done && high.done && low.errors / low.bits > 3 * high.errors / high.bits, JSON.stringify(curve.points));
    curve.follow({ ...m.values, "chan.esn0Db": 11 }, offset + 0.01);
    assert.ok(curve.points[0].done, "only the Es/N0 changed: the curve stands");
    curve.follow({ ...m.values, "link.modulation": "8psk" }, offset);
    assert.ok(!curve.points[0].done);
});

test("engine: the second run can be hidden, shown and replaced", () => {
    const engine = Modem.engine();
    engine.load({ live: {}, lock: [], override: false, a: { "chan.esn0Db": 9 }, goal: null });
    while (engine.tick(0, 1e9, null).warming);
    const pinned = () => engine.tick(0, 1e9, request).frame?.pinnedStats;
    engine.target(false);
    assert.equal(pinned(), null);
    engine.target(true);
    assert.ok(pinned(), "held, so it needs no new settling");
    engine.pin(Modem.valuesFor());
    assert.ok(engine.tick(0, 0, null).warming);
    engine.unpin();
    assert.equal(pinned(), null);
});
