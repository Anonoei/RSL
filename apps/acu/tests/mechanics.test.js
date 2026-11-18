// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { Acu, close } from "./helpers.js";

const spec = { fastDegS: 2, slowDegS: 0.2, accelDegS2: 4, backlashDeg: 0.1, encoderDeg: 0.01, minDeg: -10, maxDeg: 10, minPulseS: 0.1 };
const run = (a, s, dt = 0.01) => { for (let t = 0; t < s - 1e-9; t += dt) a.step(dt); };

test("a move ends on the encoder target within the speed and acceleration limits", () => {
    const a = new Acu.Axis(spec, 0);
    a.moveTo(5);
    let top = 0, last = 0;
    for (let i = 0; i < 600; i++) {
        a.step(0.01);
        assert.ok(Math.abs(a.velocity - last) <= spec.accelDegS2 * 0.01 + 1e-9);
        last = a.velocity; top = Math.max(top, a.velocity);
        assert.ok(a.motor <= 5 + 1e-6, "no overshoot");
    }
    close(assert, a.encoder, 5, 1e-9);
    close(assert, top, spec.fastDegS, 1e-9);
    assert.equal(a.moving, false);
});

test("backlash: the load trails the motor on the side it came from, and the encoder cannot see it", () => {
    const a = new Acu.Axis(spec, 0);
    a.moveTo(1); run(a, 3);
    close(assert, a.load, 1 - 0.05, 1e-9);
    a.moveTo(2); run(a, 3); a.moveTo(1); run(a, 3);
    close(assert, a.encoder, 1, 1e-9);
    close(assert, a.load, 1 + 0.05, 1e-9);
    // a reversal smaller than the backlash moves the encoder but not the antenna
    const before = a.load;
    a.moveTo(1.08); run(a, 1);
    close(assert, a.load, before, 1e-9);
});

test("jogs have a minimum pulse, coast to a stop and respect the limits", () => {
    const a = new Acu.Axis(spec, 0);
    a.jog(1, "slow"); a.step(0.01); a.stop(); run(a, 1);
    assert.ok(a.motor > 0.015, "a tap still produces the minimum pulse");
    a.jog(1, "fast"); run(a, 1);
    const at = a.motor; a.stop(); run(a, 2);
    close(assert, a.motor - at, spec.fastDegS ** 2 / (2 * spec.accelDegS2), 0.03, "coast distance");
    a.jog(1, "fast"); run(a, 20);
    assert.equal(a.motor, 10);
    assert.equal(a.atLimit, true);
});

test("installation errors and wind move the beam but not the encoders", () => {
    const sim = new Acu.Simulator({ seed: 4 });
    const enc = sim.pedestal.encoders(), truth = sim.pedestal.truth();
    assert.ok(Math.abs(truth.az - enc.az) > 0.2 && Math.abs(truth.pol - enc.pol) > 4);
    sim.pedestal.wind = 3;
    sim.step(5);
    assert.deepEqual(sim.pedestal.encoders(), enc);
    assert.notEqual(sim.pedestal.truth().el, truth.el);
});
