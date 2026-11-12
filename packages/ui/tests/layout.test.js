// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../src/layout-model.js";

const W = [{ id: "task", zone: "aside" }, { id: "settings", zone: "aside" }, { id: "overview", zone: "content" }, { id: "stage", zone: "content" }, { id: "log", zone: "content" }];
const start = () => L.normalize({}, W);
const ids = (s, zone) => s.zones[zone].map(r => r.groups.map(g => g.tabs.join("+")).join("|"));

test("an empty layout puts every widget in its own row in its zone, and a bad one is repaired", () => {
    assert.deepEqual(ids(start(), "aside"), ["task", "settings"]);
    assert.deepEqual(ids(start(), "content"), ["overview", "stage", "log"]);
    const bad = L.normalize({ zones: { aside: [{ groups: [{ tabs: ["settings", "nope", "settings"], active: "zzz" }, { tabs: [] }] }, { groups: [] }], content: "x" },
        hidden: ["log", "ghost"], max: "task", sidebar: { collapsed: 1, width: 9999 } }, W);
    assert.deepEqual(ids(bad, "aside"), ["settings", "task"]);
    assert.equal(bad.zones.aside[0].groups[0].active, "settings");
    assert.deepEqual(bad.hidden, ["log"]);
    assert.equal(find(bad, "log"), null);
    assert.equal(bad.sidebar.width, 700);
    assert.equal(bad.sidebar.collapsed, true);
    assert.equal(bad.max, "task");
    assert.equal(L.normalize({ max: "log", hidden: ["log"] }, W).max, null);
});
const find = (s, id) => L.find(s, id);

test("dropping on the middle of a group joins its tabs, and on an edge splits it", () => {
    let s = L.move(start(), "stage", { anchor: "overview", edge: "center" });
    assert.deepEqual(ids(s, "content"), ["overview+stage", "log"]);
    assert.equal(find(s, "overview").group.active, "stage");
    s = L.move(s, "log", { anchor: "overview", edge: "right" });
    assert.deepEqual(ids(s, "content"), ["overview+stage|log"]);
    assert.equal(s.zones.content[0].groups[0].w + s.zones.content[0].groups[1].w, 1, "the width is shared");
    s = L.move(s, "stage", { anchor: "log", edge: "bottom" });
    assert.deepEqual(ids(s, "content"), ["overview|log", "stage"]);
    s = L.move(s, "stage", { anchor: "overview", edge: "top" });
    assert.deepEqual(ids(s, "content"), ["stage", "overview|log"]);
    s = L.move(s, "task", { zone: "content", edge: "start" });
    assert.deepEqual([ids(s, "aside"), ids(s, "content")[0]], [["settings"], "task"]);
});

test("moving leaves nothing empty behind, and a lone widget dropped on itself stays put", () => {
    const s = start();
    assert.deepEqual(L.move(s, "task", { anchor: "task", edge: "right" }), s);
    assert.deepEqual(L.move(s, "task", { anchor: "task", edge: "center" }), s);
    let t = L.move(s, "settings", { anchor: "task", edge: "center" });
    assert.deepEqual(ids(t, "aside"), ["task+settings"]);
    t = L.move(t, "settings", { anchor: "task", edge: "bottom" });
    assert.deepEqual(ids(t, "aside"), ["task", "settings"]);
    // a tab can be put ahead of another, and the group's active tab follows what was left
    t = L.move(start(), "log", { anchor: "overview", edge: "center" });
    t = L.move(t, "stage", { anchor: "overview", edge: "center", before: "log" });
    assert.deepEqual(find(t, "log").group.tabs, ["overview", "stage", "log"]);
    const u = L.move(t, "stage", { zone: "aside", edge: "end" });
    assert.deepEqual(find(u, "overview").group.tabs, ["overview", "log"]);
    assert.ok(find(u, "overview").group.tabs.includes(find(u, "overview").group.active), "an active tab is kept");
});

test("hiding takes a widget out and showing brings it back to the end of its zone", () => {
    let s = L.hide(start(), "stage");
    assert.deepEqual(ids(s, "content"), ["overview", "log"]);
    assert.deepEqual(s.hidden, ["stage"]);
    assert.deepEqual(L.normalize(s, W).hidden, ["stage"], "it stays hidden after repair");
    s = L.show(s, "stage", W);
    assert.deepEqual(ids(s, "content"), ["overview", "log", "stage"]);
    assert.deepEqual(s.hidden, []);
    assert.equal(L.hide(L.maximize(start(), "stage"), "stage").max, null);
});

test("heights, widths, the sidebar and folding", () => {
    let s = L.setHeight(start(), "stage", 5);
    assert.equal(find(s, "stage").row.h, 60, "not smaller than 60 px");
    assert.equal(find(L.setHeight(s, "stage", null), "stage").row.h, null);
    s = L.move(start(), "log", { anchor: "overview", edge: "right" });
    s = L.setWeights(s, "overview", [300, 100]);
    assert.deepEqual(find(s, "overview").row.groups.map(g => g.w), [300, 100]);
    assert.deepEqual(find(L.setWeights(s, "overview", [1]), "overview").row.groups.map(g => g.w), [300, 100], "wrong count: ignored");
    assert.equal(L.sidebar(start(), { width: 10 }).sidebar.width, L.SIDEBAR.min);
    assert.equal(L.sidebar(start(), { collapsed: true }).sidebar.collapsed, true);
    assert.equal(find(L.fold(start(), "task", true), "task").group.c, true);
    assert.equal(find(L.fold(L.fold(start(), "task", true), "task", false), "task").group.c, undefined);
    assert.deepEqual(L.neighbours(start(), "stage"), { above: "overview", below: "log", left: null });
});

test("a layout survives being written into an address, and a damaged address gives nothing", () => {
    let s = L.move(start(), "stage", { anchor: "overview", edge: "center" });
    s = L.sidebar(L.hide(s, "log"), { width: 410 });
    const text = L.encode(s);
    assert.match(text, /^[\w-]+$/);
    assert.deepEqual(L.decode(text, W), s);
    assert.equal(L.decode("%%%", W), null);
    assert.equal(L.decode(btoa(JSON.stringify({ junk: 1 })), W), null);
    assert.ok(text.length < 200, `${text.length}`);
    assert.ok(L.encode(start()).length < 260, "the default layout is short");
});

test("a widget can be given a row of its own from a shared group or from beside another", () => {
    let s = L.move(start(), "stage", { anchor: "overview", edge: "center" });
    s = L.move(s, "stage", { anchor: "stage", edge: "bottom", own: true });
    assert.deepEqual(ids(s, "content"), ["overview", "stage", "log"]);
    s = L.move(start(), "stage", { anchor: "overview", edge: "right" });
    s = L.move(s, "stage", { anchor: "stage", edge: "bottom", own: true });
    assert.deepEqual(ids(s, "content"), ["overview", "stage", "log"]);
});
