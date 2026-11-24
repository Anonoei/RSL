// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

test("a scenario survives the link and the file, and the link is shorter than the file", async () => {
    const s = sb.builtin("link");
    s.policy.lock = ["hpa", "tx.powerDbm"]; s.policy.palette = ["Gain"];
    const text = await sb.encode(s);
    assert.match(text, /^[\w-]+$/);
    assert.deepEqual(await sb.decode(text), s);
    const file = sb.toJson(s);
    assert.deepEqual(await sb.decode(file), s);
    assert.ok(text.length < file.length / 3, `${text.length} against ${file.length}`);
    const address = await sb.link("http://x/index.html#old", s);
    assert.deepEqual(await sb.fromAddress(address.slice(address.indexOf("#"))), s);
    assert.equal(await sb.fromAddress(""), null);
});

test("text that is not a scenario is refused with a reason", async () => {
    await assert.rejects(sb.decode("{}"), /not a scenario/);
    await assert.rejects(sb.decode("{not json"));
    const s = sb.builtin("free"); s.doc.nodes.push({ id: "a", type: "Nope", x: 0, y: 0, params: {} });
    await assert.rejects(sb.decode(sb.toJson(s)), /unknown block type/);
    const old = sb.builtin("free"); old.doc.version = 7;
    await assert.rejects(sb.decode(sb.toJson(old)), /version 7/);
});

test("a student's link keeps the locks, so they cannot be dropped by reading it", async () => {
    const s = sb.builtin("modem");
    s.policy.lock = ["chan"];
    const back = await sb.decode(await sb.encode(s));
    assert.equal(sb.rules(back.policy).canEditParam("chan", "esn0Db"), false);
});

test("a scenario from outside that would stall or break the page is refused with a reason", () => {
    const bad = [
        [s => s.doc.run = { chunk: 0 }, /'chunk'/], [s => s.doc.run = { chunk: -5 }, /'chunk'/], [s => s.doc.run = { capacity: 1e12 }, /'capacity'/],
        [s => s.doc.run = { warm: 1e9 }, /'warm'/], [s => s.lesson = {}, /title and a task/], [s => s.lesson.hints = "x", /hints/],
        [s => s.lesson.goal = { node: "tx", metric: "q" }, /goal/], [s => s.policy.lock = "abc", /lists of names/], [s => s.policy.structure = "any", /structure/],
        [s => s.doc.nodes.push(null), /blocks/], [s => s.doc.nodes.push({ type: "Gain" }), /blocks/], [s => s.doc.nodes[0].params = null, /blocks/],
        [s => s.doc.edges.push(null), /connections/], [s => s.doc.groups = 5, /groups/],
    ];
    for (const [spoil, reason] of bad) {
        const s = sb.builtin("transmit"); spoil(s);
        assert.throws(() => sb.check(s), reason, String(spoil));
    }
    for (const { id } of sb.builtinList()) assert.ok(sb.check(sb.builtin(id)), id);
});

test("the station reference travels in the link, is optional, and is checked", async () => {
    const s = sb.builtin("reference");
    s.doc.shared.reference = { source: "ocxo" };
    s.policy.lock.push("reference.source");
    const back = await sb.decode(await sb.encode(s));
    assert.deepEqual(back.doc.shared.reference, { source: "ocxo" });
    assert.equal(sb.rules(back.policy).canEditReference("source"), false);
    assert.equal(sb.rules(back.policy, true).canEditReference("source"), true);
    const old = structuredClone(sb.builtin("modem"));
    assert.equal(old.doc.shared.reference, undefined);
    assert.equal(sb.build(sb.check(old).doc).shared.station.status().state, "gps-locked");
    s.doc.shared.reference = { source: "sundial" };
    assert.throws(() => sb.check(s), /one of/);
});

test("the address keeps a shared scenario through rewrites, and drops it for a built-in", () => {
    const o = { scenario: "modem", custom: true, instructor: false };
    assert.equal(sb.address("?time=0.001", "#s=abc", o), "?time=0.001&scenario=modem#s=abc");
    assert.equal(sb.address("?scenario=modem", "#s=abc", { ...o, custom: false }), "?scenario=modem");
    assert.equal(sb.address("", "", { ...o, custom: false, instructor: true }), "?scenario=modem&instructor=1");
});
