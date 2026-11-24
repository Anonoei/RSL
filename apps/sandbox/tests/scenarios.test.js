// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";
import * as block from "@rsl/block";

const run = (doc, steps) => { const b = sb.build(doc); for (let i = 0; i < steps; i++) assert.ok(b.step(), b.error?.message); return b; };

test("every built-in scenario is valid, runs, and names only nodes that exist", () => {
    for (const { id } of sb.builtinList()) {
        const s = sb.builtin(id), ids = new Set(s.doc.nodes.map((n) => n.id));
        assert.deepEqual(sb.validate(s.doc).filter((i) => i.level === "error"), [], id);
        for (const n of s.policy.highlight) assert.ok(ids.has(n), `${id}: ${n}`);
        if (id !== "blackbox") assert.deepEqual([s.policy.hide, s.policy.show], [[], []], `${id}: hides nothing beyond the defaults`);
        if (s.lesson.goal) assert.deepEqual(sb.checkGoal(s.doc, s.lesson.goal), [], id);
        for (const l of s.policy.lock) assert.ok(ids.has(l.split(".")[0]) || l.startsWith("link.") || l.startsWith("reference."), `${id}: ${l}`);
        if (id !== "modem" && id !== "reference" && id !== "wiring" && id !== "blackbox" && id !== "interference") run(s.doc, 3);
    }
});

test("the bent-pipe link recovers the carrier, and the satellite's ALC holds the TWTA level against more drive", () => {
    const s = sb.builtin("link"), b = run(s.doc, 10);
    const scene = b.graph.spectrum(512).get("mf");
    assert.equal(scene.length, 1);
    const cn = block.carrierToNoise(scene[0], 1e6).cnDb;
    assert.ok(cn > 5 && cn < 40, `C/N ${cn} dB`);
    const twta = () => b.probes.get("twta").power().dbm, lna = () => b.probes.get("lna").power().dbm;
    const out0 = twta(), in0 = lna();
    b.setParam("tx", "powerDbm", 4);
    for (let i = 0; i < 8; i++) b.step();
    assert.ok(lna() - in0 > 3, `the uplink drive rose ${lna() - in0} dB`);
    // the satellite's ALC holds the TWTA's drive, so its output hardly follows
    assert.ok(Math.abs(twta() - out0) < 1.5, `TWTA output moved ${twta() - out0} dB`);
});

/** follows a goal for `seconds` of simulated time and says which states it went through */
const judge = (b, goal, seconds) => {
    const t = new block.GoalTracker(goal, sb.evaluator(b)), seen = new Set(), end = b.timeS() + seconds;
    do { assert.ok(b.step(), b.error?.message); seen.add(t.update(b.timeS()).state); } while (b.timeS() < end);
    return seen;
};
const rewired = (id, edit) => { const s = sb.builtin(id); edit(s.doc); return { goal: s.lesson.goal, b: sb.build(s.doc) }; };
/** `to` takes its input from `from` instead of whatever fed it */
const wire = (d, from, to, port = 0) => { d.edges = d.edges.filter((e) => !(e.to === to && e.port === port)); d.edges.push({ from, to, port }); };

test("the transmit path's goal is met once the amplifier is driven into compression", () => {
    const s = sb.builtin("transmit"), b = run(s.doc, 4);
    assert.ok(!judge(b, s.lesson.goal, 7e-3).has("solved"), "not solved at the default drive, however long it runs");
    b.setParam("hpa", "gainDb", 60);
    assert.ok(judge(b, s.lesson.goal, 7e-3).has("solved"));
});
test("the modem link: clean at high Es/N0, with errors at low, and the error meter's goal follows", () => {
    const s = sb.builtin("modem");
    const go = (esn0, steps = 40) => { const d = structuredClone(s.doc); d.nodes.find((n) => n.id === "chan").params.esn0Db = esn0; return run(d, steps); };
    const clean = go(36), noisy = go(10);
    const ber = (b) => sb.measure(b, "ber", "ber");
    assert.equal(ber(clean), 0);
    assert.ok(ber(noisy) > 1e-3, `ber ${ber(noisy)}`);
});

test("the modem link gives the same bit errors whether it is advanced in large steps or in small ones", () => {
    const s = sb.builtin("modem");
    s.doc.nodes.find((n) => n.id === "chan").params.esn0Db = 12;
    const total = 40 * s.doc.run.chunk;
    const ber = (slice) => {
        const b = sb.build(structuredClone(s.doc));
        b.step(s.doc.run.chunk);
        const fs = b.timeBase();
        for (let done = 0; done < total; done += slice) assert.ok(b.advance(Math.min(slice, total - done) / fs), b.error?.message);
        const st = b.blocks.get("ber").stats;
        return { rate: st.errors / st.bits, bits: st.bits };
    };
    const big = ber(s.doc.run.chunk), small = ber(s.doc.run.chunk / 7);
    assert.ok(big.bits > 0 && small.bits > 0);
    // the same bits and noise go through, so the error ratio agrees to well within the noise of the measurement
    assert.ok(Math.abs(big.rate - small.rate) < 0.35 * Math.max(big.rate, small.rate), `${big.rate} against ${small.rate}`);
});

test("modem link: starts unsolved, and a code solves it, in large steps or small", () => {
    const start = sb.builtin("modem");
    assert.ok(!judge(sb.build(start.doc), start.lesson.goal, 0.07).has("solved"));
    assert.equal(sb.rules(start.policy).canEditParam("chan", "esn0Db"), false, "the channel is locked for students");
    for (const id of ["modem", "reference"]) for (const [node, param] of [["pa", "gainDb"], ["shp", "powerDbm"]])
        assert.equal(sb.rules(sb.builtin(id).policy).canEditParam(node, param), false, `${id}: ${node}.${param}`);
    for (const slice of [1, 64]) {
        const s = sb.builtin("modem");
        s.doc.shared.link.code = "conv 1/2";
        s.doc.run.chunk = Math.max(64, Math.round(s.doc.run.chunk / slice));
        assert.ok(judge(sb.build(s.doc), s.lesson.goal, 0.07).has("solved"), `steps 1/${slice}`);
    }
});

test("modem link: known bypasses never solve it", () => {
    const bypasses = {
        "meter fed from the source twice": (d) => wire(d, "src", "ber", 1),
        "channel left out": (d) => wire(d, "filt", "agc"),
        "weak code in tiny steps": (d) => { d.shared.link.code = "conv 2/3"; d.run.chunk = 64; },
        "more drive instead of a code": (d) => { d.nodes.find((n) => n.id === "pa").params.gainDb = 20; },
        "a stronger modulator instead of a code": (d) => { d.nodes.find((n) => n.id === "shp").params.powerDbm = 50; },
    };
    for (const [name, edit] of Object.entries(bypasses)) {
        const { b, goal } = rewired("modem", edit);
        assert.ok(!judge(b, goal, 0.18).has("solved"), name);
    }
});

test("an error meter's counts start again when a setting changes", () => {
    const s = sb.builtin("modem"), b = run(s.doc, 40);
    assert.ok(b.blocks.get("ber").stats.bits > 0);
    b.setParam("chan", "esn0Db", 30);
    assert.equal(b.blocks.get("ber").stats.bits, 0);
});

test("a MER goal is not solved on a dead link", () => {
    const s = sb.builtin("modem"), goal = { conditions: [{ kind: "metric", node: "dem", metric: "merDb", op: ">", value: 3 }], holdS: 1e-3 };
    const b = run(s.doc, 40);
    assert.ok(judge(b, goal, 0.005).has("solved"), "a working link has an MER");
    b.setParam("chan", "esn0Db", -10);
    for (let i = 0; i < 40; i++) b.step();
    assert.ok(!judge(b, goal, 0.02).has("solved"));
    assert.equal(sb.measure(b, "dem", "merDb"), null);
});

test("a goal that names a missing block or an unfit reading is refused", () => {
    const { doc } = sb.builtin("modem"), goal = (c) => ({ conditions: [c], holdS: 1 });
    const bad = [{ kind: "nope" }, { kind: "sync", node: "gone" }, { kind: "errorRate", node: "src", max: 0 },
        { kind: "errorRate", node: "ber", max: NaN }, { kind: "metric", node: "ber", metric: "merDb", op: ">", value: "x" },
        { kind: "setting", target: "chan.nothing", in: [1] }, { kind: "refLocked", node: "src" }, { kind: "path", from: "src", to: "dsc", through: [] }];
    for (const c of bad) assert.ok(sb.checkGoal(doc, goal(c)).length, JSON.stringify(c));
    assert.deepEqual(sb.checkGoal(doc, goal({ kind: "setting", target: "link.code", in: ["conv 1/2"] })), []);
    const s = sb.builtin("modem"); s.lesson.goal = goal(bad[1]);
    assert.throws(() => sb.check(s), /goal/);
});

test("station reference: solved by reconnecting the LNB, live, and not while the source is off", () => {
    const s = sb.builtin("reference"), b = sb.build(s.doc);
    const state = () => ["mod", "buc", "lnb", "demod"].map((id) => sb.referenceStatus(b, id).state);
    assert.ok(sb.usesReference(s.doc));
    assert.ok(!judge(b, s.lesson.goal, 0.07).has("solved"));
    assert.deepEqual(state(), ["locked", "locked", "no-reference", "locked"]);
    assert.equal(sb.rules(s.policy).canEditParam("lnb", "reference"), true);
    for (const [node, param] of [["lnb", "freeRunPpm"], ["demod", "oscillatorHz"], ["demod", "freeRunPpm"], ["fa", "enabled"]])
        assert.equal(sb.rules(s.policy).canEditParam(node, param), false, `${node}.${param}`);
    b.setParam("lnb", "reference", "external");
    assert.ok(judge(b, s.lesson.goal, 0.07).has("solved"), `ber ${sb.measure(b, "ber", "ber")}`);
    // without a source the up-converter mutes and nothing arrives; the source back, the link recovers
    b.setReference("source", "off");
    for (let i = 0; i < 30; i++) b.step();
    assert.deepEqual(state(), ["no-reference", "muted", "no-reference", "no-reference"]);
    assert.deepEqual(sb.readings(b, "buc").slice(0, 3).map((r) => r[0]), ["Reference", "Data", "Power"]);
    assert.equal(sb.readings(b, "buc")[2][1], "no signal");
    for (const id of ["buc", "mf", "dem"]) assert.ok(sb.nodeViews(b, id).every((v) => !v.id.endsWith("error")), id);
    b.setReference("source", "gpsdo");
    assert.ok(judge(b, s.lesson.goal, 0.07).has("solved"), `ber ${sb.measure(b, "ber", "ber")}`);
});

test("station reference: known bypasses never solve it", () => {
    const set = (d, id, params) => Object.assign(d.nodes.find((n) => n.id === id).params, params);
    const bypasses = {
        "LNB deleted": (d) => { d.nodes = d.nodes.filter((n) => n.id !== "lnb"); d.edges = d.edges.filter((e) => e.from !== "lnb" && e.to !== "lnb"); wire(d, "chan", "demod"); },
        "error cancelled at the demodulator": (d) => set(d, "demod", { reference: "unconnected", oscillatorHz: 10.75e9, freeRunPpm: -50 }),
        "meter fed from the source twice": (d) => wire(d, "src", "ber", 1),
        "equipment left out": (d) => wire(d, "chan", "agc"),
    };
    for (const [name, edit] of Object.entries(bypasses)) {
        const { b, goal } = rewired("reference", edit);
        assert.ok(!judge(b, goal, 0.1).has("solved"), name);
    }
});
test("a graph with no equipment on the reference does not offer it", () => {
    assert.equal(sb.usesReference(sb.builtin("modem").doc), false);
    assert.equal(sb.usesReference(sb.builtin("link").doc), false, "a converter on its own oscillator does not");
});

test("a goal watch follows the graph of the moment, and starts the hold again on a rebuilt one", () => {
    const s = sb.builtin("transmit"), goal = { conditions: [{ kind: "path", from: "tx", to: "txant", through: ["hpa"] }], holdS: 1e-3 };
    let b = null; const watch = new sb.GoalWatch(goal, () => b);
    assert.equal(watch.update().state, "checking", "nothing built");
    b = run(s.doc, 1); watch.update(); for (let i = 0; i < 4; i++) b.step();
    assert.equal(watch.update().state, "solved");
    b = run(s.doc, 1);
    assert.equal(watch.update().state, "checking");
});

test("station wiring: the unit with no wire has no reference; wiring it solves the link, and cutting the source's output unsolves it", () => {
    const s = sb.builtin("wiring"), b = sb.build(s.doc);
    const state = () => ["mod", "buc", "lnb", "demod"].map((id) => sb.referenceStatus(b, id).state);
    assert.ok(!sb.usesReference(s.doc), "the shared station is not in use");
    assert.ok(!judge(b, s.lesson.goal, 0.07).has("solved"));
    assert.deepEqual(state(), ["locked", "locked", "no-reference", "locked"]);
    const wired = sb.build({ ...s.doc, osc: [...s.doc.osc, { from: "dist", to: "lnb", input: "ref" }] });
    assert.deepEqual(["mod", "buc", "lnb", "demod"].map((id) => (wired.step(), sb.referenceStatus(wired, id).state)), ["locked", "locked", "locked", "locked"]);
    assert.ok(judge(wired, s.lesson.goal, 0.07).has("solved"), `ber ${sb.measure(wired, "ber", "ber")}`);
    wired.setParam("ref", "outputOn", false);
    for (let i = 0; i < 30; i++) wired.step();
    assert.ok(["mod", "buc", "lnb", "demod"].every((id) => /no-reference|muted/.test(sb.referenceStatus(wired, id).state)));
});

test("black box: a sealed LNB shows only its reference; setting it locks the unit and brings the carrier down to 1.25 GHz", () => {
    const s = sb.builtin("blackbox"), b = sb.build(s.doc), down = "lnb1_down", r = sb.rules(s.policy);
    assert.equal(s.doc.groups[0].sealed, true);
    assert.equal(s.doc.groups[0].collapsed, true);
    // students see the box and what comes out of it, and of its parts only what was shown
    assert.equal(r.sees(`${down}/setting/reference`), true);
    assert.equal(r.sees(`${down}/setting/loHz`), false);
    assert.equal(r.sees("lnb1_lna/setting/gainDb"), false);
    assert.ok(!judge(b, s.lesson.goal, 0.02).has("solved"));
    const off = b.probes.get("lnb1_down").meta.fc;
    b.setParam(down, "reference", "external");
    assert.ok(judge(b, s.lesson.goal, 0.02).has("solved"));
    assert.ok(Math.abs(b.probes.get("lnb1_down").meta.fc - 1.25e9) < 1e4, `carrier at ${b.probes.get(down).meta.fc}`);
    assert.ok(off !== undefined);
});

test("interference: starts unsolved, and error correction with an interleaver solves it; correction alone does not", () => {
    const s = sb.builtin("interference");
    const solved = (link) => { const d = structuredClone(s.doc); d.shared.link = { ...d.shared.link, ...link }; const b = sb.build(d); return judge(b, s.lesson.goal, 0.03).has("solved"); };
    assert.ok(!solved({}), "as given");
    assert.ok(!solved({ code: "conv 1/2" }), "correction alone");
    assert.ok(solved({ code: "conv 1/2", interleaveDepth: 16 }), "correction and an interleaver");
    // the jammer off is not a solution a student can reach: it is locked
    assert.equal(sb.rules(s.policy).canEditParam("jam", "powerDbm"), false);
    // x
    const bypass = structuredClone(s.doc); bypass.shared.link = { code: "conv 1/2", interleaveDepth: 16 };
    bypass.edges = bypass.edges.filter((e) => !(e.to === "pkt" && e.port === 1)); bypass.edges.push({ from: "src", to: "pkt", port: 1 });
    assert.ok(!judge(sb.build(bypass), s.lesson.goal, 0.02).has("solved"), "packets fed straight to the meter");
});
