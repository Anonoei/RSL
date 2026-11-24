// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";
import * as modem from "@rsl/modem";

const shared = () => ({ link: new modem.LinkFormat() });

test("every block the packages export is in the registry or on the list of exclusions", () => {
    const known = new Set(sb.types().map((t) => t.type));
    for (const name of sb.exportedBlocks()) assert.ok(known.has(name) || name in sb.EXCLUDED, `${name} is neither registered nor excluded`);
    for (const name of Object.keys(sb.EXCLUDED)) assert.ok(!known.has(name), `${name} is both`);
});

test("every registered block builds from its defaults, and its parameters are the class's own", () => {
    for (const t of sb.types()) {
        const b = t.make(sb.defaultsOf(t.params), sb.defaultsOf(t.extra), shared());
        assert.equal(b.constructor.name, t.type);
        assert.equal(b.specs().length, t.params.length, t.type);
        assert.ok(t.maxIn >= t.minIn);
    }
});

test("a parameter outside its range is refused when the block is built", () => {
    const t = sb.typeOf("Amplifier"), spec = t.params.find((p) => p.min !== undefined);
    assert.throws(() => t.make({ [spec.name]: spec.min - 1 }, {}, shared()));
});

test("an instrument's reading is shown among its block's readings", () => {
    const node = (id, type, params = {}) => ({ id, type, x: 0, y: 0, params: { ...sb.defaultsOf(sb.typeOf(type).params), ...params }, extra: sb.defaultsOf(sb.typeOf(type).extra) });
    const doc = { ...sb.emptyDoc("t"), nodes: [node("s", "ToneSource", { fc: 1e9 }), node("m", "PowerMeter", { averageMs: 1 }), node("c", "FrequencyCounter")], edges: [{ from: "s", to: "m", port: 0 }, { from: "m", to: "c", port: 0 }] };
    const built = sb.build(doc);
    for (let i = 0; i < 4; i++) built.step(4096);
    const labels = (id) => Object.fromEntries(sb.readings(built, id).map(([l, v]) => [l, v]));
    assert.match(labels("m")["Meter reading"], /dBm/);
    assert.match(labels("c")["Counted frequency"], /MHz/);
});
