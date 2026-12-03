// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

/** a document of blocks (by id: type, or [type, params]) with signal wires `edges` ([from, to]) and oscillator wires `osc` ([from, to]) */
function doc(nodes, edges = [], osc = []) {
    const d = sb.emptyDoc("osc");
    for (const [id, spec] of Object.entries(nodes)) {
        const [type, params = {}] = Array.isArray(spec) ? spec : [spec];
        d.nodes.push({ id, type, x: 0, y: 0, params });
    }
    for (const [from, to] of edges) d.edges.push({ from, to, port: 0 });
    if (osc.length) d.osc = osc.map(([from, to]) => ({ from, to }));
    return d;
}
const errors = (d) => sb.validate(d).filter((i) => i.level === "error").map((i) => i.message);
const why = (d, from, to) => sb.checkOscEdge(d, { from, to });
/** the tone-mixer-meter chain every test builds on */
const chain = (osc = [], extra = {}, mixer = {}) => doc({
    tone: ["ToneSource", { fc: 1e9, offset: 0, Fs: 1e6, powerDbm: 0 }], mix: ["Mixer", { loHz: 5e9, rfLeakDb: 200, loLeakDbm: -200, spurs: false, ...mixer }],
    lo: ["LocalOscillator", { frequencyHz: 5e9, ...extra }],
}, [["tone", "mix"]], osc);
const run = (d, steps = 8) => { const b = sb.build(d); for (let i = 0; i < steps; i++) assert.ok(b.step(), b.error?.message); return b; };

test("the oscillator blocks are registered, with what they take and give", () => {
    const t = (type) => sb.typeOf(type);
    for (const type of ["LocalOscillator", "ClockGenerator", "Pll"]) {
        assert.deepEqual([t(type).category, t(type).out, t(type).minIn, t(type).maxIn], ["Oscillators and power", "osc", 0, 0], type);
    }
    assert.deepEqual([t("LocalOscillator").oscOut, t("ClockGenerator").oscOut, t("Pll").oscOut], ["lo", "clock", "any"]);
    assert.deepEqual([t("Pll").oscIn, t("Mixer").oscIn, t("Converter").oscIn, t("Duc").oscIn, t("Ddc").oscIn, t("Dac").oscIn, t("Adc").oscIn],
        ["reference", "lo", "lo", "lo", "lo", "clock", "clock"]);
    assert.equal(t("Gain").oscIn ?? null, null);
    assert.equal(t("Gain").oscOut ?? null, null);
});

test("a unit with a wired oscillator has its own oscillator settings marked unused", () => {
    const unused = sb.unusedWhenWired;
    for (const name of ["loHz", "ppm", "driftPpmPerS", "phaseNoise", "loType", "spurHz", "spurDbc"]) assert.ok(unused("Mixer").includes(name), name);
    assert.ok(unused("Converter").includes("loHz") && !unused("Converter").includes("gainDb") && !unused("Converter").includes("seed"), "its noise still uses the seed");
    assert.ok(unused("Duc").includes("ifHz") && unused("Ddc").includes("ifHz"));
    assert.ok(unused("Adc").includes("ppm") && !unused("Adc").includes("sampleRateHz") && !unused("Adc").includes("jitterPs"), "the nominal rate and the white jitter stay");
    assert.deepEqual(unused("Pll"), []);
    assert.deepEqual(unused("Gain"), []);
});

test("an oscillator wire joins an oscillator output to an oscillator input of the right kind", () => {
    const d = doc({ lo: "LocalOscillator", clk: "ClockGenerator", pll: "Pll", mix: "Mixer", adc: "Adc", dac: "Dac", conv: "Converter", gain: "Gain", t: "ToneSource" });
    assert.equal(why(d, "lo", "mix"), null);
    assert.equal(why(d, "lo", "conv"), null);
    assert.equal(why(d, "clk", "adc"), null);
    assert.equal(why(d, "clk", "dac"), null);
    assert.equal(why(d, "lo", "pll"), null, "a reference");
    assert.equal(why(d, "clk", "pll"), null);
    assert.equal(why(d, "pll", "mix"), null);
    assert.equal(why(d, "pll", "adc"), null);
    assert.match(why(d, "lo", "adc"), /local oscillator.*not.*sample clock/i);
    assert.match(why(d, "clk", "mix"), /clock generator.*not.*mixer/i);
    assert.match(why(d, "t", "mix"), /no oscillator output/);
    assert.match(why(d, "lo", "gain"), /no oscillator input/);
    assert.match(why(d, "lo", "nothing"), /no block/);
    assert.match(why(d, "lo", "lo"), /itself|no oscillator input/);
});

test("a local oscillator drives one converter or mixer; a clock several; a reference several PLLs", () => {
    const d = doc({ lo: "LocalOscillator", clk: "ClockGenerator", p1: "Pll", p2: "Pll", m1: "Mixer", m2: "Mixer", a1: "Adc", a2: "Adc", d1: "Dac" },
        [], [["lo", "m1"], ["clk", "a1"], ["clk", "d1"], ["lo", "p1"], ["lo", "p2"]]);
    assert.deepEqual(errors(d).filter((m) => !/^needs/.test(m)), [], "(the units have no signal wired here)");
    assert.match(why(d, "lo", "m2"), /'lo' already drives 'm1'.*one converter or mixer/);
    assert.equal(why(d, "clk", "a2"), null, "another ADC on the clock");
    assert.equal(why(d, "lo", "m1"), null, "the wire it already has is not refused");
    // a PLL's output follows the same rule per kind of unit
    const e = doc({ pll: "Pll", m1: "Mixer", m2: "Mixer", a1: "Adc", a2: "Adc" }, [], [["pll", "m1"], ["pll", "a1"]]);
    assert.match(why(e, "pll", "m2"), /already drives/);
    assert.equal(why(e, "pll", "a2"), null);
});

test("a unit has one oscillator input, and oscillators cannot form a loop", () => {
    const d = doc({ lo: "LocalOscillator", lo2: "LocalOscillator", mix: "Mixer", p1: "Pll", p2: "Pll", p3: "Pll" }, [], [["lo", "mix"], ["p1", "p2"], ["p2", "p3"]]);
    assert.match(errors({ ...d, osc: [...d.osc, { from: "lo2", to: "mix" }] }).join(), /two oscillators feed the same input/);
    assert.match(why(d, "p3", "p1"), /loop/);
    assert.match(errors({ ...d, osc: [...d.osc, { from: "p3", to: "p1" }] }).join(), /loop/);
    assert.equal(why(d, "lo2", "p1"), null);
});

test("oscillator blocks are not in the signal path: no wires, no graph input or output, no probe", () => {
    const d = chain([["lo", "mix"]]);
    assert.deepEqual(errors(d), []);
    assert.deepEqual(sb.ioOf(d), { inputs: ["tone"], outputs: ["mix"] });
    const bad = chain([["lo", "mix"]]);
    bad.edges.push({ from: "lo", to: "mix", port: 0 });
    assert.match(errors(bad).join(), /oscillator/);
    const bad2 = chain([["lo", "mix"]]);
    bad2.edges.push({ from: "tone", to: "lo", port: 0 });
    assert.match(errors(bad2).join(), /oscillator/);
    const b = run(d);
    assert.ok(b.blocks.has("lo") && !b.probes.has("lo") && !b.graph.ids().includes("lo"));
    assert.deepEqual(sb.nodeViews(b, "lo"), []);
});

test("a wired oscillator drives the unit: its frequency and error, live", () => {
    const centers = (b) => b.probes.get("mix").meta.fc;
    const wired = run(chain([["lo", "mix"]], { frequencyHz: 3e9, ppm: 2 }, { loHz: 5e9, ppm: 99 }));
    assert.equal(centers(wired), 4e9, "1 GHz plus the wired 3 GHz");
    assert.deepEqual([wired.blocks.get("mix").oscillatorError().ppm, wired.blocks.get("mix").oscillatorError().hz], [2, 6000]);
    const alone = run(chain([], {}, { loHz: 5e9, ppm: 99 }));
    assert.equal(centers(alone), 6e9);
    // live: the oscillator block's settings reach the unit
    wired.setParam("lo", "ppm", 4);
    for (let i = 0; i < 3; i++) wired.step();
    assert.equal(wired.blocks.get("mix").oscillatorError().ppm, 4);
    wired.setParam("lo", "frequencyHz", 2e9);
    for (let i = 0; i < 3; i++) wired.step();
    assert.equal(wired.blocks.get("mix").oscillatorError().hz, 8000);
    // and the run repeats
    wired.reset();
    assert.equal(wired.blocks.get("mix").oscillatorError().ppm, 4);
});

test("a PLL reports its lock, and unlocks without a reference", () => {
    const d = doc({ ref: ["LocalOscillator", { frequencyHz: 10e6, ppm: 1 }], pll: ["Pll", { frequencyHz: 1e9, ppm: 7 }], orphan: ["Pll", { frequencyHz: 1e9, ppm: 7 }],
        tone: ["ToneSource", { fc: 0, offset: 0, Fs: 1e6, powerDbm: 0 }], conv: ["Converter", { loHz: 1e9, nfDb: 0 }] },
        [["tone", "conv"]], [["ref", "pll"], ["pll", "conv"]]);
    const b = run(d, 2);
    assert.deepEqual([sb.oscillatorLock(b, "pll").locked, sb.oscillatorLock(b, "orphan").locked], [true, false]);
    assert.match(sb.oscillatorLock(b, "orphan").text, /no reference/);
    assert.equal(sb.oscillatorLock(b, "ref"), null);
    assert.equal(sb.oscillatorLock(b, "conv"), null);
    assert.equal(sb.referenceStatus(b, "pll"), null, "a PLL's lock is not the station reference's state");
    assert.equal(b.blocks.get("conv").oscillatorError().ppm, 1, "the converter carries the reference's error through the PLL");
});

test("a wired oscillator's true value is its error now, drift included, and its lock is a reading", () => {
    const d = doc({ ref: ["LocalOscillator", { frequencyHz: 10e6 }], lo: ["LocalOscillator", { frequencyHz: 1e9, ppm: 1, driftPpmPerS: 5000 }], pll: "Pll" }, [], [["ref", "pll"]]);
    d.run = { chunk: 4096, warm: 0, capacity: 1 << 14 };
    const items = (owner) => sb.itemsOf(null, d, owner).map((i) => i.item);
    assert.ok(items("lo").includes("lo/truth/frequency") && items("lo").includes("lo/setting/ppm"));
    assert.ok(items("pll").includes("pll/reading/lock") && !items("lo").includes("lo/reading/lock"));
    const b = run(chain([["lo", "mix"]], { frequencyHz: 5e9, ppm: 1, driftPpmPerS: 5000 }), 40);
    const [[label, value]] = sb.truths(b, "lo");
    assert.equal(label, "Frequency error");
    const drifted = Number(/^(-?[\d.]+) ppm/.exec(value)[1]);
    assert.ok(drifted > 1.05, `${value} after ${b.timeS()} s`);
    assert.equal(sb.truths(b, "lo", { sees: () => false }).length, 0);
});

test("oscillator wires travel in the link and the file, and a bad one is refused", async () => {
    const s = sb.builtin("free");
    Object.assign(s.doc, chain([["lo", "mix"]]), { title: "x" });
    const back = await sb.decode(await sb.encode(s));
    assert.deepEqual(back.doc.osc, [{ from: "lo", to: "mix" }]);
    assert.deepEqual(await sb.decode(sb.toJson(s)), back);
    const text = (osc) => { const t = JSON.parse(sb.toJson(s)); t.doc.osc = osc; return JSON.stringify(t); };
    await assert.rejects(sb.decode(text("lo")), /oscillator/);
    await assert.rejects(sb.decode(text([{ from: "lo" }])), /oscillator/);
    await assert.rejects(sb.decode(text([{ from: "lo", to: "gone" }])), /no block/);
    await assert.rejects(sb.decode(text([{ from: "lo", to: "mix" }, { from: "lo", to: "mix" }])), /same input/);
});
