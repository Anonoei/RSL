// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";
import { sees } from "@rsl/block";

const source = { modulator: ["BitSource", {}], demodulator: ["ModSource", { fc: 1.2e9, symbolRate: 5e6 }], buc: ["ModSource", { fc: 1.2e9 }], lnb: ["ModSource", { fc: 12e9 }], repeater: ["ModSource", { fc: 14.25e9 }],
    modemrx: ["ModSource", { fc: 1.2e9, symbolRate: 5e6 }], txpath: ["ModSource", { fc: 1.2e9 }], uplink: ["ModSource", { fc: 14.25e9 }], satellite: ["ModSource", { fc: 14.25e9 }],
    downlink: ["ModSource", { fc: 11.95e9 }], rxpath: ["ModSource", { fc: 11.95e9 }] };
const doc = (id, opts) => {
    const d = sb.emptyDoc("lib");
    if (source[id]) d.nodes.push({ id: "src", type: source[id][0], params: source[id][1], x: 0, y: 0 });
    const r = sb.insertLibrary(d, id, { x: 200, y: 0 }, opts);
    if (source[id]) d.edges.push({ from: "src", to: r.input, port: 0 });
    return { d, r };
};

test("every library item is a group of registered blocks that validate, build and run", () => {
    for (const item of sb.LIBRARY) {
        const { d, r } = doc(item.id);
        assert.deepEqual(sb.validate(d).filter((i) => i.level === "error"), [], item.id);
        const b = sb.build(d);
        for (let i = 0; i < 4; i++) assert.ok(b.step(4096), `${item.id}: ${b.error?.message}`);
        if (!["demodulator", "modemrx"].includes(item.id)) assert.ok(b.probes.get(r.output).count > 0, item.id);       // (a receiver puts out nothing until it has found a frame)
        assert.equal(sb.membersOf(d, r.group).length, r.ids.length);
    }
});
test("the units do what they are named for: the up-converter moves the carrier up, the LNB and the repeater move it down", () => {
    const fc = (id) => { const { d, r } = doc(id); const b = sb.build(d); b.step(4096); b.step(4096); return b.probes.get(r.output).meta.fc; };
    assert.ok(fc("buc") > 14e9);
    assert.ok(Math.abs(fc("lnb") - 1.25e9) < 1e6);
    assert.ok(Math.abs(fc("repeater") - 11.7e9) < 1e6);
});
test("a second copy of an item gets names of its own", () => {
    const d = sb.emptyDoc("two");
    const a = sb.insertLibrary(d, "lnb", { x: 0, y: 0 }), b = sb.insertLibrary(d, "lnb", { x: 0, y: 200 });
    assert.notEqual(a.group, b.group);
    assert.equal(new Set(d.nodes.map((n) => n.id)).size, d.nodes.length);
});
test("sealing a group hides every item of its parts from students, keeps it collapsed, and unsealing gives them back", () => {
    const { d, r } = doc("lnb", { collapsed: true });
    const v = { hide: [], show: [] };
    sb.sealGroup(d, v, r.group, true);
    assert.equal(d.groups[0].sealed, true);
    for (const id of r.ids) assert.ok(!sees(v, `${id}/setting/loHz`) && !sees(v, `${id}/plot/out`), id);
    sb.sealGroup(d, v, r.group, false);
    assert.equal(d.groups[0].sealed, undefined);
    for (const id of r.ids) assert.ok(sees(v, `${id}/setting/loHz`), id);
});
test("collapsed and sealed groups survive a share link", async () => {
    const { d } = doc("lnb", { collapsed: true });
    d.groups[0].sealed = true;
    const s = { doc: d, lesson: { title: "t", task: "t" }, policy: sb.openPolicy(), id: "x" };
    const back = await sb.decode(await sb.encode(s));
    assert.deepEqual(back.doc.groups, d.groups);
});
test("the transmit modem, the paths, the satellite and the receive modem chain into a link that decodes", () => {
    const d = sb.emptyDoc("chain");
    let last = null;
    for (const [i, id] of ["modemtx", "txpath", "uplink", "satellite", "downlink", "rxpath", "modemrx"].entries()) {
        const r = sb.insertLibrary(d, id, { x: 0, y: i * 90 });
        if (last) d.edges.push({ from: last, to: r.input, port: 0 });
        last = r.output;
    }
    assert.deepEqual(sb.validate(d).filter((i) => i.level === "error"), []);
    const b = sb.build(d);
    for (let i = 0; i < 60; i++) assert.ok(b.step(4096), b.error?.message);
    assert.deepEqual(sb.validate(d), [], "not even a warning");
    const ber = b.blocks.get(d.nodes.find((n) => n.type === "BerMeter").id);
    console.log(ber.stats);
    assert.ok(ber.stats.bits > 20000 && ber.ber < 1e-3);
});
test("no reference stands in a signal path: the units that need one are wired to a single 10 MHz source", () => {
    const d = sb.emptyDoc("ref");
    for (const item of sb.LIBRARY) sb.insertLibrary(d, item.id, { x: 0, y: 0 });
    assert.ok(!d.nodes.some((n) => /(Modulator|Demodulator|Buc|Lnb)Reference/.test(n.type)));
    assert.equal(d.nodes.filter((n) => n.type === "ReferenceSource").length, 1);
    for (const n of d.nodes.filter((n) => ["Adc", "Dac", "Ddc"].includes(n.type))) assert.ok(d.osc.some((w) => w.to === n.id && w.input === "ref"), n.id);
});
test("modem transmit ends at L band and modem receive starts by tuning it down to its ADC", () => {
    const types = (id) => sb.LIBRARY.find((i) => i.id === id).parts.map((p) => p.type);
    assert.deepEqual(types("modemtx").slice(-2), ["Dac", "Converter"]);
    assert.deepEqual(types("modemrx").slice(0, 5), ["BandFilter", "Converter", "Agc", "Adc", "Ddc"]);
});
test("a pasted modem stays on the same 10 MHz source", () => {
    const d = sb.emptyDoc("p"), r = sb.insertLibrary(d, "modemtx", { x: 0, y: 0 });
    const ids = sb.pasteNodes(d, sb.copyNodes(d, r.ids), { x: 0, y: 300 });
    assert.ok(d.osc.some((w) => w.to === ids.at(-1) && w.input === "ref"));
    assert.deepEqual(sb.validate(d).filter((i) => i.level === "error"), []);
});
test("without a transmit modem the receive modem comes without an error meter", () => {
    const d = sb.emptyDoc("rx");
    sb.insertLibrary(d, "modemrx", { x: 0, y: 0 });
    assert.ok(!d.nodes.some((n) => n.type === "BerMeter"));
});

test("one item feeds the next: modulator into BUC, and a modulator's carrier into the tuner of a demodulator", () => {
    const d = sb.emptyDoc("if");
    d.nodes.push({ id: "src", type: "BitSource", params: {}, x: 0, y: 0 });
    const m = sb.insertLibrary(d, "modulator", { x: 0, y: 0 }), buc = sb.insertLibrary(d, "buc", { x: 0, y: 90 });
    d.edges.push({ from: "src", to: m.input, port: 0 }, { from: m.output, to: buc.input, port: 0 });
    assert.deepEqual(sb.validate(d), []);
    const b = sb.build(d);
    for (let i = 0; i < 4; i++) assert.ok(b.step(4096), b.error?.message);
    const out = b.probes.get(buc.output);
    assert.ok(Math.abs(out.meta.fc - 14.25e9) < 1e3, `${out.meta.fc}`);
    assert.ok(out.power().dbm > 20, `${out.power().dbm}`);
});
test("the LNB puts out the L band that the receive modem tunes", () => {
    const d = sb.emptyDoc("rx");
    d.nodes.push({ id: "src", type: "ModSource", params: { fc: 11.95e9 }, x: 0, y: 0 });
    const lnb = sb.insertLibrary(d, "lnb", { x: 0, y: 0 }), rx = sb.insertLibrary(d, "demodulator", { x: 0, y: 90 });
    d.edges.push({ from: "src", to: lnb.input, port: 0 }, { from: lnb.output, to: rx.input, port: 0 });
    assert.deepEqual(sb.validate(d), []);
});
test("a carrier that misses a filter is warned about", () => {
    const d = sb.emptyDoc("miss");
    d.nodes.push({ id: "src", type: "ModSource", params: { fc: 70e6 }, x: 0, y: 0 });
    const buc = sb.insertLibrary(d, "buc", { x: 0, y: 0 });
    d.edges.push({ from: "src", to: buc.input, port: 0 });
    const issues = sb.validate(d);
    assert.equal(issues.length, 1);
    assert.match(issues[0].message, /outside its passband/);
});
