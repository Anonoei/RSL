// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";
import * as block from "@rsl/block";

const policy = (p) => ({ ...sb.openPolicy(), ...p });
const student = (p) => sb.rules(policy(p));
const run = (doc, steps = 4) => { const b = sb.build(doc); for (let i = 0; i < steps; i++) assert.ok(b.step(), b.error?.message); return b; };
/** the reference scenario, whose LNB has no 10 MHz */
const faulty = () => run(sb.builtin("reference").doc);
/** the same, reconnected and run until bits reach the output */
const mended = () => { const b = faulty(); b.setParam("lnb", "reference", "external"); for (let i = 0; i < 40; i++) b.step(); return b; };
const keys = (rows) => rows.map((r) => r[2]);
const ids = (views) => views.map((v) => v.id);

test("a hidden setting is not seen and cannot be changed; an instructor sees and changes it", () => {
    const p = { hide: ["hpa", "tx/setting/powerDbm", "@link/setting/code", "@reference/setting/source"], show: ["hpa/setting/gainDb"] };
    const r = student(p), i = sb.rules(policy(p), true);
    assert.deepEqual([r.sees("tx/setting/powerDbm"), r.canEditParam("tx", "powerDbm"), r.canEditParam("tx", "fc")], [false, false, true]);
    assert.deepEqual([r.canEditParam("hpa", "psatDbm"), r.canEditParam("hpa", "gainDb")], [false, true], "one allowed back");
    assert.deepEqual([r.canEditLink("code"), r.canEditReference("source")], [false, false]);
    assert.deepEqual([i.sees("tx/setting/powerDbm"), i.canEditParam("tx", "powerDbm"), i.canEditLink("code")], [true, true, true]);
});

test("a block's settings are called hidden only under hide all with none allowed back", () => {
    assert.equal(student({ hide: ["a"] }).settingsHidden("a"), true);
    assert.equal(student({ hide: ["a"], show: ["a/plot/out.spectrum"] }).settingsHidden("a"), true);
    assert.equal(student({ hide: ["a"], show: ["a/setting/gainDb"] }).settingsHidden("a"), false);
    assert.equal(student({ hide: ["a/setting/gainDb"] }).settingsHidden("a"), false);
    assert.equal(sb.rules(policy({ hide: ["a"] }), true).settingsHidden("a"), false);
});

test("readings: each has a key, and a student gets only those left visible", () => {
    const b = faulty();
    assert.deepEqual(keys(sb.readings(b, "lnb")).slice(0, 3), ["reference", "data", "power"]);
    const r = student({ hide: ["lnb/reading/power"] });
    assert.ok(!keys(sb.readings(b, "lnb", { sees: r.sees })).includes("power"));
    assert.ok(keys(sb.readings(b, "demod", { sees: r.sees })).includes("power"), "hiding is local");
    assert.deepEqual(sb.readings(b, "lnb", { sees: student({ hide: ["lnb"] }).sees }), []);
});

test("plots: output and input plots of a block are items of their own", () => {
    const b = faulty(), all = ids(sb.nodeViews(b, "lnb"));
    assert.ok(all.includes("out:spectrum") && all.includes("out:time"), all.join());
    const r = student({ hide: ["lnb/plot/out.spectrum", "demod/plot/in.time"] });
    assert.deepEqual(ids(sb.nodeViews(b, "lnb", "out", { sees: r.sees })), all.filter((x) => x !== "out:spectrum"));
    const into = sb.inputViews(b, "demod", { sees: r.sees }).flatMap((x) => ids(x.views));
    assert.ok(into.includes("in0:spectrum"), "the LNB's hidden output still shows as the demodulator's input");
    assert.ok(!into.includes("in0:time"));
    assert.deepEqual(sb.inputViews(b, "demod", { sees: student({ hide: ["demod"] }).sees }).flatMap((x) => x.views), []);
});

test("a pinned run's views and readings are filtered like the live run's", () => {
    const b = faulty(), pinned = faulty(), see = { sees: student({ hide: ["lnb"] }).sees };
    for (const built of [b, pinned]) assert.deepEqual([sb.nodeViews(built, "lnb", "out", see), sb.readings(built, "lnb", see), sb.truths(built, "lnb", see)], [[], [], []]);
});

test("the graph's input and output columns are items of their own", () => {
    const b = mended(), out = sb.ioOf(b.doc).outputs[0];
    const plots = ids(sb.columnViews(b, "out"));
    assert.ok(plots.length && plots.length <= 2);
    assert.ok(plots.every((x) => x.startsWith("out:")));
    assert.deepEqual(sb.columnViews(b, "out", { sees: student({ hide: ["@out"] }).sees }), []);
    assert.deepEqual(sb.columnViews(b, "out", { sees: student({ hide: [out] }).sees }).length, plots.length, "the block's own choices are separate");
    const see = { sees: student({ hide: ["@out/reading/data"] }).sees, owner: "@out" };
    assert.ok(!keys(sb.readings(b, out, see)).includes("data"));
});

test("true values: every block with an oscillator has its error now, hidden unless the scenario shows it", () => {
    const b = faulty();
    assert.deepEqual(sb.truths(b, "lnb", { sees: student({}).sees }), []);
    const [[label, value, key]] = sb.truths(b, "lnb", { sees: student({ show: ["lnb/truth/frequency"] }).sees });
    assert.deepEqual([label, key], ["Frequency error", "frequency"]);
    assert.match(value, /^50 ppm \(538 kHz\)$/);
    assert.equal(sb.truths(b, "lnb").length, 1, "an instructor's");
    assert.deepEqual(sb.truths(b, "mf"), [], "no oscillator");
    for (const type of ["Converter", "Mixer", "ModulatorReference", "DemodulatorReference", "BucReference", "LnbReference", "Dac", "Adc", "Duc", "Ddc"])
        assert.equal(sb.hasOscillator(type), true, type);
    assert.equal(sb.hasOscillator("Gain"), false);
});

test("true values: the station reference's error is one, apart from its state", () => {
    const s = sb.builtin("reference");
    s.doc.shared.reference = { source: "ocxo" };
    const b = run(s.doc);
    assert.deepEqual(sb.truths(b, "@reference"), [["10 MHz error", `${block.OCXO_PPM} ppm`, "error"]]);
    assert.deepEqual(sb.truths(b, "@reference", { sees: student({}).sees }), []);
});

test("the reference text gives the state and no error figure", () => {
    const b = faulty();
    assert.equal(sb.referenceText(sb.referenceStatus(b, "lnb")), "no reference: off frequency");
    assert.ok(!JSON.stringify(sb.readings(b, "lnb")).includes("ppm"));
});

test("an error message from a block with something hidden is withheld from a student", () => {
    const { doc } = sb.builtin("reference"), why = "LnbReference: freeRunPpm is out of range";
    const says = (p, node, instructor) => sb.errorText(doc, sb.rules(policy(p), instructor), node, why);
    assert.equal(says({}, "mf", false), why, "nothing hidden there");
    assert.equal(says({}, "lnb", false), why, "true values are hidden by default, which is nothing the instructor chose");
    assert.equal(says({ hide: ["lnb/truth/frequency"] }, "lnb", false), "this block cannot run");
    assert.equal(says({ hide: ["lnb"], show: ["lnb/setting/ppm"] }, "lnb", false), "this block cannot run");
    assert.equal(says({ hide: ["lnb/setting/ppm"], show: ["lnb/setting/ppm"] }, "lnb", false), why, "shown wins");
    assert.equal(says({ hide: ["mf/setting/beta"] }, "mf", false), "this block cannot run");
    assert.equal(says({ hide: ["mf"] }, "mf", true), why);
    assert.equal(says({}, null, false), why);
    assert.equal(says({ hide: ["mf"] }, null, false), "the graph cannot run");
});

test("the instructor's list names every item of a block, the columns, the link and the reference", () => {
    const b = mended(), of = (owner) => sb.itemsOf(b, b.doc, owner).map((i) => i.item);
    const lnb = of("lnb");
    for (const item of ["lnb/setting/ppm", "lnb/reading/reference", "lnb/plot/out.spectrum", "lnb/plot/in.spectrum", "lnb/truth/frequency"])
        assert.ok(lnb.includes(item), item);
    assert.deepEqual(lnb.filter((x) => x.includes("/reading/")), ["lnb/reading/reference"], "its other readings show only in the columns");
    assert.equal(new Set(lnb).size, lnb.length);
    assert.ok(of("@out").includes("@out/plot/raster") && of("@out").includes("@out/reading/data"), of("@out").join());
    assert.ok(of("@link").includes("@link/setting/code"));
    for (const item of ["@reference/setting/source", "@reference/reading/state", "@reference/truth/error"]) assert.ok(of("@reference").includes(item), item);
    for (const { label, kind, item } of sb.itemsOf(b, b.doc, "lnb")) assert.ok(label && item.split("/")[1] === kind, item);
    const unbuilt = sb.itemsOf(null, b.doc, "lnb").map((i) => i.item);
    assert.ok(unbuilt.includes("lnb/setting/ppm") && unbuilt.includes("lnb/truth/frequency"), "before the graph runs");
});

test("the choices travel in the link and the file, and a student who opens it gets no hidden item", async () => {
    const s = sb.builtin("reference");
    s.policy.hide = ["lnb", "@out/plot/spectrum"]; s.policy.show = ["lnb/reading/power", "demod/truth/frequency"];
    for (const text of [await sb.encode(s), sb.toJson(s)]) {
        const back = await sb.decode(text);
        assert.deepEqual([back.policy.hide, back.policy.show], [s.policy.hide, s.policy.show]);
        const b = run(back.doc), see = { sees: sb.rules(back.policy).sees };
        assert.deepEqual(keys(sb.readings(b, "lnb", see)), ["power"]);
        assert.deepEqual([sb.nodeViews(b, "lnb", "out", see), sb.truths(b, "lnb", see)], [[], []]);
        assert.ok(!ids(sb.columnViews(b, "out", see)).includes("out:spectrum"));
        assert.equal(sb.truths(b, "demod", see).length, 1);
    }
    const old = JSON.parse(sb.toJson(s)); delete old.policy.show;
    assert.deepEqual(sb.check(old).policy.show, []);
    old.policy.show = [3];
    assert.throws(() => sb.check(old), /lists of names/);
});

test("a block id may not contain '/' or start with '@'", () => {
    for (const bad of ["a/b", "@in"]) {
        const s = sb.builtin("free"); s.doc.nodes.push({ id: bad, type: "Gain", x: 0, y: 0, params: {} });
        assert.ok(sb.validate(s.doc).some((i) => i.node === bad && /name/.test(i.message)), bad);
        assert.throws(() => sb.check(s), /name/, bad);
    }
});
