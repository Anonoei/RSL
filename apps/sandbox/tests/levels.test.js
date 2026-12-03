// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as SB from "../dist/sandbox.esm.js";
import "./content.js";

describe("sandbox item levels", () => {
    const load = () => SB.builtin("modem");
    it('should declare a level for every setting of every block', () => {
        const all = [...SB.types().flatMap(t => [...t.params, ...t.extra].map(p => [`${t.type}.${p.name}`, p])),
            ...[...SB.LINK_PARAMS, ...SB.REFERENCE_PARAMS].map(p => [p.name, p])];
        assert.deepEqual(all.filter(([, p]) => !SB.isLevel(p.level)).map(([name]) => name), []);
    });
    it('should show higher settings only when asked, or when the scenario relies on them', () => {
        const s = load(), n = s.doc.nodes[0];
        s.doc.nodes.push({ id: "m", type: "Mixer", params: {}, x: 0, y: 0 });
        const item = "m/setting/ppm", at = (level, goal) => SB.atLevel(s.doc, s.policy, item, level, goal);
        assert.ok(n);
        assert.equal(at("basic"), false);
        assert.equal(at("advanced"), true);
        assert.equal(at("basic", { holdS: 1, conditions: [{ kind: "setting", target: "m.ppm", in: [0] }] }), true);
        s.doc.nodes.at(-1).params.ppm = 3;
        assert.equal(at("basic"), true);
    });
    it('should offer the palette at basic only where the scenario is about adding blocks', () => {
        for (const { id } of SB.builtinList()) {
            const s = SB.builtin(id), at = (level) => SB.paletteAt(s.policy, level, s.lesson.goal);
            assert.equal(at("advanced"), s.policy.structure === "free", id);
            assert.equal(at("basic"), s.policy.structure === "free" && (!!s.lesson.goal || s.policy.palette !== null), id);
        }
        assert.equal(SB.paletteAt(SB.builtin("wiring").policy, "basic", SB.builtin("wiring").lesson.goal), true);
    });
    it('should keep the first view of a block at basic, and add the rest above it', () => {
        const policy = { ...load().policy, show: ["n/plot/out.c"], levels: undefined }, views = ["out.a", "out.b", "out.c"].map(id => ({ id }));
        assert.deepEqual(SB.mainViews(policy, "n", views, "basic").map(v => v.id), ["out.a", "out.c"]);
        assert.deepEqual(SB.mainViews(policy, "n", views, "expert"), views);
    });
    it('should check the level cap of a scenario', () => {
        const s = load();
        assert.equal(SB.check({ ...s, policy: { ...s.policy, maxLevel: "advanced" } }).policy.maxLevel, "advanced");
        assert.throws(() => SB.check({ ...load(), policy: { ...s.policy, maxLevel: "all" } }), /maxLevel/);
    });
    it('should give every scenario a level and refuse bad ones', () => {
        for (const { id } of SB.builtinList()) if (id !== "free") assert.ok(SB.isLevel(SB.builtin(id).policy.level), id);
        const s = load();
        assert.throws(() => SB.check({ ...s, policy: { ...s.policy, level: "novice" } }), /level/);
        assert.throws(() => SB.check({ ...load(), policy: { ...s.policy, levels: { "nobody/setting/x": "basic" } } }), /levels/);
    });
});
