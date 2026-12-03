// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

const made = (item) => { const d = sb.emptyDoc("g"), r = sb.insertLibrary(d, item, { x: 0, y: 0 }); return { d, r }; };
const param = (d, r, part, name) => d.nodes.find((n) => n.id === `${r.group}_${part}`).params[name];
const setting = (d, r, name) => sb.groupSettings(d, r.group).find((s) => s.name === name);

test("every equipment setting writes real block settings, and setting its default changes nothing it holds", () => {
    for (const item of sb.LIBRARY) {
        for (const s of sb.GROUP_SETTINGS[item.id] ?? []) {
            const { d, r } = made(item.id), before = structuredClone(d.nodes);
            const targets = sb.groupTargets(d, r.group, s);
            assert.equal(targets.length, s.writes.length, `${item.id}.${s.name}`);
            for (const t of targets) assert.ok(sb.typeOf(d.nodes.find((n) => n.id === t.node).type).params.some((p) => p.name === t.param), `${item.id}.${s.name}: ${t.param}`);
            sb.setGroupSetting(d, r.group, s.name, sb.groupValue(d, r.group, s));
            for (const [i, n] of d.nodes.entries()) for (const [k, v] of Object.entries(n.params)) {
                const was = before[i].params[k] ?? sb.typeOf(n.type).params.find((p) => p.name === k).default;
                assert.ok(typeof v === "number" ? Math.abs(v - was) < 1 : v === was, `${item.id}.${s.name}: ${n.id}.${k} ${was} -> ${v}`);
            }
        }
    }
});
test("the receive modem's sample rate retunes the ADC and down-converter, and its carrier retunes the tuner", () => {
    const { d, r } = made("modemrx");
    sb.setGroupSetting(d, r.group, "sampleRateHz", 20e6);
    assert.equal(param(d, r, "adc", "sampleRateHz"), 20e6);
    assert.equal(param(d, r, "ddc", "ifHz"), 10e6);
    sb.setGroupSetting(d, r.group, "carrierHz", 1.25e9);
    assert.equal(param(d, r, "tuner", "loHz"), 1.18e9);
    assert.equal(param(d, r, "sel", "centerHz"), 1.25e9);
    assert.equal(sb.groupValue(d, r.group, setting(d, r, "carrierHz")), 1.25e9);
});
test("a value that cannot be used is refused", () => {
    const { d, r } = made("modemrx");
    assert.throws(() => sb.setGroupSetting(d, r.group, "sampleRateHz", NaN));
    assert.throws(() => sb.setGroupSetting(d, r.group, "sampleRateHz", 0));
});
test("equipment settings survive a share link", async () => {
    const { d, r } = made("modemrx");
    sb.setGroupSetting(d, r.group, "carrierHz", 1.25e9);
    const back = await sb.decode(await sb.encode({ doc: d, lesson: { title: "t", task: "t" }, policy: sb.openPolicy(), id: "x" }));
    assert.deepEqual(back.doc.groups, d.groups);
});
