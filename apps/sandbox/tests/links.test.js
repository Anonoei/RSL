// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";
import * as block from "@rsl/block";

/** steps until the goal is solved (or `max` steps), and says whether it was */
const solves = (b, goal, max = 400) => {
    const t = new block.GoalTracker(goal, sb.evaluator(b));
    for (let i = 0; i < max; i++) { assert.ok(b.step(), b.error?.message); if (t.update(b.timeS()).state === "solved") return true; }
    return false;
};

const FIX = {
    microwave: [["txant", "diameterM", 0.6], ["rxant", "diameterM", 0.6]],
    handheld: [["path", "rxHeightM", 15]],
    shortwave: [["tx", "fc", 12e6]],
    groundwave: [["path", "ground", "sea"]],
    cell: [["path", "txHeightM", 100]],
    relay: [["lna", "nfDb", 2]],
};

test("every link of the catalog is a scenario that checks out, starts unsolved and is solved by what its hints point to", () => {
    for (const f of sb.LINK_FILES) {
        const s = sb.builtin(f.id);
        assert.deepEqual(sb.validate(s.doc).filter(i => i.level === "error"), [], f.id);
        assert.deepEqual(sb.checkGoal(s.doc, s.lesson.goal), [], f.id);
        assert.ok(sb.check(JSON.parse(sb.toJson(s))), f.id);
        assert.ok(!solves(sb.build(s.doc), s.lesson.goal, 40), `${f.id}: solved at the start`);
        const b = sb.build(s.doc);
        for (const [n, p, v] of FIX[f.id]) b.setParam(n, p, v);
        assert.ok(solves(b, s.lesson.goal), `${f.id}: not solved after the fix`);
    }
});

test("what the links lock stays locked: the power cannot be raised to get there", () => {
    for (const f of sb.LINK_FILES) {
        const s = sb.builtin(f.id), b = sb.build(s.doc);
        assert.ok(s.policy.lock.includes("tx.powerDbm"), f.id);
        b.setParam("tx", "powerDbm", f.tx.powerDbm + 20);              // an instructor could; the goal still asks for the old value
        assert.ok(!solves(b, s.lesson.goal, 60), `${f.id}: solved by more power`);
    }
});

test("a link file is read from text, and a bad one says what is wrong", async () => {
    const f = { id: "bench", title: "Bench link", task: "Reach 10 dB.", tx: { carrierHz: 2.4e9, symbolRate: 1e6, powerDbm: 0 },
        txAntenna: { type: "Antenna", params: { diameterM: 0.3 } }, path: [{ type: "FreeSpacePath", params: { distanceM: 100 } }],
        rxAntenna: { type: "Antenna", params: { diameterM: 0.3 } }, requiredCnDb: 10 };
    const s = await sb.decode(JSON.stringify(f));
    assert.equal(s.id, "bench");
    assert.deepEqual(s.doc.nodes.map(n => n.id), ["tx", "txant", "path", "rxant", "mf"]);
    assert.ok(solves(sb.build(s.doc), s.lesson.goal, 60), "100 m at 2.4 GHz has plenty");
    for (const [edit, why] of [[x => { delete x.path; }, /path|tx/], [x => { x.tx.carrierHz = -1; }, /carrier/], [x => { x.id = "a b"; }, /id/], [x => { x.path = []; }, /path/]]) {
        const bad = structuredClone(f); edit(bad);
        await assert.rejects(() => sb.decode(JSON.stringify(bad)), why);
    }
    await assert.rejects(() => sb.decode(JSON.stringify({ ...f, requiredCnDb: 10, path: [{ type: "NoSuchBlock", params: {} }] })), /does not exist/);
});

test("the framing scenario: frames arrive but fail until the deframer is set like the encapsulator", () => {
    const s = sb.builtin("framing"), b = sb.build(s.doc);
    assert.ok(!solves(b, s.lesson.goal, 100), "unsolved at the start");
    const st = () => b.blocks.get("dfr").stats;
    assert.ok(st().seen > 100 && st().good === 0, JSON.stringify(st()));      // frames are found, none passes
    b.setParam("dfr", "fcs", "crc32");
    assert.ok(!solves(b, s.lesson.goal, 100), "the check sequence alone is not enough");
    b.setParam("dfr", "stuffing", true);
    assert.ok(solves(b, s.lesson.goal, 300), "solved once both match");
});

test("the carrier-to-noise reading is the signal over the noise in one symbol rate, and is nothing when there is no signal", () => {
    const f = sb.LINK_FILES.find(x => x.id === "shortwave"), b = sb.build(sb.linkScenario(f).doc);
    for (let i = 0; i < 10; i++) b.step();
    assert.equal(sb.measure(b, "rxant", "cnDb"), null, "20 MHz is above the maximum usable frequency");
    b.setParam("tx", "fc", 12e6);
    for (let i = 0; i < 10; i++) b.step();
    const v = sb.measure(b, "rxant", "cnDb");
    assert.ok(v > 25 && v < 45, `${v}`);
});

const base = () => ({ id: "bench", title: "Bench link", task: "Reach 10 dB.", tx: { carrierHz: 2.4e9, symbolRate: 1e6, powerDbm: 0 },
    txAntenna: { ref: "antenna:dish-0.3m" }, path: [{ type: "FreeSpacePath", params: { distanceM: 100 } }], rxAntenna: { ref: "antenna:dish-0.3m", params: { diameterM: 0.5 } }, requiredCnDb: 10 });

test("link files refer to the catalog: antennas by name (with changes), bands, sites and faults", () => {
    const f = base(); f.band = "ism-2.4g"; f.faults = ["lna-degraded"]; f.lna = { gainDb: 20, nfDb: 2 };
    f.sites = { tx: "ridge-north", rx: "valley-town" }; f.path = [{ type: "FreeSpacePath" }];
    const s = sb.linkScenario(f), n = id => s.doc.nodes.find(x => x.id === id);
    assert.equal(n("txant").type, "Antenna");
    assert.equal(n("txant").params.diameterM, 0.3);
    assert.equal(n("rxant").params.diameterM, 0.5, "the file's own setting wins over the catalog's");
    assert.equal(n("lna").params.nfDb, 9, "the fault is on");
    assert.ok(n("path").params.distanceM > 30e3 && n("path").params.distanceM < 60e3, `${n("path").params.distanceM}`);
    assert.match(s.lesson.background, /km/);
    assert.ok(s.lesson.hints.some(h => /noisier/.test(h)), "the fault is told to whoever reads the hints");
});

test("a link file that does not fit its catalog says why", () => {
    const bad = (edit, why) => { const f = base(); edit(f); assert.throws(() => sb.linkScenario(f), why); };
    bad(f => { f.band = "hf-40m"; }, /outside the band/);
    bad(f => { f.band = "nowhere"; }, /band is not in the catalog/);
    bad(f => { f.txAntenna = { ref: "antenna:giant" }; }, /not in the catalog/);
    bad(f => { f.sites = { tx: "ridge-north", rx: "atlantis" }; }, /sites need/);
    bad(f => { f.faults = ["no-such-fault"]; }, /faults are names/);
    bad(f => { f.faults = [{ node: "mf", param: "nonsense", value: 1 }]; }, /no setting/);
    bad(f => { f.faults = [{ node: "ghost", param: "x", value: 1 }]; }, /does not have/);
    bad(f => { f.relays = [{ gainDb: 10, txAntenna: { ref: "antenna:dish-0.3m" }, path: [], rxAntenna: { ref: "antenna:dish-0.3m" } }]; }, /needs one to eight/);
    bad(f => { f.txAntenna = { type: "Nope" }; }, /does not exist/);
});

test("a link with relays is one chain; its goal is read at the last receiver, and the fault makes the difference", () => {
    const s = sb.builtin("relay");
    assert.deepEqual(s.doc.nodes.map(n => n.id), ["tx", "txant", "path", "path2", "rxant", "lna", "relay", "txant2", "leg2", "rxant2", "lna2", "mf"]);
    assert.equal(s.lesson.goal.conditions[0].node, "lna2");
    assert.equal(s.doc.nodes.find(n => n.id === "lna").params.nfDb, 9);
});

test("a goal can ask for the carrier-to-noise ratio in a bandwidth of its own", () => {
    const s = sb.builtin("shortwave"), c = s.lesson.goal.conditions[0];
    assert.deepEqual(sb.checkGoal(s.doc, { holdS: 1e-3, conditions: [{ ...c, bandwidthHz: 100 }] }), []);
    assert.match(sb.checkGoal(s.doc, { holdS: 1e-3, conditions: [{ ...c, bandwidthHz: -5 }] })[0], /above 0/);
    assert.match(sb.checkGoal(s.doc, { holdS: 1e-3, conditions: [{ ...c, metric: "powerDbm", bandwidthHz: 100 }] })[0], /only carrier/);
    const b = sb.build(s.doc); b.setParam("tx", "fc", 12e6); for (let i = 0; i < 10; i++) b.step();
    const one = sb.measure(b, "rxant", "cnDb"), four = sb.measure(b, "rxant", "cnDb", 4 * 2400);
    assert.ok(Math.abs(one - four - 6.02) < 0.7, `${one} ${four}`);        // the whole signal is inside both; four times the bandwidth, four times the noise
});

test("an Atmosphere block of a link file can take its rain and gas loss from the climate maps for a site", async () => {
    const rf = await import("@rsl/rf");
    const f = base(); f.tx.carrierHz = 20e9;
    f.path = [{ type: "FreeSpacePath", params: { distanceM: 38e6 } }, { type: "Atmosphere", climate: { site: "harbor", elevationDeg: 30, percent: 0.1 } }];
    const s = sb.linkScenario(f), a = s.doc.nodes.find(n => n.id === "path2").params;
    const harbor = sb.SITES.harbor, want = rf.siteAttenuationDb({ latDeg: harbor.latDeg, lonDeg: harbor.lonDeg, freqHz: 20e9, elevationDeg: 30, percent: 0.1, stationHeightKm: harbor.heightM / 1e3 });
    assert.ok(a.rainDb > 0.1 && Math.abs(a.rainDb - want.rainDb) < 0.01, `${a.rainDb} ${want.rainDb}`);
    assert.ok(Math.abs(a.gasDb - want.gasDb) < 0.01);
    f.path[1].params = { rainDb: 3 };
    assert.equal(sb.linkScenario(f).doc.nodes.find(n => n.id === "path2").params.rainDb, 3, "a setting of the file wins");
    f.path[1].climate.elevationDeg = 2;
    assert.throws(() => sb.linkScenario(f), /elevation from 5 to 90/);
    f.path[0].climate = { site: "harbor", elevationDeg: 30 };
    f.path[1].climate = undefined;
    assert.throws(() => sb.linkScenario(f), /belongs on an Atmosphere/);
});
