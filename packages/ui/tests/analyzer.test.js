// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Markers and holding on a spectrum.
import test from "node:test";
import assert from "node:assert/strict";
import { analyzer } from "../src/analyzer.js";

const view = (levels, title = "Spectrum") => ({ title, segments: [{ freq: [0, 1], dbmPerHz: levels }] });

test("analyzer: keeps the largest and the mean power since the hold began, and two markers", () => {
    const a = analyzer();
    a.sweep(view([-90, -90]));
    a.toggleHold();
    for (const levels of [[-50, -90], [-90, -90]]) a.sweep(view(levels));
    const { held } = a.dress(view([-90, -90]));
    assert.equal(held.count, 2);
    assert.equal(held.max[0].dbmPerHz[0], -50);
    assert.ok(Math.abs(held.mean[0].dbmPerHz[0] + 53) < 0.1);
    a.mark(1); a.mark(2);
    assert.deepEqual(a.dress(view([-90, -90])).marks, [1, 2]);
    a.mark(3);
    assert.deepEqual(a.dress(view([-90, -90])).marks, []);
    a.sweep(view([-90, -90], "another plot"));
    assert.equal(a.dress(view([-90, -90])).held, null);
});
