// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";

const v = (hide = [], show = []) => ({ hide, show });
const sees = (p, item) => block.sees(p, item);

describe("rsl.block what students see", () => {
    it('should show everything but true values by default, and everything to an instructor', () => {
        for (const kind of ["setting", "reading", "plot"]) assert.equal(sees(v(), `a/${kind}/x`), true, kind);
        assert.equal(sees(v(), "a/truth/x"), false);
        assert.equal(block.sees(v(["a", "a/plot/x"]), "a/plot/x", true), true);
        assert.equal(block.sees(v(), "a/truth/x", true), true);
    });
    it('should apply a single choice before "hide all", and "hide all" before the default', () => {
        const p = v(["a", "b/reading/x"], ["a/plot/x", "a/truth/y"]);
        assert.equal(sees(p, "a/setting/x"), false, "hidden with its owner");
        assert.equal(sees(p, "a/plot/x"), true, "allowed back");
        assert.equal(sees(p, "a/truth/y"), true, "a true value shown by choice");
        assert.equal(sees(p, "b/reading/x"), false);
        assert.equal(sees(p, "b/reading/y"), true);
        assert.equal(sees(p, "ab/setting/x"), true, "an owner is not a prefix of another");
        assert.equal(sees(v(["a/plot/x"], ["a/plot/x"]), "a/plot/x"), true, "listed both ways: shown");
    });
    it('should store only what differs from the default', () => {
        const p = v();
        block.setSeen(p, "a/plot/x", false); block.setSeen(p, "a/truth/y", true);
        assert.deepEqual(p, v(["a/plot/x"], ["a/truth/y"]));
        block.setSeen(p, "a/plot/x", true); block.setSeen(p, "a/truth/y", false);
        assert.deepEqual(p, v());
    });
    it('should clear single choices on "hide all", and let single items back', () => {
        const p = v(["a/plot/x", "b/plot/x"], ["a/truth/y"]);
        block.setHideAll(p, "a", true);
        assert.deepEqual(p, v(["b/plot/x", "a"], []));
        block.setSeen(p, "a/reading/r", true);
        assert.deepEqual(p.show, ["a/reading/r"]);
        block.setSeen(p, "a/reading/r", false);
        assert.deepEqual(p.show, [], "hidden is what 'hide all' already says");
        block.setHideAll(p, "a", false);
        assert.deepEqual(p, v(["b/plot/x"]));
    });
});

describe("rsl.block the oscillator's error now", () => {
    const tone = () => new block.ToneSource({ fc: 14e9, offset: 0, Fs: 1e6, powerDbm: 0 });
    const run = (u, samples = 1 << 16) => {
        const g = new block.Graph();
        g.add("t", tone()).add("u", u, ["t"]); g.probe("u", 1024); g.run(samples, 4096);
        return g;
    };
    const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);

    it('should be a mixer\'s static error and the drift so far, and start over on a reset', () => {
        const m = new block.Mixer({ loHz: 1e9, ppm: 2, driftPpmPerS: 10 });
        near(m.oscillatorError().ppm, 2, 1e-9, "before running");
        const g = run(m);
        near(m.oscillatorError().ppm, 2 + 10 * (1 << 16) / 1e6, 0.02, "after 65 ms");
        near(m.oscillatorError().hz, 1000 * m.oscillatorError().ppm, 1e-6, "Hz");
        g.reset();
        near(m.oscillatorError().ppm, 2, 1e-9, "reset");
    });
    it('should include a station unit\'s reference error, with the sign of the oscillator on either side', () => {
        for (const Unit of [block.ModulatorReference, block.LnbReference]) {
            const station = new block.ReferenceStation({ source: "ocxo" });
            const u = new Unit({ oscillatorHz: 1e9, ppm: 1 });
            u.station = station;
            near(u.oscillatorError().ppm, 1 + block.OCXO_PPM, 1e-9, Unit.name);
        }
        const lost = new block.LnbReference({ oscillatorHz: 1e9, reference: "unconnected", freeRunPpm: 7 });
        near(lost.oscillatorError().ppm, 7, 1e-9, "no reference");
    });
    it('should be nothing for a muted unit', () => {
        assert.equal(new block.BucReference({ reference: "unconnected", onLoss: "mute" }).oscillatorError(), null);
    });
});

describe("item levels", () => {
    const { inLevel, isLevel } = block;
    it("should include the levels below the viewer's", () => {
        assert.equal(inLevel("a/setting/x", "basic", "advanced"), false);
        assert.equal(inLevel("a/setting/x", "advanced", "advanced"), true);
        assert.equal(inLevel("a/setting/x", "expert", "basic"), true);
    });
    it("should treat an unmarked item as basic, and leave true values alone", () => {
        assert.equal(inLevel("a/setting/x", "basic", undefined), true);
        assert.equal(inLevel("a/truth/x", "basic", "expert"), true);
    });
    it("should let an override and the show list win over the declaration", () => {
        assert.equal(inLevel("a/plot/x", "basic", "expert", { "a/plot/x": "basic" }), true);
        assert.equal(inLevel("a/plot/x", "basic", "basic", { "a/plot/x": "expert" }), false);
        assert.equal(inLevel("a/plot/x", "basic", "expert", {}, { hide: [], show: ["a/plot/x"] }), true);
    });
    it("should know the level names", () => {
        assert.ok(isLevel("expert"));
        assert.ok(!isLevel("novice") && !isLevel(null));
    });
});
