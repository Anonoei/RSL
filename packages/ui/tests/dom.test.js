// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// The parts that build and drive a page, in a page that is simulated (happy-dom): it lays nothing out and draws nothing.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const window = new Window({ url: "https://example.test/page.html" });
for (const name of ["window", "document", "location", "localStorage", "navigator", "Element", "HTMLElement", "Event", "KeyboardEvent", "CustomEvent",
    "addEventListener", "removeEventListener", "MutationObserver", "matchMedia", "ResizeObserver", "devicePixelRatio", "getComputedStyle", "requestAnimationFrame", "innerWidth", "innerHeight"]) {
    const value = name === "window" ? window : typeof window[name] === "function" && /^[a-z]/.test(name) ? window[name].bind(window) : window[name];
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
// happy-dom has no `new Option()`
globalThis.Option = function (text, value) {
    const option = document.createElement("option");
    option.textContent = text; option.value = value;
    return option;
};
// the module looks for a page as it loads, so it is imported once there is one
const ui = await import("../dist/ui.esm.js");

afterEach(() => { ui.closeMenu(); document.body.replaceChildren(); localStorage.clear(); });
const $ = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const html = (markup) => { document.body.innerHTML = markup; };
const key = (target, k, more = {}) => target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }));
const fire = (target, type) => target.dispatchEvent(new Event(type, { bubbles: true }));

const SPECS = [
    { id: "gain", label: "Gain", type: "number", min: 0, max: 10, step: 0.5, unit: "dB" },
    { id: "taps", label: "Taps", type: "int", min: 1, max: 31 },
    { id: "free", label: "Free", type: "number" },
    { id: "on", label: "Enabled", type: "bool" },
    { id: "shape", label: "Shape", type: "enum", options: ["rrc", "rc"] },
];
const VALUES = { gain: 3, taps: 7, free: 1.25, on: true, shape: "rc" };
function panel(over = {}) {
    const changes = [], locks = [];
    ui.controls(document.body, SPECS, { value: (id) => VALUES[id], locked: () => false, change: (c, v) => changes.push([c.id, v]), lockChange: (id, on) => locks.push([id, on]), ...over });
    return { changes, locks };
}

test("controls: each kind of setting shows its value and reports a change", () => {
    const { changes } = panel();
    assert.deepEqual(all("input, select").map((e) => e.type), ["range", "range", "number", "checkbox", "select-one"]);
    assert.equal($("#v-gain").textContent, "3 dB");
    $("#c-gain").value = "4.5"; fire($("#c-gain"), "change");
    $("#c-taps").value = "9"; fire($("#c-taps"), "change");
    $("#c-on").checked = false; fire($("#c-on"), "change");
    $("#c-shape").value = "rrc"; fire($("#c-shape"), "change");
    assert.deepEqual(changes, [["gain", 4.5], ["taps", 9], ["on", false], ["shape", "rrc"]]);
});

test("controls: a locked setting is disabled for a student, and only ticked for an instructor", () => {
    panel({ locked: (id) => id === "gain" });
    assert.ok($("#c-gain").disabled && $("#v-gain").disabled && !$("#c-taps").disabled);
    assert.ok($("#c-gain").closest(".ctl").querySelector(".lock"));
    document.body.replaceChildren();
    const { locks } = panel({ locked: (id) => id === "gain", instructor: true });
    assert.ok(!$("#c-gain").disabled && $("#lock-gain").checked);
    $("#lock-taps").checked = true; fire($("#lock-taps"), "change");
    assert.deepEqual(locks, [["taps", true]]);
});

test("controls: a typed value is fitted to the range; Esc keeps the old one", () => {
    const { changes } = panel();
    $("#v-gain").click();
    $("#t-gain").value = "99"; key($("#t-gain"), "Enter");
    assert.deepEqual(changes, [["gain", 10]]);
    assert.equal($("#t-gain"), null);
    $("#v-taps").click();
    $("#t-taps").value = "3"; key($("#t-taps"), "Escape");
    assert.equal(changes.length, 1);
});

test("menu: a choice runs and closes it, a submenu opens in place, Esc closes it", () => {
    const ran = [];
    ui.openMenu({ x: 1, y: 1 }, [{ heading: "Head" }, { label: "No", disabled: true }, "-", { label: "More", items: [{ label: "In", run: () => ran.push("in") }] }]);
    const button = (text) => all(".menu button").find((b) => b.textContent.includes(text));
    assert.ok(button("No").disabled);
    button("More").click();
    assert.ok(button("Back") && !button("No"));
    button("In").click();
    assert.deepEqual(ran, ["in"]);
    assert.equal($(".menu"), null);
    ui.openMenu({ x: 1, y: 1 }, [{ label: "One", run: () => {} }]);
    key($(".menu"), "Escape");
    assert.equal($(".menu"), null);
});

test("task card: the goal, hints that open one at a time, and whether it is solved", () => {
    document.body.appendChild(ui.taskCard());
    ui.showTask({ task: "Do it", hints: ["a", "b"] });
    assert.equal($("#goal").textContent, "Do it");
    assert.ok($("#background").hidden);
    const open = () => all("#hints details").filter((d) => d.open).length;
    assert.equal(open(), 0);
    Element.prototype.scrollIntoView ??= () => {};
    ui.nextHint();
    assert.equal(open(), 1);
    ui.nextHint();
    assert.equal(open(), 2);
    ui.showSolved("checking", "half");
    assert.equal($("#solved").textContent, "Checking: half");
    assert.ok(!ui.isSolved());
    ui.showSolved("solved");
    assert.ok(ui.isSolved());
    ui.showSolved(null);
    assert.ok($("#solved").hidden && !ui.isSolved());
    ui.showKey(1, 2, false);
    assert.match($("#key").textContent, /worth a look.*cannot be changed/);
});

test("keys: they act on the page, and a focused setting keeps its own", () => {
    html(`<input id="n" type="number"><input id="c" type="checkbox">`);
    const pressed = [];
    const off = ui.keys({ p: () => pressed.push("p"), " ": () => pressed.push("space") });
    key(document.body, "P");
    key($("#n"), "p");
    key($("#c"), "p");
    key($("#c"), " ");
    key(document.body, "p", { ctrlKey: true });
    assert.deepEqual(pressed, ["p", "p"]);
    off();
    key(document.body, "p");
    assert.equal(pressed.length, 2);
});

test("readings: a pinned run's value stands beside each", () => {
    const table = ui.readingsTable([["Power", "1 dBm"], ["BER", "0"]], { caption: "Out", theirs: ([label]) => (label === "Power" ? "2 dBm" : undefined) });
    assert.deepEqual([...table.querySelectorAll("tr")].map((r) => [...r.children].map((c) => c.textContent)), [["Power", "1 dBm", "2 dBm"], ["BER", "0", ""]]);
    ui.truthTable(document.body, [["Error", "1 ppm"]], ui.element("h3", "True"));
    assert.match(document.body.textContent, /True.*1 ppm/);
    ui.truthTable(document.body, [], ui.element("h3", "True"));
    assert.equal(document.body.textContent, "");
});

test("students see: ticks by kind, and the open list is redrawn when items appear", () => {
    const seen = new Set(["a/plot/x"]), items = [{ item: "a/plot/x", kind: "plot", label: "X" }], changes = [];
    const list = ui.studentsPanel({
        owners: () => [{ owner: "a", items }], seen: (i) => seen.has(i), hidesAll: () => false,
        setSeen: (i, on) => changes.push([i, on]), setHideAll: () => {}, changed: () => changes.push("changed"),
    });
    list.render(document.body, ["a"]);
    const box = $("#students");
    box.open = true; fire(box, "toggle");
    $('[id="see-a/plot/x"]').checked = false; fire($('[id="see-a/plot/x"]'), "change");
    assert.deepEqual(changes, [["a/plot/x", false], "changed"]);
    items.push({ item: "a/reading/y", kind: "reading", label: "Y" });
    list.refresh();
    assert.ok($('[id="see-a/reading/y"]'));
    assert.deepEqual(all("#students h4").map((h) => h.textContent), ["Readings", "Plots"]);
});

test("layout: widgets are placed, tabbed, hidden and remembered", () => {
    html(`<main><aside></aside><div id="content"></div></main>`);
    const widgets = ["task", "plots", "table"].map((id) => ({ id, title: id.toUpperCase(), el: ui.element("div", id), zone: id === "task" ? "aside" : "content" }));
    const make = () => ui.layout({ page: "test", main: $("main"), aside: $("aside"), content: $("#content"), widgets,
        defaults: { zones: { aside: [{ groups: [{ tabs: ["task"] }] }], content: [{ groups: [{ tabs: ["plots", "table"] }] }] } } });
    make();
    const tab = (name) => all("[role=tab]").find((t) => t.textContent === name);
    assert.ok($("aside").contains(widgets[0].el) && $("#content").contains(widgets[1].el));
    assert.ok(!widgets[1].el.hidden && widgets[2].el.hidden);
    tab("TABLE").click();
    assert.ok(widgets[1].el.hidden && !widgets[2].el.hidden);
    // the widget in front is hidden from its menu
    $('[data-key="menu:plots"]').click();
    all(".menu button").find((b) => b.textContent === "Hide").click();
    assert.equal(tab("TABLE"), undefined);
    assert.match(localStorage.getItem("rsl-layout:test"), /"hidden":\["table"\]/);
});
