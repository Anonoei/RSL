// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { Acu, offAxis, aimed } from "./helpers.js";

for (const diameterM of [1.2, 2.4, 6.3]) {
    test(`${diameterM} m: acquire, peak and polarize on the requested satellite despite mount errors`, () => {
        for (let seed = 1; seed <= 6; seed++) {
            const sim = new Acu.Simulator({ seed, diameterM });
            const sat = sim.satellites[seed % sim.satellites.length];
            sim.acu.selected = sat.id;
            sim.acu.rxPol = seed % 2 ? "H" : "V";
            sim.acu.start("acquire");
            assert.ok(sim.runUntilIdle(4000));
            assert.ok(sim.acu.log.some((l) => l.text.includes(`${sat.name} confirmed`)), sim.acu.log.map((l) => l.text).join("\n"));
            sim.acu.start("autoPeak");
            assert.ok(sim.runUntilIdle(1000));
            const t = offAxis(sim, sat.id), beamwidths = t.offAxisDeg / sim.acu.beamwidthDeg(sat.id);
            assert.ok(beamwidths < 0.1, `seed ${seed}: ${beamwidths} beamwidths off`);
            assert.ok(Math.abs(t.polErrorDeg) < 1, `seed ${seed}: pol ${t.polErrorDeg} deg off`);
        }
    });
}

test("acquisition reports failure when the satellite cannot be found", () => {
    const sim = new Acu.Simulator({ seed: 2, errors: { headingDeg: 12, elevationDeg: 0, tiltNorthDeg: 0, tiltEastDeg: 0, polDeg: 0 } });
    sim.acu.selected = sim.satellites[1].id;
    sim.acu.start("acquire");
    assert.ok(sim.runUntilIdle(4000));
    assert.ok(sim.acu.log.some((l) => l.text.includes("not found")));
    assert.equal(sim.acu.reference, null);
});

test("program track follows an inclined satellite", () => {
    let sim, sat;
    for (let seed = 1; !sat; seed++) {
        sim = new Acu.Simulator({ seed, diameterM: 6.3 });
        sat = sim.satellites.find((s) => s.inclinationDeg > 1);
    }
    sim.acu.selected = sat.id;
    sim.acu.start("acquire");
    assert.ok(sim.runUntilIdle(4000));
    const start = sim.acu.target(sat.id);
    sim.acu.start("programTrack");
    let worst = 0;
    for (let i = 0; i < 1440; i++) {
        sim.step(10);
        if (i > 10) worst = Math.max(worst, offAxis(sim, sat.id).offAxisDeg / sim.acu.beamwidthDeg(sat.id));
    }
    const end = sim.acu.target(sat.id);
    assert.ok(Math.hypot(end.az - start.az, end.el - start.el) > sim.acu.beamwidthDeg(sat.id), `the satellite moved ${Math.hypot(end.az - start.az, end.el - start.el)}`);
    assert.ok(worst < 0.5, `worst ${worst} beamwidths`);
});

test("a manual command aborts a routine, and abort stops the mount", () => {
    const sim = new Acu.Simulator({ seed: 2 });
    sim.acu.selected = sim.satellites[0].id;
    sim.acu.start("acquire");
    sim.step(1);
    assert.equal(sim.acu.mode, "Acquire");
    sim.acu.jog("az", 1, "slow");
    assert.equal(sim.acu.busy, false);
    sim.acu.abort();
    sim.step(2);
    assert.equal(sim.acu.mode, "Idle");
});

test("every site: azimuth targets stay inside the cable-wrap limits and pol nulls inside the feed's travel", () => {
    for (const site of Acu.SITES) for (const seed of [10, 16, 21]) {
        const sim = new Acu.Simulator({ seed, site, diameterM: 2.4 });
        const sat = sim.satellites[seed % sim.satellites.length];
        sim.acu.selected = sat.id;
        sim.acu.rxPol = seed % 2 ? "H" : "V";
        const { az } = sim.acu.target(sat.id);
        assert.ok(az > sim.pkg.az.minDeg && az < sim.pkg.az.maxDeg);
        sim.acu.start("acquire");
        sim.runUntilIdle(5000);
        sim.acu.start("autoPeak");
        sim.runUntilIdle(1000);
        const t = offAxis(sim, sat.id);
        assert.ok(t.offAxisDeg / sim.acu.beamwidthDeg(sat.id) < 0.1 && Math.abs(t.polErrorDeg) < 1, `${site.name} ${seed}: ${t.offAxisDeg} ${t.polErrorDeg}`);
    }
});

test("changing the antenna keeps the position, selection and settings, so spectra compare like for like", () => {
    const small = new Acu.Simulator({ seed: 2, diameterM: 1.2 });
    small.acu.selected = small.satellites[3].id;
    small.acu.start("acquire");
    assert.ok(small.runUntilIdle(5000));
    small.rainDb = 2;
    small.uplink.on = true;
    small.uplink.carriers[0].powerW = 4;
    let sim = small;
    for (const diameterM of [6.3, 1.5, 3.8, 1.2]) {
        const next = sim.withAntenna(diameterM);
        assert.equal(next.pkg.diameterM, diameterM);
        for (const axis of Acu.AXES) {
            assert.equal(next.pedestal[axis].motor, small.pedestal[axis].motor);
            assert.equal(next.pedestal[axis].load, small.pedestal[axis].load);
        }
        assert.deepEqual(next.pedestal.truth(), small.pedestal.truth());
        assert.equal(next.acu.selected, small.acu.selected);
        assert.equal(next.acu.rxPol, small.acu.rxPol);
        assert.equal(next.timeS, sim.timeS);
        assert.equal(next.rainDb, 2);
        assert.equal(next.uplink.on, false);
        assert.equal(next.acu.reference, null);
        // sitting still does not move the load, whatever the new gears' backlash
        next.step(1);
        assert.deepEqual(next.pedestal.truth(), small.pedestal.truth());
        sim = next;
    }
});

test("azimuth travel covers the visible belt and no more, at every site", () => {
    for (const site of Acu.SITES) {
        const { meridianDeg, halfArcDeg } = Acu.visibleBelt(site), travel = Acu.azimuthTravel(site);
        assert.equal(meridianDeg, site.latDeg >= 0 ? 180 : 0);
        assert.ok(halfArcDeg > 60 && halfArcDeg < 125, `${site.name} ${halfArcDeg}`);
        assert.ok(travel.maxDeg - travel.minDeg < 270, "the mount cannot turn through the far side");
        const sim = new Acu.Simulator({ seed: 5, site });
        assert.deepEqual([sim.pedestal.az.spec.minDeg, sim.pedestal.az.spec.maxDeg], [travel.minDeg, travel.maxDeg]);
        for (let seed = 1; seed <= 20; seed++) for (const s of Acu.makeSatellites(seed, site)) {
            const az = sim.acu.azEncoderFor(Acu.lookAt(site, s, 0).azimuthDeg);
            assert.ok(az > travel.minDeg + 5 && az < travel.maxDeg - 5, `${site.name} ${s.name} ${az}`);
        }
    }
});

test("the mount stops at its azimuth limits, whether jogged or sent past them", () => {
    const sim = new Acu.Simulator({ seed: 2 }), { minDeg, maxDeg } = sim.pkg.az;
    sim.acu.goto({ az: sim.acu.azEncoderFor(0) });
    assert.ok(sim.runUntilIdle());
    assert.ok([minDeg, maxDeg].some((limit) => Math.abs(sim.pedestal.az.encoder - limit) < 0.02));
    assert.ok(sim.acu.log.some((l) => l.text.includes("outside the mount's travel")));
    sim.acu.jog("az", -1, "fast");
    sim.step(400);
    assert.ok(Math.abs(sim.pedestal.az.encoder - minDeg) < 0.02);
    assert.equal(sim.pedestal.az.atLimit, true);
    const swapped = sim.withAntenna(3.8);
    assert.equal(swapped.pedestal.az.encoder, sim.pedestal.az.encoder);
});

test("a move drives all three axes at once, and each still arrives from below", () => {
    const sim = Acu.create({}, { errors: false }), ped = sim.pedestal, names = ["az", "el", "pol"];
    sim.acu.selected = sim.satellites[0].id;
    const from = ped.encoders();
    // az and el only have to go up; pol has to go below its target first
    const to = { az: from.az + 8, el: from.el + 8, pol: from.pol - 30 };
    sim.acu.goto(to);
    sim.step(0.5);
    for (const a of names) assert.ok(Math.abs(ped[a].encoder - from[a]) > 1e-3, `${a} waits`);
    const before = {};
    while (sim.acu.busy) {
        for (const a of names) if (ped[a].moving) before[a] = ped[a].encoder;
        sim.step(0.05);
        assert.ok(sim.timeS < 300, "the move does not end");
    }
    for (const a of names) {
        assert.ok(Math.abs(ped[a].encoder - to[a]) <= 2 * ped[a].spec.encoderDeg, `${a} ends at ${ped[a].encoder}, wanted ${to[a]}`);
        assert.ok(before[a] <= ped[a].encoder, `${a} arrived from above`);
    }
});

/** a station looking at nothing: well above the belt */
function emptySky() {
    const sim = new Acu.Simulator({ seed: 2 });
    sim.acu.selected = sim.satellites[1].id;
    sim.pedestal.el.motor = sim.pedestal.el.load = 70;
    sim.touch();
    return sim;
}

test("step-track and polarization optimize fail on noise, leaving no peak and the mount where it was", () => {
    for (const routine of ["stepTrack", "polOptimize", "autoPeak"]) {
        const sim = emptySky(), from = sim.pedestal.encoders();
        sim.acu.start(routine);
        assert.ok(sim.runUntilIdle(2000), routine);
        assert.equal(sim.acu.reference, null, routine);
        assert.match(sim.acu.log.at(-1).text, /no beacon/);
        for (const a of Acu.AXES) assert.ok(Math.abs(sim.pedestal[a].encoder - from[a]) < 0.1, `${routine} ${a}`);
    }
});

test("a peak is marked only on a beacon near its predicted level", () => {
    const { sim, sat } = aimed(), want = sim.acu.expectedBeaconDbm(sat.id);
    assert.equal(sim.acu.markPeak(sat.id, want - 7), false);
    assert.equal(sim.acu.reference, null);
    assert.match(sim.acu.log.at(-1).text, /no beacon/);
    assert.equal(sim.acu.markPeak(sat.id, want - 1), true);
    assert.equal(sim.acu.reference.satId, sat.id);
});

test("in deep rain step-track says why and keeps the earlier peak", () => {
    const { sim, sat } = aimed();
    assert.equal(sim.acu.markPeak(sat.id, sim.acu.expectedBeaconDbm(sat.id)), true);
    const before = sim.acu.reference;
    sim.step(1);
    sim.rainDb = 12;
    sim.touch();
    sim.acu.start("stepTrack");
    assert.ok(sim.runUntilIdle(2000));
    assert.equal(sim.acu.reference, before);
    assert.ok(sim.acu.log.some((l) => /no beacon/.test(l.text)));
});

test("program track without a beacon stops instead of tracking", () => {
    const sim = emptySky();
    sim.acu.start("programTrack");
    assert.ok(sim.runUntilIdle(2000));
    assert.equal(sim.acu.reference, null);
});

test("acquire refuses a beacon whose carrier plan does not match", () => {
    const sim = new Acu.Simulator({ seed: 2 }), sat = sim.satellites[1];
    sim.acu.selected = sat.id;
    // the analyzer shows no carriers at all
    sim.trace = (_port, _center, _span, points) => new Float64Array(points).map((_, i) => -90 + (i % 2) * 0.01);
    sim.acu.start("acquire");
    assert.ok(sim.runUntilIdle(4000));
    assert.ok(sim.acu.log.some((l) => /carrier plan does not match/.test(l.text)), sim.acu.log.map((l) => l.text).join("\n"));
    assert.ok(!sim.acu.log.some((l) => l.text.includes(`${sat.name} confirmed`)));
    assert.equal(sim.acu.reference, null);
});

/** acquires every satellite of a sky and lists those not confirmed */
function unconfirmed(options) {
    const missed = [], count = new Acu.Simulator(options).satellites.length;
    for (let i = 0; i < count; i++) {
        const sim = new Acu.Simulator(options), sat = sim.satellites[i];
        sim.acu.selected = sat.id;
        sim.acu.start("acquire");
        sim.runUntilIdle(5000);
        if (!sim.acu.log.some((l) => l.text.includes(`${sat.name} confirmed`))) missed.push(`${sat.id}: ${sim.acu.log.at(-1).text}`);
    }
    return missed;
}

for (const [band, diameterM, seed] of [["Ku", 1.2, 1], ["Ku", 1.2, 2], ["Ku", 6.3, 3], ["C", 2.4, 1], ["C", 2.4, 2]]) {
    test(`${band} band, ${diameterM} m, sky ${seed}: acquire confirms every satellite`, () => {
        assert.deepEqual(unconfirmed({ seed, band, diameterM }), []);
    });
}

for (const diameterM of [1.2, 1.5, 1.8]) {
    test(`C band, ${diameterM} m: too small to resolve the satellites, so acquire confirms none`, () => {
        const sim = new Acu.Simulator({ seed: 2, band: "C", diameterM });
        for (const sat of sim.satellites.slice(0, 6)) {
            sim.acu.selected = sat.id;
            sim.acu.start("acquire");
            assert.ok(sim.runUntilIdle(5000));
            assert.match(sim.acu.log.at(-1).text, /cannot resolve satellites at C band/);
            assert.ok(!sim.acu.log.some((l) => l.text.includes(`${sat.name} confirmed`)));
            assert.equal(sim.acu.reference, null);
        }
    });
}

test("a carrier plan that only partly matches does not confirm the satellite", () => {
    const sim = new Acu.Simulator({ seed: 2 }), sat = sim.satellites[1];
    sim.acu.selected = sat.id;
    sim.acu.planMatch = () => 0.55;
    sim.acu.start("acquire");
    assert.ok(sim.runUntilIdle(4000));
    assert.match(sim.acu.log.at(-1).text, /carrier plan does not match/);
});
