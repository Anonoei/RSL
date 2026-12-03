// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import * as block from "@rsl/block";
import { Acu, place } from "./helpers.js";

/** a lesson's station, with its first satellite selected and an exactly aimed mount for the checks that need one */
function start(id, options = {}) {
    const l = Acu.lesson(id), sim = Acu.create({ ...l.settings, ...options }, { errors: false, ops: l.ops });
    sim.acu.selected = Acu.firstSatellite(sim, l);
    sim.touch();
    return { l, sim, tracker: l.goal && new block.GoalTracker(l.goal, Acu.evaluator(sim)) };
}
const aimAt = (sim) => {
    const sat = sim.satellites.find((s) => s.id === sim.acu.selected), look = Acu.lookAt(sim.site, sat, sim.timeS, true);
    place(sim, { az: look.azimuthDeg, el: look.elevationDeg, pol: Acu.wrapPol(look.skewDeg + (sim.acu.rxPol === "V" ? 90 : 0) + sat.polOffsetDeg) });
};
/** runs for `seconds`, checking the goal twice a second as the page does */
const hold = (sim, tracker, seconds) => {
    let last = tracker.update(sim.timeS);
    for (let t = 0; t < seconds - 1e-9; t += 0.5) { sim.step(Math.min(0.5, seconds - t)); last = tracker.update(sim.timeS); }
    return last;
};

test("every lesson names only settings and panels that exist, and has a goal that starts unsolved", () => {
    const known = new Set([...Acu.CONTROLS.map((c) => c.id), ...Acu.PANELS]);
    for (const l of Acu.LESSONS) {
        assert.ok(Acu.STEPS.includes(l.tab), `${l.id}: unknown step '${l.tab}'`);
        for (const id of [...(l.lock ?? []), ...(l.highlight ?? [])]) assert.ok(known.has(id), `${l.id}: unknown '${id}'`);
        for (const id of Object.keys(l.settings ?? {})) assert.ok(Acu.CONTROLS.some((c) => c.id === id), `${l.id}: unknown setting '${id}'`);
        if (!l.goal) continue;
        const { sim, tracker } = start(l.id);
        assert.equal(tracker.update(sim.timeS).state, "unsolved", `${l.id} starts solved`);
    }
});

test("settings fall back to the defaults and the station follows them", () => {
    const v = Acu.valuesFor({ band: "C", rain: 3 });
    assert.deepEqual([v.band, v.rain, v.seed, v.dish], ["C", 3, 1, 2.4]);
    const sim = Acu.create({ band: "C", rain: 3, wind: 2, site: "Germany", dish: 3.8, seed: 5 });
    assert.equal(sim.band.name, "C");
    assert.equal(sim.rainDb, 3);
    assert.equal(sim.pedestal.wind, 2);
    assert.equal(sim.site.name, "Germany");
    assert.equal(sim.pkg.diameterM, 3.8);
});

test("a lesson can ask for a linear satellite", () => {
    const sim = Acu.create({ seed: 4 });
    const id = Acu.firstSatellite(sim, { select: "linear" });
    assert.equal(sim.satellites.find((s) => s.id === id).polarization, "linear");
});

test("find the satellite: solved once the beam is on it and has stayed there", () => {
    const { sim, tracker } = start("find");
    aimAt(sim);
    assert.equal(hold(sim, tracker, 1).state, "checking");
    assert.equal(hold(sim, tracker, 3).state, "solved");
    place(sim, { az: sim.pedestal.az.load + 5 });
    assert.equal(hold(sim, tracker, 0.1).state, "unsolved");
});

test("peak the antenna: acquiring and then peaking solves it", () => {
    const { sim, tracker } = start("peak");
    for (const routine of ["acquire", "autoPeak"]) {
        sim.acu.start(routine);
        assert.ok(sim.runUntilIdle(7200), `${routine} finishes`);
    }
    assert.equal(hold(sim, tracker, 6).state, "solved");
});

test("optimize the polarization: aligned within a degree solves it, 5 degrees off does not", () => {
    const { sim, tracker } = start("polarization");
    aimAt(sim);
    assert.equal(hold(sim, tracker, 6).state, "solved");
    place(sim, { pol: sim.pedestal.pol.load + 5 });
    assert.equal(hold(sim, tracker, 0.1).state, "unsolved");
});

/** the uplink lesson, peaked, with the assigned carrier set up and the transmitter on */
function assigned() {
    const { l, sim, tracker } = start("uplink");
    aimAt(sim);
    const b = sim.acu.beacon(sim.acu.selected);
    assert.ok(sim.acu.markPeak(sim.acu.selected, 10 * Math.log10(sim.power(b.port, b.freqHz, 10e3)) + 30));
    const want = Acu.assignment(sim, l.goal.conditions[0]);
    sim.setCarrier(0, { mode: "carrier", freqHz: want.freqHz, symbolRate: want.symbolRate, powerW: want.powerW });
    sim.uplink.on = true;
    sim.step(0.1);
    return { l, sim, tracker, want };
}

test("bring up a clean carrier: the assignment is on the lesson's satellite, clean, and solves it", () => {
    const { l, sim, tracker, want } = assigned();
    assert.equal(want.satId, Acu.firstSatellite(sim, l));
    assert.equal(want.symbolRate, 1e6);
    assert.equal(want.powerW, l.goal.conditions[0].powerW);
    assert.ok(sim.satellites.find((s) => s.id === want.satId).transponders.some((t) => t.id === want.tpId));
    assert.ok(Math.abs(want.freqHz - new Acu.Simulator({ seed: 1 }).uplink.carriers[0].freqHz) > 50e3, "the default carrier is already there");
    assert.equal(sim.muteReason, null);
    assert.deepEqual(sim.noc().violations, []);
    assert.equal(hold(sim, tracker, 5).state, "checking");
    assert.equal(hold(sim, tracker, 6).state, "solved");
});

for (const [name, spoil] of [
    ["200 kHz off", (sim, w) => sim.setCarrier(0, { freqHz: w.freqHz + 200e3 })],
    ["the wrong symbol rate", (sim) => sim.setCarrier(0, { symbolRate: 2e6 })],
    ["1 dB too strong", (sim, w) => sim.setCarrier(0, { powerW: w.powerW * 1.26 })],
    ["an unmodulated carrier", (sim) => sim.setCarrier(0, { mode: "cw" })],
    ["a second carrier", (sim, w) => sim.uplink.carriers.push({ ...sim.uplink.carriers[0], freqHz: w.freqHz + 2e6, powerW: 0.01 })],
    ["the override", (sim) => { sim.uplink.override = true; }],
    ["another satellite", (sim) => {
        sim.acu.selected = sim.satellites[1].id;
        sim.resetAlarm();
        aimAt(sim);
        const b = sim.acu.beacon(sim.acu.selected);
        sim.acu.markPeak(sim.acu.selected, 10 * Math.log10(sim.power(b.port, b.freqHz, 10e3)) + 30);
    }],
]) {
    test(`bring up a clean carrier: ${name} does not solve it`, () => {
        const { sim, tracker, want } = assigned();
        spoil(sim, want);
        sim.setCarrier(0, { on: true });
        sim.uplink.on = true;
        assert.notEqual(hold(sim, tracker, 40).state, "solved");
    });
}

test("bring up a clean carrier: peaking and pressing Transmit on the default carrier is not enough", () => {
    const { sim, tracker } = start("uplink");
    aimAt(sim);
    const b = sim.acu.beacon(sim.acu.selected);
    sim.acu.markPeak(sim.acu.selected, 10 * Math.log10(sim.power(b.port, b.freqHz, 10e3)) + 30);
    sim.uplink.on = true;
    assert.equal(hold(sim, tracker, 40).state, "unsolved");
});
