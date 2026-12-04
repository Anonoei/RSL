// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// The engine the sandbox page runs, here or in a worker: everything it takes and returns can be posted.
import test from "node:test";
import assert from "node:assert/strict";
import * as SB from "../dist/sandbox.esm.js";
import "./content.js";

const request = (doc, policy, over = {}) => structuredClone({
    doc, policy, level: "expert", privileged: true, goal: null, selected: doc.nodes.at(-1)?.id ?? null, passband: false, overview: true,
    cards: doc.nodes.map((n) => n.id), all: doc.nodes.map((n) => n.id), owners: [doc.nodes[0].id, "@in", "@out"], ...over,
});
/** ticks until the graph has settled */
function tick(engine, seconds, r) {
    let reply;
    do reply = engine.tick(seconds, 1e9, r); while (reply.warming);
    return structuredClone(reply);
}

test("engine: every built-in scenario gives a frame that can be posted [slow]", () => {
    const engine = SB.engine();
    for (const { id } of SB.builtinList()) {
        const s = SB.builtin(id);
        if (!s.doc.nodes.length) continue;
        engine.load(structuredClone(s.doc));
        const { frame, chunkSeconds } = tick(engine, 0, request(s.doc, s.policy, { goal: s.lesson.goal ?? null }));
        assert.equal(frame.error, null, id);
        assert.ok(chunkSeconds > 0, id);
        assert.ok(frame.columns.out.views.length || frame.node, id);
    }
});

test("engine: runs, compares with a pinned copy and refuses a bad setting", () => {
    const engine = SB.engine(), s = SB.builtin("link");
    assert.equal(engine.tick(1, 1e9, null).frame, null, "nothing loaded");
    engine.load(structuredClone(s.doc));
    engine.pin(structuredClone(s.doc));
    const r = request(s.doc, s.policy);
    const first = tick(engine, 0, r);
    const reply = tick(engine, first.chunkSeconds, r);
    assert.ok(reply.got >= first.chunkSeconds * 0.999);
    assert.ok(reply.frame.columns.out.theirs.length && reply.frame.node.theirsOut.length);
    assert.ok(reply.frame.all.tables.some((t) => t.theirs));
    assert.ok(engine.describe(r.selected) === null || typeof engine.describe(r.selected).summary === "string");
    assert.throws(() => engine.setParam(s.doc.nodes[0].id, "no such setting", 1));
    // a request that names a block the graph does not have yet is answered all the same
    const ahead = request({ ...s.doc, nodes: [...s.doc.nodes, { id: "later", type: "Gain", x: 0, y: 0, params: {} }] }, s.policy);
    assert.ok(tick(engine, 0, ahead).frame);
    engine.load(null);
    assert.equal(engine.tick(1, 1e9, r).frame, null);
});

test("readings: a noise temperature behind much gain is not written out digit by digit", () => {
    const b = SB.build(structuredClone(SB.builtin("link").doc));
    b.step(2);
    const of = (id) => SB.readings(b, id).find(([, , key]) => key === "noiseTemp")[1];
    assert.match(of("twta"), /^\d\.\d\de\+\d+ K$/);
    assert.match(of("satrx"), /^\d+ K$/);
});
