// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";
import * as block from "@rsl/block";

/** steps until the goal is solved (or `max` steps) and says whether it was */
const solves = (b, goal, max) => {
    const t = new block.GoalTracker(goal, sb.evaluator(b));
    for (let i = 0; i < max; i++) { assert.ok(b.step(), b.error?.message); if (t.update(b.timeS()).state === "solved") return true; }
    return false;
};

test("the DVB-S2 scenario is valid, its codes are in the link's list, and its goal asks for a rate", () => {
    const s = sb.builtin("dvbs2");
    assert.deepEqual(sb.validate(s.doc).filter(i => i.level === "error"), []);
    assert.deepEqual(sb.checkGoal(s.doc, s.lesson.goal), []);
    assert.ok(sb.check(JSON.parse(sb.toJson(s))));
    const codes = new Set(s.lesson.goal.conditions.find(c => c.kind === "setting" && c.target === "link.code").in);
    assert.ok(codes.size === 3 && [...codes].every(c => c.startsWith("dvbs2 short")));
});

test("[slow] DVB-S2: the lowest rate has no errors yet does not solve it; a rate in the list does, and the highest one fails", () => {
    const s = sb.builtin("dvbs2");
    assert.ok(!solves(sb.build(s.doc), s.lesson.goal, 400), "1/4 is clean but not enough");
    const withCode = code => { const d = structuredClone(s.doc); d.shared.link.code = code; return sb.build(d); };
    const b = withCode("dvbs2 short 5/6");
    assert.ok(solves(b, s.lesson.goal, 900), "5/6 is solved");
    const c = withCode("dvbs2 short 8/9");
    assert.ok(!solves(c, s.lesson.goal, 400), "8/9 is beyond what the noise allows");
    assert.ok(c.blocks.get("dec").stats.failed > 0);
});
