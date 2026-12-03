// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// The views of what happens along the chain and inside the receiver.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as SB from "../dist/sandbox.esm.js";
import "./content.js";

const run = (s) => {
    const b = SB.build(s.doc);
    for (let i = 0; i < 12; i++) b.graph.step(4096);
    return (id) => new Map(SB.nodeViews(b, id).map(v => [v.id.slice(4), v]));
};

describe("sandbox chain and decoder views", () => {
    it('should draw the delay, the split spectrum and the side of a terrain path', () => {
        const s = SB.builtin("cell"), n = s.doc.nodes.find(n => n.type === "TerrainPath");
        n.params = { model: "knife-edge", distanceM: 10000, obstacleHeightM: 20 };
        const views = run(s)(n.id), delays = views.get("delay").rows.map(r => r.value);
        assert.ok(delays.at(-1) > 33, `10 km takes 33 us: ${delays}`);
        assert.ok(views.get("split").parts.some(p => p.name === "signal"));
        assert.equal(views.get("path").series.find(x => x.name === "obstacle").y[1], 36);
    });
    it('should show how an LDPC code was decoded', () => {
        const s = SB.builtin("dvbs2"), of = run(s);
        const views = s.doc.nodes.map(n => of(n.id)).find(v => v.has("ldpc iterations"));
        assert.ok(views);
        assert.equal(views.get("ldpc convergence").series[0].y.at(-1), 0);
    });
});
