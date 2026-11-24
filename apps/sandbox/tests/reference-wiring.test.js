// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

const node = (id, type, params = {}) => ({ id, type, x: 0, y: 0, params: { ...sb.defaultsOf(sb.typeOf(type).params), ...params }, extra: sb.defaultsOf(sb.typeOf(type).extra) });
/** a signal chain of two reference units behind a source, 10 MHz wired as `osc` says */
const doc = (osc, params = {}) => ({
    ...sb.emptyDoc("t"),
    nodes: [node("s", "ToneSource", { fc: 1e9 }), node("buc", "BucReference", { reference: "unconnected" }), node("lnb", "LnbReference"),
        node("ref", "ReferenceSource", params.ref), node("dist", "ReferenceDistribution", params.dist)],
    edges: [{ from: "s", to: "buc", port: 0 }, { from: "buc", to: "lnb", port: 0 }],
    osc,
});
const status = (d) => { const b = sb.build(d); b.step(4096); return { buc: b.blocks.get("buc").status(), lnb: b.blocks.get("lnb").status() }; };
const wire = (from, to) => ({ from, to, input: "ref" });

test("a unit takes its 10 MHz from the end of a wire, through a distribution amplifier", () => {
    const ok = status(doc([wire("ref", "dist"), wire("dist", "buc"), wire("dist", "lnb")]));
    assert.equal(ok.buc.state, "locked"); assert.equal(ok.lnb.state, "locked");
});
test("a unit with no wire has no reference when the document has a source, whatever it was set to", () => {
    const s = status(doc([wire("ref", "buc")]));
    assert.equal(s.buc.state, "locked");
    assert.match(s.lnb.state, /^(no-reference|muted)$/);
});
test("the source's state reaches the units: antenna lost, holdover; output off or amplifier unpowered, no reference", () => {
    const wired = [wire("ref", "dist"), wire("dist", "buc"), wire("dist", "lnb")];
    assert.equal(status(doc(wired, { ref: { gpsAntenna: false } })).lnb.state, "holdover");
    assert.equal(status(doc(wired, { ref: { source: "ocxo" } })).lnb.state, "free-running");
    assert.match(status(doc(wired, { ref: { outputOn: false } })).lnb.state, /^(no-reference|muted)$/);
    assert.match(status(doc(wired, { dist: { powered: false } })).buc.state, /^(no-reference|muted)$/);
});
test("a loss that leaves the 10 MHz below a unit's lowest level unlocks it; a gain restores it", () => {
    const wired = [wire("ref", "dist"), wire("dist", "buc"), wire("dist", "lnb")];
    assert.match(status(doc(wired, { dist: { gainDb: -25 } })).lnb.state, /^(no-reference|muted)$/);       // 13 - 25 = -12 dBm, against -5
    assert.equal(status(doc(wired, { dist: { gainDb: -15 } })).lnb.state, "locked");
});
test("a document without a reference source follows the shared station, as before", () => {
    const d = doc([]);
    d.nodes = d.nodes.filter(n => n.id !== "ref" && n.id !== "dist");
    assert.equal(status(d).lnb.state, "locked");
});
test("reference wires are checked: only a reference reaches a reference input, one per input, and no loops", () => {
    const why = (d, e) => sb.checkOscEdge(d, e);
    const d = doc([]);
    d.nodes.push(node("lo", "LocalOscillator"));
    assert.match(why(d, wire("lo", "buc")), /10 MHz reference source or distribution/);
    assert.match(why(d, wire("ref", "s")), /no 10 MHz reference input/);
    assert.match(why(d, { from: "ref", to: "buc" }), /10 MHz reference input/);
    assert.equal(why(d, wire("ref", "buc")), null);
    const two = doc([wire("ref", "dist"), wire("dist", "buc")]);
    assert.match(why(two, wire("dist", "ref")), /no 10 MHz reference input|loop/);
    assert.ok(sb.validate({ ...two, osc: [...two.osc, wire("dist", "buc")] }).some(i => /same input/.test(i.message)));
});

test("an ADC, a DAC and the digital converters take their sample clock error from the wired 10 MHz", () => {
    const d = {
        ...sb.emptyDoc("t"),
        nodes: [node("s", "ToneSource", { fc: 0, Fs: 1e6 }), node("adc", "Adc", { sampleRateHz: 1e6, ppm: 2 }), node("ref", "ReferenceSource", { source: "ocxo" })],
        edges: [{ from: "s", to: "adc", port: 0 }],
        osc: [{ from: "ref", to: "adc", input: "ref" }],
    };
    const err = (doc) => { const b = sb.build(doc); b.step(4096); return b.blocks.get("adc").oscillatorError().ppm; };
    near(err(d), 2 + 0.05, 1e-9);                                       // its own 2 ppm and the oven oscillator's 0.05
    d.nodes[2].params.outputOn = false;
    near(err(d), 2, 1e-9);                                              // nothing to lock to: its own error
    assert.equal(sb.checkOscEdge(d, { from: "ref", to: "adc", input: "ref" }), null);
});
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
