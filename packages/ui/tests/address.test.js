// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitValue, formatSettings, parseSettings, parseIds } from "../dist/ui.esm.js";

const controls = new Map([
    ["chan.esn0Db", { id: "chan.esn0Db", type: "number", min: 0, max: 40 }],
    ["link.code", { id: "link.code", type: "enum", options: ["none", "rs 204,188", "hamming"] }],
    ["eq.taps", { id: "eq.taps", type: "int", min: 3, max: 31, step: 2 }],
    ["pa.on", { id: "pa.on", type: "bool" }],
]);

test("settings go into text and come back, leaving out anything a control would not accept", () => {
    const text = formatSettings({ "chan.esn0Db": 8, "link.code": "rs 204,188", "pa.on": true, same: 1 }, { "chan.esn0Db": 20, "link.code": "none", "pa.on": false, same: 1 });
    assert.equal(text, "chan.esn0Db:8,link.code:rs 204,188,pa.on:1");
    assert.deepEqual(parseSettings(text, controls), [["chan.esn0Db", 8], ["link.code", "rs 204,188"], ["pa.on", true]]);
    assert.deepEqual(parseSettings("chan.esn0Db:99,link.code:turbo,nope.x:1,pa.on:2,eq.taps:8", controls), [["eq.taps", 8]]);
});

test("a typed number is kept in range and, for a whole number, on its steps", () => {
    const c = controls.get("eq.taps");
    assert.equal(fitValue(c, "7.4"), 7);
    assert.equal(fitValue(c, "8"), 9, "halfway between two steps rounds up");
    assert.equal(fitValue(c, "100"), 31);
    assert.equal(fitValue(c, "-4"), 3);
    assert.equal(fitValue(controls.get("chan.esn0Db"), "12.5"), 12.5);
    assert.equal(fitValue(c, ""), null);
    assert.equal(fitValue(c, "abc"), null);
});

test("a list of ids loses duplicates and unknown ids", () => {
    assert.deepEqual(parseIds("a,b,a,zzz", new Set(["a", "b"])), ["a", "b"]);
});
