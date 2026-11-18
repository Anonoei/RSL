// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { Acu, close, place, aimed } from "./helpers.js";

const db = (x) => 10 * Math.log10(x);

function station(options = {}) {
    const s = aimed({ diameterM: 2.4, ...options });
    const tp = s.sat.transponders.find((t) => t.pol === "H" && t.carriers.length > 1);
    Object.assign(s.sim.uplink, { on: true, override: true });
    Object.assign(s.sim.uplink.carriers[0], { freqHz: Acu.clearSlot(tp).freqHz, powerW: 5 });
    const go = () => { s.sim.step(0.05); return s.sim.received().components.find((c) => c.kind === "uplink" && c.tpId === tp.id); };
    return { ...s, tp, go };
}

test("the saturation curve inverts", () => {
    for (const out of [0.01, 0.3, 0.7, 1]) { const x2 = Acu.driveFor(out); close(assert, x2 * Acu.gainAt(x2), out, 1e-9); }
    close(assert, Acu.gainAt(0), 4, 1e-12);
    assert.ok(4 * Acu.gainAt(4) < 1, "overdrive lowers the output");
});

test("the uplink loops back at the translated frequency on the orthogonal pair of polarizations", () => {
    const s = station(), c = s.go();
    close(assert, c.freqHz, s.sim.uplink.carriers[0].freqHz - Acu.KU.translationHz, 1);
    assert.equal(c.pol, "H");
    const noc = s.sim.noc();
    assert.equal(noc.carriers[0].transponder.id, s.tp.id);
    assert.ok(noc.carriers[0].xpdDb > 30, `XPD ${noc.carriers[0].xpdDb}`);
    assert.deepEqual(noc.violations, []);
});

test("one feed angle optimizes both the downlink and the uplink", () => {
    for (const diameterM of [1.8, 4.5]) {
        const s = station({ diameterM });
        const best = (f) => {
            let top = [-Infinity, 0];
            for (let d = -20; d <= 20; d += 0.25) { place(s.sim, { pol: s.aim.pol + d }); const v = f(); if (v > top[0]) top = [v, d]; }
            return top[1];
        };
        const beacon = () => { const b = s.sim.acu.beacon(s.sat.id); return s.sim.power(b.port, b.freqHz, 1e3); };
        const xpd = () => s.sim.noc().carriers[0].xpdDb;
        s.sim.step(0.05);
        close(assert, best(beacon), 0, 0.25, "downlink");
        close(assert, best(xpd), 0, 0.25, "uplink");
    }
});

test("misaligned polarization shows up at the NOC as poor isolation", () => {
    const s = station();
    place(s.sim, { pol: s.aim.pol + 8 });
    s.sim.step(0.05);
    const noc = s.sim.noc();
    close(assert, noc.carriers[0].xpdDb, -20 * Math.log10(Math.tan(8 * Math.PI / 180)), 1.5);
    assert.ok(noc.violations.some((v) => v.includes("cross-pol")));
    assert.ok(s.sim.acu.log.some((l) => l.text.startsWith("NOC:")));
});

test("overdriving saturates the transponder and compresses the other carriers", () => {
    const s = station({ diameterM: 6.3 });
    const other = () => s.sim.received().components.find((c) => c.tpId === s.tp.id && c.kind === "carrier").x;
    s.sim.uplink.carriers[0].powerW = 0.001;
    s.go();
    const quiet = other(), low = s.go().x;
    s.sim.uplink.carriers[0].powerW = 0.002; s.sim.touch();
    close(assert, db(s.go().x / low), 3, 0.1, "linear region");
    s.sim.uplink.carriers[0].powerW = 125; s.sim.touch(); s.go();
    assert.ok(db(other() / quiet) < -2);
    assert.ok(s.sim.noc().violations.some((v) => v.includes("overdriving")));
});

test("transmitting on top of a carrier is a violation", () => {
    const s = station(), c = s.tp.carriers.find((c) => !c.burst && !c.drift);
    s.sim.uplink.carriers[0].freqHz = s.tp.uplinkHz + c.offsetHz;
    s.go();
    assert.ok(s.sim.noc().violations.some((v) => v.includes(`on top of carrier ${c.id}`)));
});

test("power toward the neighboring satellite falls as the dish moves away from it", () => {
    const s = station({ diameterM: 1.2 });
    const neighbor = s.sim.satellites.find((o) => o !== s.sat && Math.abs(Acu.wrap180(o.lonDeg - s.sat.lonDeg)) === 2)
        ?? s.sim.satellites[1];
    const toward = (sim) => {
        const ctx = { site: sim.site, band: sim.band, pkg: sim.pkg, reflector: Acu.reflectorOf(sim.pkg), satellites: sim.satellites,
            timeS: 0, rainDb: 0, pointing: sim.pedestal.truth(), rxPol: sim.acu.rxPol };
        const e = Acu.eirpToward(ctx, neighbor, s.sim.uplink.carriers[0].freqHz, 1);
        return Math.max(e.H, e.V);
    };
    const peaked = toward(s.sim), look = Acu.lookAt(s.sim.site, neighbor, 0, true);
    place(s.sim, { az: look.azimuthDeg, el: look.elevationDeg });
    assert.ok(toward(s.sim) - peaked > 10);
});

/** peaked on the beacon, and transmitting */
function radiating(options = {}) {
    const s = aimed({ diameterM: 2.4, ...options });
    mark(s.sim);
    Object.assign(s.sim.uplink.carriers[0], { freqHz: Acu.clearSlot(s.sat.transponders[0]).freqHz, powerW: 0.5 });
    s.sim.uplink.on = true;
    s.sim.step(0.1);
    assert.equal(s.sim.muteReason, null);
    assert.equal(s.sim.alarm, null);
    return s;
}
function mark(sim) {
    const id = sim.acu.selected, b = sim.acu.beacon(id);
    assert.ok(sim.acu.markPeak(id, db(sim.power(b.port, b.freqHz, 10e3)) + 30));
}
const onAir = (sim) => sim.received().components.some((c) => c.kind === "uplink");

/** tripped, latched through the cause going away, and radiating again only after a reset and the switch */
function latched(sim, reason, restore) {
    assert.match(sim.alarm ?? "", reason);
    assert.equal(sim.uplink.on, false);
    assert.match(sim.muteReason, /^inhibited: /);
    assert.equal(onAir(sim), false);
    assert.ok(sim.acu.log.some((l) => l.text.startsWith("ALARM: transmitter inhibited: ")));
    restore();
    sim.uplink.on = true;
    sim.step(0.1);
    assert.match(sim.muteReason, /^inhibited: /, "latched");
    sim.resetAlarm();
    assert.equal(sim.alarm, null);
    assert.equal(sim.uplink.on, false);
    sim.uplink.on = true;
    sim.step(0.1);
    assert.equal(sim.muteReason, null, "radiating after the reset");
}

test("muted, without an alarm, until the antenna is peaked on the selected satellite", () => {
    const { sim } = aimed();
    sim.uplink.on = true;
    sim.step(0.1);
    assert.match(sim.muteReason, /peak/);
    assert.equal(onAir(sim), false);
    assert.equal(sim.alarm, null);
    mark(sim);
    sim.step(0.1);
    assert.equal(sim.muteReason, null);
});

test("muted, without an alarm, while a peaking routine runs", () => {
    const sim = new Acu.Simulator({ seed: 2, diameterM: 2.4 });
    sim.acu.selected = sim.satellites[1].id;
    sim.uplink.on = true;
    sim.acu.start("acquire");
    while (sim.acu.busy) { sim.step(0.5); assert.ok(!sim.acu.busy || sim.muteReason !== null); }
    sim.step(0.1);
    assert.equal(sim.alarm, null);
    assert.equal(sim.muteReason, null);
});

test("a beacon drop latches the inhibit", () => {
    const { sim } = radiating();
    sim.rainDb = 8; sim.touch(); sim.step(0.1);
    latched(sim, /beacon/, () => { sim.rainDb = 0; sim.touch(); });
});

for (const [name, axis, by, reason] of [["pointing", "el", 2, /pointing/], ["polarization", "pol", 5, /polarization/]]) {
    test(`${name} away from the tracked position latches the inhibit`, () => {
        const { sim, aim } = radiating();
        // the mount moves without any command: encoders and load together
        place(sim, { [axis]: aim[axis] + by }); sim.step(0.1);
        latched(sim, reason, () => place(sim, { [axis]: aim[axis] }));
    });
}

for (const [name, command] of [["jog", (a) => a.jog("el", 1, "slow")], ["go to", (a) => a.goto({ el: 30 })],
    ["step-track", (a) => a.start("stepTrack")]]) {
    test(`manual drive (${name}) latches the inhibit at once`, () => {
        const { sim, aim } = radiating();
        command(sim.acu);
        latched(sim, /manual drive/, () => { sim.acu.abort(); sim.step(3); place(sim, aim); });
    });
}

test("selecting another satellite latches the inhibit; selecting the same one does nothing", () => {
    const { sim, sat } = radiating();
    sim.acu.selected = sat.id;
    sim.step(0.1);
    assert.equal(sim.muteReason, null);
    sim.acu.selected = sim.satellites[1].id;
    latched(sim, /satellite changed/, () => { sim.acu.selected = sat.id; });
});

test("changing a carrier's frequency, power, mode or symbol rate drops it until enabled again", () => {
    for (const change of [{ freqHz: 14.1e9 }, { powerW: 1 }, { mode: "carrier" }, { symbolRate: 2e6 }]) {
        const { sim } = radiating(), key = Object.keys(change)[0];
        sim.setCarrier(0, { [key]: sim.uplink.carriers[0][key] });
        assert.equal(sim.uplink.carriers[0].on, true, `${key} unchanged`);
        sim.setCarrier(0, change);
        assert.equal(sim.uplink.carriers[0].on, false, key);
        assert.equal(sim.uplink.carriers[0][key], change[key]);
        sim.step(0.1);
        assert.equal(onAir(sim), false, key);
        assert.equal(sim.alarm, null);
        sim.setCarrier(0, { on: true });
        sim.step(0.1);
        assert.equal(onAir(sim), true, key);
    }
});

test("with the transmitter off, a carrier can be set up without being dropped", () => {
    const { sim } = aimed();
    sim.setCarrier(0, { powerW: 1 });
    assert.deepEqual([sim.uplink.carriers[0].on, sim.uplink.carriers[0].powerW], [true, 1]);
});

test("override radiates and never latches", () => {
    const { sim } = radiating();
    sim.uplink.override = true;
    sim.acu.jog("el", 1, "slow");
    sim.step(5);
    sim.acu.selected = sim.satellites[1].id;
    sim.step(0.1);
    assert.deepEqual([sim.muteReason, sim.alarm, sim.uplink.on], [null, null, true]);
});

test("a new antenna starts with the transmitter off and no alarm", () => {
    const { sim } = radiating();
    sim.acu.jog("el", 1, "slow");
    assert.ok(sim.alarm);
    const next = sim.withAntenna(3.8);
    next.step(0.1);
    assert.deepEqual([next.alarm, next.uplink.on, next.muteReason], [null, false, "transmitter off"]);
});

for (const diameterM of [1.2, 2.4, 6.3]) {
    test(`${diameterM} m: program-track corrections and re-peaks do not mute`, () => {
        let sim, sat;
        for (let seed = 1; !sat; seed++) {
            sim = new Acu.Simulator({ seed, diameterM });
            sat = sim.satellites.find((s) => s.inclinationDeg > 1);
        }
        sim.acu.selected = sat.id;
        for (const routine of ["acquire", "autoPeak"]) { sim.acu.start(routine); assert.ok(sim.runUntilIdle(4000)); }
        sim.uplink.carriers[0].powerW = 0.1;
        sim.uplink.on = true;
        sim.acu.start("programTrack");
        for (let i = 0; i < 1440; i++) {
            sim.step(10);
            assert.equal(sim.alarm, null, `at ${i * 10} s`);
            assert.equal(sim.muteReason, null, `at ${i * 10} s`);
            assert.ok(sim.acu.trackingError().polDeg < 2);
        }
    });
}

test("the default carrier starts in a clear slot of the selected satellite", () => {
    for (const seed of [1, 2, 3]) for (const band of ["Ku", "C"]) {
        const sim = new Acu.Simulator({ seed, band });
        for (const sat of sim.satellites) {
            sim.acu.selected = sat.id;
            const f = sim.uplink.carriers[0].freqHz;
            const tp = sat.transponders.find((t) => t.pol === sim.acu.rxPol && Math.abs(f - t.uplinkHz) < t.bandwidthHz / 2);
            assert.ok(tp, `${seed} ${band} ${sat.id}: no transponder at ${f}`);
            for (const c of tp.carriers) assert.ok(Math.abs(f - tp.uplinkHz - c.offsetHz) >= Acu.reachHz(c) + 500, `${seed} ${band} ${sat.id}: on ${c.id}`);
        }
    }
});

test("a carrier set by hand stays put; reselecting never moves it", () => {
    const sim = new Acu.Simulator({ seed: 2 });
    sim.acu.selected = sim.satellites[1].id;
    const slot = sim.uplink.carriers[0].freqHz;
    sim.acu.selected = sim.satellites[1].id;
    assert.equal(sim.uplink.carriers[0].freqHz, slot);
    sim.setCarrier(0, { freqHz: 14.1e9 });
    sim.acu.selected = sim.satellites[2].id;
    assert.equal(sim.uplink.carriers[0].freqHz, 14.1e9);
    assert.equal(sim.withAntenna(3.8).uplink.carriers[0].freqHz, 14.1e9);
});

test("the default carrier does not move while the transmitter is switched on", () => {
    const fresh = new Acu.Simulator({ seed: 2 });
    fresh.acu.selected = fresh.satellites[0].id;
    fresh.uplink.on = true;
    const f = fresh.uplink.carriers[0].freqHz;
    fresh.acu.selected = fresh.satellites[1].id;
    assert.equal(fresh.uplink.carriers[0].freqHz, f);
});

for (const [band, from, to] of [["C", "R", "L"], ["Ku", "H", "V"]]) {
    test(`switching the receive polarization (${from} to ${to}) on air latches the inhibit`, () => {
        let sim, sat;
        for (let seed = 1; !sat; seed++) {
            sim = new Acu.Simulator({ seed, band, errors: false });
            sat = sim.satellites.find((s) => s.polarization === (from === "R" ? "circular" : "linear"));
        }
        sim.acu.selected = sat.id;
        sim.acu.rxPol = from;
        const look = Acu.lookAt(sim.site, sat, 0, true);
        place(sim, { az: sim.acu.azEncoderFor(look.azimuthDeg), el: look.elevationDeg,
            pol: from === "R" ? 0 : Acu.wrapPol(look.skewDeg + sat.polOffsetDeg) });
        mark(sim);
        sim.uplink.on = true;
        sim.step(0.1);
        assert.equal(sim.muteReason, null);
        sim.acu.rxPol = to;
        sim.touch();
        sim.step(0.1);
        assert.match(sim.alarm ?? "", /receive polarization/);
    });
}

test("a carrier set by hand is not moved after the first one is removed", () => {
    const sim = new Acu.Simulator({ seed: 2 });
    sim.acu.selected = sim.satellites[0].id;
    sim.uplink.carriers.push({ ...sim.uplink.carriers[0] });
    sim.setCarrier(1, { freqHz: 14.1e9 });
    sim.uplink.carriers.splice(0, 1);
    sim.acu.selected = sim.satellites[1].id;
    assert.equal(sim.uplink.carriers[0].freqHz, 14.1e9);
});
