// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import * as block from "@rsl/block";

test("a goal is solved only after every condition has held for the simulated time", () => {
    let v = [true, true];
    const t = new block.GoalTracker({ conditions: [{ kind: "a" }, { kind: "b" }], holdS: 2 }, (c) => v[c.kind === "a" ? 0 : 1]);
    assert.equal(t.update(10).state, "checking");
    assert.equal(t.update(10).heldS, 0, "no time passed, as when paused");
    assert.deepEqual(t.update(12), { state: "solved", heldS: 2 });
    v = [true, false]; assert.equal(t.update(13).state, "unsolved");
    v = [true, null]; assert.deepEqual(t.update(14), { state: "checking", heldS: 0 });
    v = [null, false]; assert.equal(t.update(14).state, "unsolved", "a condition known to fail decides");
    v = [true, true]; t.update(15); assert.equal(t.update(3).heldS, 0, "time went back: restarted");
    t.update(4); t.reset(); assert.equal(t.update(9).heldS, 0, "reset");
});

test("a goal needs at least one named condition and a hold time", () => {
    const ok = { conditions: [{ kind: "a" }], holdS: 0 };
    assert.equal(block.isGoal(ok), true);
    for (const bad of [null, {}, { ...ok, conditions: [] }, { ...ok, conditions: [{}] }, { ...ok, holdS: -1 }, { ...ok, holdS: NaN }, { ...ok, minBits: -5 }])
        assert.equal(block.isGoal(bad), false, JSON.stringify(bad));
});

/** an error meter's counts: one object that runs on, replaced when the counts are cleared */
const counts = () => { const s = { bits: 0, errors: 0, lost: 0 }; return { s, at: (bits, errors, lost = 0) => Object.assign(s, { bits, errors, lost }) }; };

test("an error ratio needs its bits, and an early error only starts the stretch again", () => {
    const w = new block.ErrorWindow(), m = counts(), judge = (...v) => w.judge(m.at(...v), 0, 1000);
    assert.equal(judge(100, 0), null, "too few bits to say");
    assert.equal(judge(200, 1), false, "an error while the loops are still pulling in");
    assert.equal(judge(900, 1), null, "700 bits since");
    assert.equal(judge(1200, 1), true, "a transient does not condemn the link");
});

test("a later error or lost data fails the ratio until the counts are cleared", () => {
    for (const late of [[600, 1], [600, 0, 8]]) {
        const w = new block.ErrorWindow(), m = counts(), judge = (...v) => w.judge(m.at(...v), 0, 1000);
        assert.equal(judge(300, 0), null);
        assert.equal(judge(...late), false);
        assert.equal(w.judge(m.at(50000, late[1], late[2]), 0, 1000), false, "however long it stays clean afterwards");
    }
});

test("cleared counts are judged from nothing, even if they have already run past the old ones", () => {
    const w = new block.ErrorWindow(), first = counts();
    assert.equal(w.judge(first.at(600, 5), 0, 1000), false);
    const next = counts();
    assert.equal(w.judge(next.at(5000, 5), 0, 1000), false, "five errors in the new counts are not hidden by five old ones");
    assert.equal(w.judge(counts().at(1000, 0), 0, 1000), true);
});

test("a ratio above zero is judged once it could no longer be met, or once the bits are in", () => {
    const w = new block.ErrorWindow(), m = counts();
    assert.equal(w.judge(m.at(500, 5), 0.006, 1000), null, "could still be within the ratio");
    assert.equal(w.judge(m.at(600, 7), 0.006, 1000), false, "already more than 1000 bits may hold");
});
