// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveLevel } from "../dist/ui.esm.js";

const L = ["basic", "advanced", "expert"];
const at = (o) => resolveLevel(L, o);

test("a page starts at the address's level, else the lesson's, else the lowest", () => {
    assert.equal(at({}).level, "basic");
    assert.equal(at({ lesson: { level: "advanced" } }).level, "advanced");
    assert.equal(at({ asked: "expert", lesson: { level: "advanced" } }).level, "expert");
    assert.equal(at({ asked: "novice", max: "none" }).level, "basic");
    assert.deepEqual(at({}).offered, L);
});

test("students go no higher than the cap of the address or the lesson", () => {
    assert.equal(at({ asked: "expert", max: "advanced" }).level, "advanced");
    assert.deepEqual(at({ lesson: { maxLevel: "advanced" } }).offered, ["basic", "advanced"]);
    assert.deepEqual(at({ max: "basic", lesson: { maxLevel: "advanced", level: "advanced" } }), { level: "basic", start: "basic", cap: "basic", offered: ["basic"] });
});

test("the instructor looks at any level, whatever students may", () => {
    const r = at({ asked: "expert", max: "basic", instructor: true });
    assert.equal(r.level, "expert");
    assert.equal(r.start, "basic");
    assert.deepEqual(r.offered, L);
});
