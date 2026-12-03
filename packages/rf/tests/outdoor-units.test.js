// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { ToneSource } from "@rsl/block";
import { Lnb, Buc } from "@rsl/rf";

const run = (unit, fc, powerDbm) => {
    const src = new ToneSource({ Fs: 1e6, fc, offset: 100e3, powerDbm });
    let out;
    for (let i = 0; i < 4; i++) out = unit.process([src.process([], 4096)]);
    return out;
};
const dbm = (frame) => {
    const d = frame.data.data;
    let p = 0;
    for (let i = 0; i < d.length; i++) p += d[i] ** 2;
    return 10 * Math.log10(p / (d.length / 2)) + 30;
};
const quiet = { phaseNoise: false, seed: 1, reference: "internal" };

test("the LNB brings the satellite band down to L band with its gain", () => {
    const [out] = run(new Lnb(quiet), 11.95e9, -80);
    assert.equal(out.meta.fc, 1.2e9);
    assert.ok(Math.abs(dbm(out) - -25) < 0.5, `${dbm(out)}`);
});
test("the LNB's filter removes the image", () => {
    // 9.55 GHz would also land on 1.2 GHz: compare its level there with a wanted signal of the same power
    const level = (fc) => run(new Lnb({ ...quiet, nfDb: 0 }), fc, -80).reduce((m, f) => Math.max(m, dbm(f)), -300);
    assert.ok(level(11.95e9) - level(9.55e9) > 60);
});
test("the LNB reports its noise temperature referred through its gain", () => {
    const [out] = run(new Lnb({ ...quiet, nfDb: 1 }), 11.95e9, -80);
    const expected = 10 ** 5.5 * 290 * (10 ** 0.1 - 1);
    assert.ok(Math.abs(out.meta.noiseTemp / expected - 1) < 0.05, `${out.meta.noiseTemp / expected}`);
});
test("the BUC takes L band to Ku band and compresses at its saturated power", () => {
    const [low] = run(new Buc(quiet), 1.2e9, -40);
    assert.ok(Math.abs(low.meta.fc - 14.25e9) < 1);
    assert.ok(Math.abs(dbm(low) - 15) < 0.5, `${dbm(low)}`);
    const [high] = run(new Buc({ ...quiet, psatDbm: 36 }), 1.2e9, 0);
    assert.ok(dbm(high) < 36.1 && dbm(high) > 34, `${dbm(high)}`);
});
test("the BUC's spectrum path agrees with its samples on frequency", () => {
    const src = new ToneSource({ Fs: 1e6, fc: 1.2e9, offset: 0, powerDbm: -40 });
    const buc = new Buc(quiet), psd = buc.psd([src.psd([], 256)], 256);
    assert.equal(psd.length, 1);
    assert.ok(Math.abs(psd[0].meta.fc - 14.25e9) < 1);
});
