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
const quiet = { phaseNoise: false, seed: 1, reference: "internal", loLeakDbm: -200 };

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

for (const [Unit, fc, loHz] of [[Lnb, 11.95e9, 10.75e9], [Buc, 1.2e9, 13.05e9]]) {
    const leaky = { ...quiet, loLeakDbm: -30 };
    const find = (bands) => bands.filter(b => b.meta.label === "LO leak");
    test(`the ${Unit.name} leaks its LO at the level set, beside the wanted signal`, () => {
        const out = run(new Unit(leaky), fc, -80), [leak] = find(out);
        assert.equal(out.length, 2);
        assert.notEqual(out[0].meta.label, "LO leak");
        assert.equal(leak.meta.fc, loHz);
        assert.deepEqual(leak.meta.carriers, []);
        assert.ok(Math.abs(dbm(leak) - -30) < 0.01, `${dbm(leak)}`);
    });
    test(`the ${Unit.name}'s spectrum path has the same leak`, () => {
        const src = new ToneSource({ Fs: 1e6, fc, offset: 0, powerDbm: -80 });
        const [leak] = find(new Unit(leaky).psd([src.psd([], 256)], 256));
        assert.equal(leak.meta.fc, loHz);
        const p = leak.signal.reduce((a, v) => a + v, 0) * leak.meta.Fs / 256;
        assert.ok(Math.abs(10 * Math.log10(p) + 30 - -30) < 0.01, `${10 * Math.log10(p) + 30}`);
    });
    test(`the ${Unit.name} leaks nothing when set to none or while muted`, () => {
        assert.equal(find(run(new Unit(quiet), fc, -80)).length, 0);
        assert.equal(find(run(new Unit({ ...leaky, reference: "unconnected", onLoss: "mute" }), fc, -80)).length, 0);
    });
    test(`the ${Unit.name}'s leak does not depend on how the input is cut`, () => {
        const samples = (sizes) => {
            const unit = new Unit({ ...leaky, phaseNoise: true }), src = new ToneSource({ Fs: 1e6, fc, offset: 0, powerDbm: -80 });
            return sizes.flatMap(n => [...find(unit.process([src.process([], n)]))[0].data.data]);
        };
        const whole = samples([8192]), cut = samples([1000, 3000, 4192]);
        assert.ok(whole.every((v, i) => Math.abs(v - cut[i]) < 1e-7));
    });
}
test("a BUC leaks its LO as it comes, an LNB only when asked to", () => {
    const leaks = (Unit, fc) => run(new Unit({ seed: 1, reference: "internal" }), fc, -80).filter(b => b.meta.label === "LO leak").length;
    assert.equal(leaks(Buc, 1.2e9), 1);
    assert.equal(leaks(Lnb, 11.95e9), 0);
});
