// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import * as rf from "@rsl/rf";
import { geoLook } from "@rsl/satellite";
import { Acu, close, place, aimed } from "./helpers.js";

const db = (x) => 10 * Math.log10(x);
const loaded = (sat, pol = "H") => sat.transponders.find((t) => t.pol === pol && t.carriers.some((c) => c.symbolRate && !c.burst && !c.drift));

function setup(diameterM = 3.8) {
    const s = aimed({ diameterM });
    const tp = loaded(s.sat), c = tp.carriers.find((c) => c.symbolRate && !c.burst && !c.drift);
    const component = () => s.sim.received().components.find((x) => x.carrierId === c.id);
    const relay = () => s.sim.received().components.find((x) => x.tpId === tp.id && x.kind === "relay");
    const gain = rf.reflectorResponse(Acu.reflectorOf(s.sim.pkg), tp.downlinkHz, 0, 0, rf.jones("linear", 0)).coherentGain;
    const eirpSat = s.sat.beam.peakEirpDbw - Acu.beamLossDb(s.sat.beam, s.sat.lonDeg, s.sim.site.latDeg, s.sim.site.lonDeg) + tp.eirpOffsetDb;
    const loss = rf.fspl(s.look.rangeM, tp.downlinkHz) + Acu.atmosphereDb(Acu.KU, s.look.elevationDeg, 0);
    return { ...s, tp, c, component, relay, gain, eirpSat, loss };
}

test("downlink C/N agrees with the rf link budget", () => {
    const s = setup(), q = Acu.quality(s.sim.received(), s.component(), "X");
    const budget = rf.linkBudget({ eirpDbw: s.eirpSat + s.c.powerDb, pathLossDb: s.loss,
        gOverTDbK: db(s.gain) - db(s.sim.received().systemTempK), symbolRate: s.c.symbolRate, bitsPerSymbol: 1 });
    // the downlink carrier frequency differs slightly from the transponder center used for the antenna gain
    close(assert, q.cnDownDb, budget.cnDb, 0.15);
});

test("pointing half a beamwidth off costs 3 dB; rotating the feed costs cos^2", () => {
    const s = setup(), ref = s.component().x;
    const hp = rf.reflectorBeamwidthDeg(Acu.reflectorOf(s.sim.pkg), s.tp.downlinkHz);
    place(s.sim, { el: s.aim.el + hp / 2 });
    close(assert, db(s.component().x / ref), -3.01, 0.1);
    place(s.sim, { el: s.aim.el, pol: s.aim.pol + 30 });
    close(assert, db(s.component().x / ref), 20 * Math.log10(Math.cos(Math.PI / 6)), 0.05);
    close(assert, db(s.component().y / ref), -6.02, 0.1);
});

test("sweeping across a satellite shows the main lobe, nulls and sidelobes, narrowing with diameter", () => {
    const nulls = [];
    for (const diameterM of [1.2, 2.4, 3.8]) {
        const s = setup(diameterM), ref = s.component().x;
        const hp = rf.reflectorBeamwidthDeg(Acu.reflectorOf(s.sim.pkg), s.tp.downlinkHz);
        const cut = Array.from({ length: 600 }, (_, i) => {
            const off = i * hp / 150;
            place(s.sim, { el: s.aim.el - off });
            return [off, db(s.component().x / ref)];
        });
        const first = cut.findIndex((p, i) => i > 0 && p[1] < cut[i - 1][1] && p[1] <= cut[i + 1][1]);
        const side = Math.max(...cut.slice(first, first + 150).map((p) => p[1]));
        assert.ok(cut[first][1] < -35, `null ${cut[first][1]}`);
        // -23.8 dB for the unblocked 16 dB taper; central blockage raises it
        if (diameterM <= 2.4) close(assert, side, -23.8, 1.2, "first sidelobe");
        else assert.ok(side > -23 && side < -17, `blocked-aperture sidelobe ${side}`);
        nulls.push(cut[first][0] * diameterM);
    }
    close(assert, nulls[1] / nulls[0], 1, 0.05, "null angle scales as 1/D");
});

test("the transponder pedestal follows the budget, grows with dish size and falls off peak", () => {
    const rise = [];
    for (const diameterM of Acu.DISH_SIZES) {
        const s = setup(diameterM), r = s.sim.received();
        const q = Acu.quality(r, s.component(), "X");
        const n0Relay = s.eirpSat - Acu.saturatedUplinkCn0(s.sat, s.tp) + db(Acu.gainAt(Acu.scheduledDrive(s.tp)))
            - s.loss + db(s.gain) + Acu.chainGainDb(s.sim.pkg);
        const expected = db(1 + 10 ** (n0Relay / 10) / r.noise);
        close(assert, db(1 + s.relay().x / r.noise), expected, 0.1, `${diameterM} m`);
        assert.ok(q.pedestalDb > 0);
        rise.push(db(1 + s.relay().x / r.noise));
    }
    rise.forEach((v, i) => i && assert.ok(v > rise[i - 1], "larger dish, taller pedestal"));
    assert.ok(rise.at(-1) - rise[0] > 3, rise.join(" "));

    const s = setup(4.5), peak = s.relay().x;
    place(s.sim, { el: s.aim.el + 0.3 });
    assert.ok(s.relay().x < peak / 3);
    place(s.sim, { el: s.aim.el, pol: s.aim.pol + 90 });
    assert.ok(s.relay().x < peak / 1000);
});

test("pedestal is visible on the spectrum analyzer between the transponder edge and the guard band", () => {
    const s = setup(6.3);
    const edge = s.tp.downlinkHz - s.tp.bandwidthHz / 2;
    const at = (f) => s.sim.analyzer({ port: "X", centerHz: f + s.sim.lnbOffsetHz, spanHz: 1e3, points: 3, rbwHz: 10e3, averages: 1000 }).dbm[1];
    const inside = [0.02, 0.05, 0.08, 0.92, 0.95, 0.98].map((k) => at(edge + k * s.tp.bandwidthHz));
    const floor = db(s.sim.received().noise * 10e3) + 30;
    assert.ok(Math.min(...inside) - floor > 5);
});

test("one system noise floor whatever else is in the sky", () => {
    const a = setup();
    const noise = a.sim.received().noise;
    a.sim.satellites.splice(1);
    a.sim.touch();
    assert.equal(a.sim.received().noise, noise);
});

test("rain lowers the signal and raises the noise", () => {
    const s = setup(), x = s.component().x, n = s.sim.received().noise;
    s.sim.rainDb = 6; s.sim.touch();
    close(assert, db(s.component().x / x), -6, 0.01);
    assert.ok(s.sim.received().noise > n * 1.8);
});

test("targets come from the ephemeris: look angles and polarization", () => {
    const sim = new Acu.Simulator({ seed: 2 });
    for (const sat of sim.satellites.filter((s) => s.inclinationDeg < 0.1)) {
        const look = geoLook(sim.site.latDeg, sim.site.lonDeg, sat.lonDeg, sim.site.altM);
        for (const rx of ["H", "V"]) {
            sim.acu.rxPol = rx;
            const t = sim.acu.target(sat.id);
            close(assert, Acu.wrap180(t.az - look.azimuthDeg), 0, 0.1);
            close(assert, t.el, look.elevationDeg, 0.1);
            close(assert, Acu.wrapPol(t.pol - (look.skewDeg + sat.polOffsetDeg + (rx === "V" ? 90 : 0))), 0, 0.1);
        }
        sim.acu.selected = sat.id;
        sim.acu.gotoTarget();
        assert.ok(sim.runUntilIdle());
        const t = sim.acu.target(sat.id), e = sim.pedestal.encoders();
        for (const axis of ["az", "el", "pol"]) close(assert, e[axis], t[axis], sim.pedestal[axis].spec.encoderDeg + 0.002, axis);
    }
});

test("driving to a target leaves a loss to be peaked out on a large dish", () => {
    const sim = new Acu.Simulator({ seed: 2, diameterM: 3.8 });
    const id = sim.satellites[1].id;
    sim.acu.selected = id;
    sim.acu.gotoTarget();
    sim.runUntilIdle();
    const b = sim.acu.beacon(id);
    assert.ok(db(sim.power(b.port, b.freqHz, 10e3)) + 30 < sim.acu.expectedBeaconDbm(id) - 6);
});

test("the analyzer shows a narrow line even when it is far narrower than a trace point", () => {
    const s = setup(), beacon = s.sat.beacons[0];
    const t = s.sim.analyzer({ port: s.sim.acu.beacon(s.sat.id).port, centerHz: 11.95e9, spanHz: 520e6, points: 401, rbwHz: 1e3, averages: 100 });
    const i = Math.round((beacon.freqHz + s.sim.lnbOffsetHz - t.freq[0]) / (t.freq[1] - t.freq[0]));
    assert.ok(t.dbm[i] > db(s.sim.received().noise * 1e3) + 30 + 10);
});

// ETSI EN 302 307-1 V1.4.1 (2014-11): Table 13 (ideal Es/N0 at PER 1e-7, normal frames) and Table 9 (16APSK ratios)
test("demodulator thresholds and 16APSK ring ratios are those of the standard", () => {
    const esn0 = { "QPSK 1/4": -2.35, "QPSK 1/2": 1.00, "QPSK 3/4": 4.03, "QPSK 8/9": 6.20, "8PSK 3/5": 5.50,
        "8PSK 2/3": 6.62, "8PSK 3/4": 7.91, "8PSK 8/9": 10.69, "16APSK 2/3": 8.97, "16APSK 3/4": 10.21, "16APSK 5/6": 11.61 };
    assert.deepEqual(Object.fromEntries(Acu.MODCODS.map((m) => [m.name, m.esn0Db])), esn0);
    assert.deepEqual(Object.fromEntries(Acu.MODCODS.filter((m) => m.ringRatio).map((m) => [m.name, m.ringRatio])),
        { "16APSK 2/3": 3.15, "16APSK 3/4": 2.85, "16APSK 5/6": 2.70 });
});
