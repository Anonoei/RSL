// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

const policy = (p) => ({ ...sb.openPolicy(), ...p });

test("a locked block and a locked setting cannot be changed by a student, only by an instructor", () => {
    const p = policy({ lock: ["hpa", "tx.powerDbm", "link.code"] });
    const student = sb.rules(p), instructor = sb.rules(p, true);
    assert.equal(student.canEditParam("hpa", "gainDb"), false, "whole block");
    assert.equal(student.canEditParam("tx", "powerDbm"), false, "one setting");
    assert.equal(student.canEditParam("tx", "fc"), true, "its others stay free");
    assert.equal(student.canEditLink("code"), false);
    assert.equal(student.canEditLink("modulation"), true);
    for (const [node, param] of [["hpa", "gainDb"], ["tx", "powerDbm"]]) assert.equal(instructor.canEditParam(node, param), true);
    assert.equal(instructor.canEditLink("code"), true);
    assert.equal(sb.partlyLocked(p, "tx"), true);
    assert.equal(sb.partlyLocked(p, "hpa"), false, "locked as a whole, not partly");
});

test("structure: free allows adding and wiring, params and fixed do not", () => {
    const edge = { from: "a", to: "b" };
    assert.equal(sb.rules(policy({ structure: "free" })).canAdd("Gain"), true);
    for (const structure of ["params", "fixed"]) {
        const r = sb.rules(policy({ structure }));
        assert.deepEqual([r.canAdd("Gain"), r.canRemove("a"), r.canRewire(edge)], [false, false, false], structure);
        assert.deepEqual([sb.rules(policy({ structure }), true).canAdd("Gain"), sb.rules(policy({ structure }), true).canRemove("a")], [true, true], "instructor");
    }
});

test("the palette limits which blocks can be added, and a locked block cannot be removed or rewired", () => {
    const r = sb.rules(policy({ palette: ["Gain", "Awgn"], lock: ["b"] }));
    assert.deepEqual([r.canAdd("Gain"), r.canAdd("Amplifier")], [true, false]);
    assert.equal(r.canRemove("b"), false);
    assert.equal(r.canRemove("a"), true);
    assert.equal(r.canRewire({ from: "a", to: "b" }), false);
    assert.equal(r.canRewire({ from: "a", to: "c" }), true);
});

test("watch only blocks every edit for a student", () => {
    const r = sb.rules(policy({ structure: "fixed" }));
    assert.deepEqual([r.canEditParam("a", "g"), r.canEditLink("code"), r.canEditReference("source")], [false, false, false]);
    assert.equal(sb.rules(policy({ structure: "fixed" }), true).canEditParam("a", "g"), true);
});

test("a block wired to a locked block cannot be removed", () => {
    const r = sb.rules(policy({ structure: "free", lock: ["b"] }));
    assert.equal(r.canRemove("a", [{ from: "a", to: "b", port: 0 }]), false);
    assert.equal(r.canRemove("c", [{ from: "a", to: "b", port: 0 }]), true);
});

test("built-in scenarios let students change settings only, unless building is the task", () => {
    for (const { id } of sb.builtinList()) assert.equal(sb.builtin(id).policy.structure, ["free", "vhf", "wiring"].includes(id) ? "free" : "params", id);
});
