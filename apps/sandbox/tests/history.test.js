// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

test("undo and redo walk the recorded states, and a new change drops what was undone", () => {
    const h = new sb.History();
    h.reset("a");
    assert.equal(h.undo(), null);
    assert.equal(h.record("a"), false);
    h.record("b"); h.record("c");
    assert.equal(h.undo(), "b");
    assert.equal(h.undo(), "a");
    assert.equal(h.redo(), "b");
    h.record("d");
    assert.equal(h.canRedo, false);
    assert.equal(h.undo(), "b");
    h.reset("x");
    assert.equal(h.canUndo, false);
});
test("history keeps only its limit", () => {
    const h = new sb.History(2);
    h.reset("0"); h.record("1"); h.record("2"); h.record("3");
    assert.equal(h.undo(), "2"); assert.equal(h.undo(), "1"); assert.equal(h.undo(), null);
});
