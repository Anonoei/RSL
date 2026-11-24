// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

const clone = (x) => JSON.parse(JSON.stringify(x));
const two = () => {
    const d = sb.emptyDoc("two");
    d.nodes.push({ id: "a", type: "ToneSource", x: 0, y: 0, params: {} }, { id: "b", type: "Gain", x: 0, y: 0, params: { gainDb: 6 } });
    d.edges.push({ from: "a", to: "b", port: 0 });
    return d;
};

test("a document survives JSON and builds in dependency order, whatever order the nodes are listed in", () => {
    const d = two();
    d.nodes.reverse();
    const again = clone(d);
    assert.deepEqual(again, d);
    assert.deepEqual(sb.order(again), ["a", "b"]);
    const built = sb.build(again);
    assert.deepEqual(built.graph.ids(), ["a", "b"]);
    assert.ok(built.step());
    assert.ok(built.probes.get("b").count > 0);
});

test("validation finds an unknown type, a missing or surplus input, a loop and a mismatched kind of data", () => {
    const msgs = (d) => sb.validate(d).map((i) => `${i.level}: ${i.node ?? ""} ${i.message}`);
    let d = two(); d.nodes[0].type = "Nope";
    assert.match(msgs(d).join("\n"), /unknown block type/);
    d = two(); d.edges = [];
    assert.match(msgs(d).join("\n"), /b needs 1 input/);
    d = two(); d.edges.push({ from: "a", to: "b", port: 1 });
    assert.match(msgs(d).join("\n"), /b takes at most 1 input/);
    d = two(); d.nodes[0] = { id: "a", type: "Gain", x: 0, y: 0, params: {} }; d.edges.push({ from: "b", to: "a", port: 0 });
    assert.match(msgs(d).join("\n"), /loop/);
    d = sb.emptyDoc("kinds");
    d.nodes.push({ id: "bits", type: "BitSource", x: 0, y: 0, params: {} }, { id: "g", type: "Gain", x: 0, y: 0, params: {} });
    d.edges.push({ from: "bits", to: "g", port: 0 });
    const w = sb.validate(d).filter((i) => i.level === "warning");
    assert.equal(w.length, 1);
    assert.match(w[0].message, /bits/);
    assert.throws(() => sb.build(Object.assign(two(), { edges: [] })), /needs 1 input/);
});

test("a parameter can change while the graph runs, and a refused value says why", () => {
    const built = sb.build(two());
    built.step();
    const before = built.probes.get("b").power().dbm;
    built.setParam("b", "gainDb", 12);
    built.step(); built.step();
    assert.ok(built.probes.get("b").power().dbm > before + 3);
    assert.throws(() => built.setParam("b", "gainDb", "loud"));
});

test("the graph's inputs and outputs default to its sources and its ends", () => {
    assert.deepEqual(sb.ioOf(two()), { inputs: ["a"], outputs: ["b"] });
    const d = two(); d.io = { inputs: ["a", "zzz"], outputs: ["a"] };
    assert.deepEqual(sb.ioOf(d), { inputs: ["a"], outputs: ["a"] });
});

test("layout puts a node to the right of the one before it, wraps long paths and starts a row for each group", () => {
    const d = two(); sb.layout(d);
    assert.ok(d.nodes[1].x > d.nodes[0].x);
    const link = sb.builtin("link").doc, xs = link.nodes.map((n) => n.x), ys = new Set(link.nodes.map((n) => n.y));
    assert.ok(Math.max(...xs) < 40 + 5 * 200, "no more than 5 across");
    assert.ok(ys.size >= 5, "rows");
    const rowsOf = (g) => new Set(link.nodes.filter((n) => n.group === g).map((n) => n.y));
    for (const a of ["tx", "uplink", "sat"]) for (const b of ["uplink", "sat", "rx"]) if (a !== b) for (const y of rowsOf(a)) assert.ok(!rowsOf(b).has(y), `${a} and ${b} share a row`);
});

test("a block that fails stops the run and is named", () => {
    const d = sb.emptyDoc("bad");
    d.nodes.push({ id: "bits", type: "BitSource", x: 0, y: 0, params: {} }, { id: "amp", type: "Amplifier", x: 0, y: 0, params: {} });
    d.edges.push({ from: "bits", to: "amp", port: 0 });
    const built = sb.build(d);
    assert.equal(built.step(256), false);
    assert.equal(built.error.node, "amp");
    assert.equal(built.step(256), false);
});

test("advancing by simulated time runs the number of samples that time covers, in steps of at most run.chunk", () => {
    const d = two(); d.run = { chunk: 1000 };
    const built = sb.build(d);
    assert.equal(built.advance(0.01), false, "no time base before the source has run");
    built.step(1000);
    const fs = built.timeBase();
    assert.equal(fs, 1e6);
    const before = built.steps;
    assert.ok(built.advance(0.0025));
    assert.equal(before + 2500, built.steps);
    assert.equal(built.chunkSeconds(), 1000 / fs);
    // a very short time waits until there is something to run, and none of it is lost
    const start = built.steps;
    for (let i = 0; i < 100; i++) built.advance(1 / fs * 3);
    assert.ok(Math.abs(built.steps - start - 300) <= 64, `${built.steps - start}`);
});
