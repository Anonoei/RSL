// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

const node = (id, type, params = {}) => ({ id, type, x: 0, y: 0, params: { ...sb.defaultsOf(sb.typeOf(type).params), ...params }, extra: sb.defaultsOf(sb.typeOf(type).extra) });
/** a signal on a cable from a bias-T to a down-converter (an LNB), powered and referenced from the cable */
const lnb = (supply = {}, unit = {}, bias = {}, osc) => ({
    ...sb.emptyDoc("t"),
    nodes: [node("s", "ToneSource", { fc: 11e9 }), node("bt", "BiasT", bias), node("psu", "DcSupply", { volts: 18, ...supply }),
        node("ref", "ReferenceSource"), node("lnb", "Converter", { direction: "down", loHz: 10.2e9, power: "coax", reference: "coax", seed: 1, ...unit })],
    edges: [{ from: "s", to: "bt", port: 0 }, { from: "bt", to: "lnb", port: 0 }],
    osc: osc ?? [{ from: "psu", to: "bt", input: "dc" }, { from: "ref", to: "bt", input: "ref" }],
});
const run = (d) => { const b = sb.build(d); for (let i = 0; i < 3; i++) b.step(4096); return b; };
const state = (b) => b.blocks.get("lnb").status();
const power = (b) => b.probes.get("lnb").power().dbm;

test("a unit powered and referenced from the cable runs when the cable carries both", () => {
    const b = run(lnb());
    assert.equal(state(b).state, "locked");
    assert.ok(power(b) > -200 && Number.isFinite(power(b)));
    assert.match(b.blocks.get("lnb").powerText(), /powered from the coax/);
    assert.equal(b.probes.get("lnb").meta.tags.coax, undefined, "the cable ends at the unit");
});
test("no supply, a supply that is off, too low a voltage or too little current: the unit is off, undamaged", () => {
    for (const [what, d, why] of [["no supply wired", lnb({}, {}, {}, [{ from: "ref", to: "bt", input: "ref" }]), /no DC/], ["supply off", lnb({ on: false }), /no DC/],
        ["too low", lnb({ volts: 8 }), /outside/], ["too high but safe", lnb({ volts: 22 }), /outside/], ["current limit", lnb({ maxA: 0.1 }), /needs/]]) {
        const b = run(d);
        assert.equal(state(b).state, "muted", what);
        assert.match(b.blocks.get("lnb").powerText(), why, what);
        assert.equal(b.blocks.get("lnb").get("damaged"), false, what);
    }
});
test("the wrong way round, or far too high: damaged, and it stays so until it is cleared", () => {
    for (const volts of [-18, 30]) {
        const b = run(lnb({ volts }));
        assert.equal(b.blocks.get("lnb").get("damaged"), true, `${volts} V`);
        assert.equal(state(b).state, "muted");
        b.setParam("psu", "volts", 18);                          // put right, it is still broken
        b.step(4096); b.step(4096);
        assert.equal(state(b).state, "muted", "damage stays");
        b.setParam("lnb", "damaged", false);                     // the instructor clears it
        b.step(4096); b.step(4096);
        assert.equal(state(b).state, "locked");
    }
});
test("the 10 MHz on the cable is the unit's reference: without it, or from a source that is off, none", () => {
    assert.match(state(run(lnb({}, {}, {}, [{ from: "psu", to: "bt", input: "dc" }]))).state, /no-reference|muted/);
    const b = run(lnb());
    b.setParam("ref", "outputOn", false);
    b.step(4096); b.step(4096);
    assert.match(state(b).state, /no-reference|muted/);
    b.setParam("ref", "gpsAntenna", false); b.setParam("ref", "outputOn", true);
    b.step(4096); b.step(4096);
    assert.equal(state(b).state, "holdover");
});
test("a DC block takes what the cable carries off", () => {
    const d = lnb();
    d.nodes.push(node("blk", "DcBlock"));
    d.edges = [{ from: "s", to: "bt", port: 0 }, { from: "bt", to: "blk", port: 0 }, { from: "blk", to: "lnb", port: 0 }];
    const b = run(d);
    assert.match(b.blocks.get("lnb").powerText(), /off: no DC/);
});
test("the 22 kHz tone switches the LNB's LO to its high-band frequency", () => {
    const low = run(lnb({}, { loHighHz: 10.6e9 })), high = run(lnb({}, { loHighHz: 10.6e9 }, { tone22k: true }));
    const fc = (b) => b.probes.get("lnb").meta.fc;
    assert.equal(Math.round(fc(low)), 11e9 - 10.2e9);
    assert.equal(Math.round(fc(high)), 11e9 - 10.6e9);
});
test("a DC wire goes to a bias-T's DC input only, and a bias-T takes a DC supply only", () => {
    const d = lnb();
    assert.match(sb.checkOscEdge(d, { from: "psu", to: "lnb", input: "dc" }), /no DC input/);
    assert.match(sb.checkOscEdge(d, { from: "ref", to: "bt", input: "dc" }), /only a DC supply/);
    assert.match(sb.checkOscEdge(d, { from: "psu", to: "lnb" }), /no oscillator input|DC supply goes/);
    assert.equal(sb.checkOscEdge(d, { from: "psu", to: "bt", input: "dc" }), null);
});
