// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// The parts that need only a little of a page, which stands in here as plain objects.
import { test } from "node:test";
import assert from "node:assert/strict";
import { collapse, engine, queryText, studentLink, warmer } from "../dist/ui.esm.js";

test("a query keeps colons and commas readable", () => {
    assert.equal(queryText(new URLSearchParams({ set: "a:1,b:x y" })), "set=a:1,b:x+y");
});

test("the student link drops instructor mode, and null takes a parameter out", () => {
    globalThis.location = { href: "https://example.test/page.html?instructor=1&seed=3" };
    assert.equal(studentLink({ seed: null, set: "a:1,b:2" }), "https://example.test/page.html?set=a:1,b:2");
});

test("a warm-up steps until nothing is pending, then clears its report", async () => {
    let left = 3;
    const reports = [];
    await new Promise((done) => warmer({
        pending: () => left > 0, step: () => left--, progress: () => [3 - left, 3], report: (text) => reports.push(text), done,
    })());
    assert.equal(reports.at(-1), "");
});

test("an engine without a worker runs in the page and passes errors on", async () => {
    globalThis.window = { Test: { make: () => ({ twice: (v) => 2 * v, fail: () => { throw new Error("refused"); } }) } };
    const host = engine({ factory: "Test.make", worker: false });
    assert.equal(host.threaded(), false);
    assert.equal(await host.call("twice", 4), 8);
    await assert.rejects(host.call("fail"), /refused/);
});

test("a collapsed section is remembered", () => {
    const store = new Map();
    globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    const section = () => {
        const classes = new Set(), button = { setAttribute() {} };
        const target = { classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
        return { button, classes, api: collapse({ button, target, key: "k" }) };
    };
    const first = section();
    first.api.toggle();
    assert.equal(first.button.textContent, "Show plots");
    const second = section();
    assert.equal(second.api.on, true);
    assert.ok(second.classes.has("collapsed"));
});
