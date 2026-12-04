// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

const doc = (type, signals) => ({ ...sb.emptyDoc("t"), nodes: [{ id: "b", type, x: 0, y: 0, params: {}, ...(signals ? { signals } : {}) }] });

test("the band and transponder blocks run, with their listed signals", () => {
    for (const type of ["Band", "TransponderBlock"]) {
        const built = sb.build(doc(type, [{ kind: "tone", offsetHz: 1e3, powerDbm: -10 }]));
        built.step(4096);
        assert.equal(built.error, null);
        assert.equal(built.probes.get("b").count, 4096);
    }
});

test("a list of signals is kept in a scenario, and a bad one is refused", async () => {
    const s = { id: "x", doc: doc("Band", [{ kind: "fm", offsetHz: 2e3 }]), lesson: { title: "t", task: "t" }, policy: {} };
    const back = await sb.decode(await sb.encode(s));
    assert.deepEqual(back.doc.nodes[0].signals, s.doc.nodes[0].signals);
    assert.ok(sb.validate(doc("Band", [{ kind: "morse" }])).some((i) => i.level === "error"));
    assert.ok(sb.validate(doc("Gain", [{}])).some((i) => /no list of signals/.test(i.message)));
});
