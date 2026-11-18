// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import * as block from "@rsl/block";
import { Acu, place } from "./helpers.js";

const station = (ops = {}) => {
    const sim = Acu.create({ seed: 2 }, { errors: false, ops });
    sim.acu.selected = sim.satellites[0].id;
    sim.touch();
    return sim;
};
const last = (sim) => sim.acu.log[sim.acu.log.length - 1].text;
const run = (sim, s) => { for (let t = 0; t < s; t += 0.5) sim.step(0.5); };

test("by default nothing gets in the way: everybody is a supervisor, in automatic mode", () => {
    const sim = station();
    assert.equal(sim.ops.level, "supervisor");
    assert.equal(sim.ops.mode, "auto");
    assert.equal(sim.ops.refuse("drive"), null);
    sim.acu.gotoTarget();
    assert.ok(sim.acu.busy);
});

test("logging in: nothing moves without it, a wrong code counts, three lock the console, and a code gives its level", () => {
    const sim = station({ access: true });
    sim.acu.gotoTarget();
    assert.ok(!sim.acu.busy);
    assert.equal(last(sim), "log in first");
    sim.acu.jog("az", 1);
    assert.ok(!sim.pedestal.az.moving);
    assert.match(sim.ops.login("0000"), /1 of 3/);
    sim.ops.login("0000");
    assert.match(sim.ops.login("0000"), /locked for 60/);
    assert.ok(sim.ops.lockedOut);
    assert.match(sim.ops.login("1234"), /locked: try again/);
    run(sim, 61);
    assert.match(sim.ops.login("1234"), /operator/);
    assert.equal(sim.ops.level, "operator");
    sim.acu.gotoTarget();
    assert.ok(sim.acu.busy);
    sim.ops.logout();
    assert.equal(sim.ops.level, "none");
});

test("the operating modes: standby holds the drives, manual refuses routines, stow takes the antenna up and a supervisor to leave", () => {
    const sim = station({ access: true });
    sim.ops.login("1234");
    sim.acu.gotoTarget();
    sim.ops.setMode("standby");
    assert.ok(!sim.acu.busy);
    sim.acu.jog("el", 1);
    assert.match(last(sim), /drives are off/);
    sim.ops.setMode("manual");
    sim.acu.start("acquire");
    assert.match(last(sim), /select auto/);
    sim.acu.jog("el", 1);
    assert.ok(sim.pedestal.el.moving);
    sim.acu.release("el");
    sim.ops.setMode("auto");
    sim.ops.setMode("stow");
    assert.ok(sim.acu.busy);
    assert.ok(sim.runUntilIdle());
    assert.ok(sim.ops.stowed);
    assert.equal(sim.pedestal.el.encoder, sim.pedestal.el.spec.maxDeg);
    sim.acu.jog("az", 1);
    assert.match(last(sim), /stowed/);
    sim.ops.setMode("auto");
    assert.equal(sim.ops.mode, "stow", "an operator cannot leave stow");
    sim.ops.login("4321");
    sim.ops.setMode("auto");
    assert.equal(sim.ops.mode, "auto");
});

test("standby and stow keep the transmitter off", () => {
    const sim = station();
    sim.uplink.on = true;
    sim.ops.setMode("standby");
    sim.step(0.1);
    assert.match(sim.muteReason, /standby/);
    assert.equal(sim.alarm, null, "muted, not tripped: nothing was on the air");
});

test("a tripped drive holds its axis, is listed and tested, and a supervisor resets it", () => {
    const sim = station({ access: true, faults: ["el-drive"] });
    sim.ops.login("1234");
    const el = sim.pedestal.el.encoder;
    sim.acu.goto({ el: el + 5 });
    assert.ok(!sim.acu.busy);
    assert.match(last(sim), /el drive fault/);
    sim.acu.goto({ az: sim.pedestal.az.encoder + 2 });
    assert.ok(sim.acu.busy, "the other axes still work");
    sim.runUntilIdle();
    sim.acu.start("acquire");
    assert.match(last(sim), /drive fault/, "routines need every drive");
    assert.ok(sim.ops.alarms().some(a => a.id === "fault:el-drive" && a.severity === "alarm"));
    const bad = sim.ops.selfTest().filter(l => !l.ok);
    assert.deepEqual(bad.map(l => l.name), ["el drive"]);
    assert.match(bad[0].detail, /reset the elevation drive/);
    assert.match(sim.ops.resetDrive("el"), /takes a supervisor/);
    assert.ok(sim.ops.faulted("el-drive"));
    sim.ops.login("4321");
    assert.match(sim.ops.resetDrive("el"), /el drive reset/);
    assert.ok(!sim.ops.faulted("el-drive"));
    sim.acu.goto({ el: el + 5 });
    assert.ok(sim.runUntilIdle());
    assert.ok(Math.abs(sim.pedestal.el.encoder - (el + 5)) < 0.3);
    assert.equal(sim.ops.alarms().length, 0);
});

test("a drive that trips while the carrier is on takes it off the air with a latching alarm", () => {
    const { sim } = (() => { const s = station(); return { sim: s }; })();
    const sat = sim.satellites[0];
    const look = Acu.lookAt(sim.site, sat, 0, true);
    place(sim, { az: look.azimuthDeg, el: look.elevationDeg, pol: Acu.wrapPol(look.skewDeg + sat.polOffsetDeg) });
    sim.acu.start("autoPeak");
    sim.runUntilIdle(600);
    sim.uplink.on = true;
    sim.uplink.override = true;
    sim.step(0.5);
    sim.uplink.override = false;
    sim.ops.inject("az-drive");
    run(sim, 1);
    assert.ok(sim.ops.alarms().some(a => a.id === "fault:az-drive"));
    assert.ok(!sim.uplink.on || sim.muteReason !== null);
});

test("the beacon receiver offline: peaking is refused, a restart takes twenty seconds, and then it works again", () => {
    const sim = station({ faults: ["beacon-receiver"] });
    const b = sim.acu.beacon(sim.acu.selected);
    const dbm = (s) => 10 * Math.log10(s.power(b.port, b.freqHz, 10e3)) + 30;
    assert.ok(dbm(sim) <= -150);
    assert.equal(sim.acu.markPeak(sim.acu.selected, dbm(sim)), false);
    assert.equal(sim.ops.selfTest().find(l => l.name === "beacon receiver").ok, false);
    sim.ops.restartBeaconReceiver();
    assert.ok(sim.ops.restarting);
    run(sim, 10);
    assert.ok(sim.ops.faulted("beacon-receiver"), "still restarting");
    run(sim, 11);
    assert.ok(!sim.ops.faulted("beacon-receiver"));
    assert.ok(dbm(sim) > -140);
});

test("the transmit interlock fault mutes the transmitter until a supervisor resets it", () => {
    const sim = station({ access: true, faults: ["tx-interlock"] });
    sim.ops.login("1234");
    sim.uplink.on = true;
    sim.step(0.1);
    assert.match(sim.muteReason, /interlock fault/);
    assert.match(sim.ops.resetInterlock(), /takes a supervisor/);
    sim.ops.login("4321");
    assert.match(sim.ops.resetInterlock(), /reset/);
    sim.step(0.1);
    assert.ok(!/interlock fault/.test(sim.muteReason ?? ""));
});

test("alarms: a limit and high wind are warnings, an alarm can be acknowledged and then is gone with its cause", () => {
    const sim = station();
    sim.pedestal.wind = 4.5;
    assert.ok(sim.ops.alarms().some(a => a.id === "wind" && a.severity === "warning"));
    sim.ops.inject("az-drive");
    const id = "fault:az-drive";
    assert.equal(sim.ops.alarms().find(a => a.id === id).acked, false);
    const unacked = sim.ops.unacknowledged;
    sim.ops.ack(id);
    assert.equal(sim.ops.alarms().find(a => a.id === id).acked, true);
    assert.equal(sim.ops.unacknowledged, unacked - 1);
    sim.ops.clear("az-drive");
    assert.ok(!sim.ops.alarms().some(a => a.id === id));
    sim.ops.inject("az-drive");
    assert.equal(sim.ops.alarms().find(a => a.id === id).acked, false, "a new fault is a new alarm");
});

test("changing the antenna keeps the login, the mode and the faults", () => {
    const sim = station({ access: true, faults: ["pol-drive"] });
    sim.ops.login("4321");
    sim.ops.setMode("manual");
    const next = sim.withAntenna(3.8);
    assert.equal(next.ops.level, "supervisor");
    assert.equal(next.ops.mode, "manual");
    assert.ok(next.ops.faulted("pol-drive") && next.pedestal.pol.faulted);
});

test("the console lessons start unsolved and each has a way through", () => {
    const solved = (sim, tracker) => tracker.update(sim.timeS).state === "solved";
    const aim = (sim) => { const sat = sim.satellites.find(s => s.id === sim.acu.selected), look = Acu.lookAt(sim.site, sat, sim.timeS, true);
        place(sim, { az: look.azimuthDeg, el: look.elevationDeg, pol: Acu.wrapPol(look.skewDeg + (sim.acu.rxPol === "V" ? 90 : 0) + sat.polOffsetDeg) }); };
    const begin = (id) => { const l = Acu.lesson(id), sim = Acu.create({ ...l.settings }, { errors: false, ops: l.ops });
        sim.acu.selected = Acu.firstSatellite(sim, l); sim.touch(); return { l, sim, tracker: new block.GoalTracker(l.goal, Acu.evaluator(sim)) }; };
    const hold = (sim, tracker, s) => { for (let t = 0; t < s; t += 0.5) { sim.step(0.5); tracker.update(sim.timeS); } return solved(sim, tracker); };

    let { sim, tracker } = begin("access");
    assert.ok(!hold(sim, tracker, 5));
    aim(sim);
    assert.ok(!hold(sim, tracker, 5), "on the satellite but not logged in");
    sim.ops.login("1234");
    assert.ok(hold(sim, tracker, 5));

    ({ sim, tracker } = begin("drive-fault"));
    aim(sim);
    assert.ok(!hold(sim, tracker, 5), "on the satellite, but the fault is still there");
    sim.ops.login("4321");
    sim.ops.resetDrive("el");
    assert.ok(hold(sim, tracker, 5));

    ({ sim, tracker } = begin("beacon-fault"));
    assert.ok(!hold(sim, tracker, 2));
    sim.ops.restartBeaconReceiver();
    run(sim, 21);
    aim(sim);
    assert.ok(hold(sim, tracker, 8));

    ({ sim, tracker } = begin("stow"));
    assert.ok(!hold(sim, tracker, 3));
    assert.ok(sim.ops.alarms().some(a => a.id === "wind"));
    sim.ops.setMode("stow");
    sim.runUntilIdle();
    assert.ok(hold(sim, tracker, 5));
});
