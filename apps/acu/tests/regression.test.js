// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { Acu, close, aimed, place } from "./helpers.js";

test("circular: the feed angle that is best for the downlink passes the uplink limit too", () => {
    for (let seed = 1; seed <= 4; seed++) {
        const sim = new Acu.Simulator({ seed, band: "C", errors: false });
        for (const sat of sim.satellites.filter((s) => s.polarization === "circular")) {
            sim.acu.selected = sat.id;
            const look = Acu.lookAt(sim.site, sat, 0, true);
            place(sim, { az: sim.acu.azEncoderFor(look.azimuthDeg), el: look.elevationDeg });
            const beacon = sim.acu.beacon(sat.id), cross = beacon.port === "X" ? "Y" : "X";
            let best = { iso: -Infinity, pol: 0 };
            for (let pol = -90; pol <= 90; pol += 2) {
                place(sim, { pol });
                const iso = sim.power(beacon.port, beacon.freqHz, 100) / sim.power(cross, beacon.freqHz, 100);
                if (iso > best.iso) best = { iso, pol };
            }
            sim.uplink.on = sim.uplink.override = true;
            sim.uplink.carriers[0].freqHz = sat.transponders.find((t) => t.pol === sim.acu.rxPol).uplinkHz;
            place(sim, { pol: best.pol });
            sim.step(0.05);
            const xpd = sim.noc().carriers[0].xpdDb;
            assert.ok(xpd >= Acu.NOC_LIMITS.circularXpdDb, `seed ${seed} ${sat.id}: ${xpd.toFixed(1)} dB`);
            sim.uplink.on = false;
        }
    }
});

test("each band has satellites 2 deg apart, and inclined ones stay within the azimuth travel", () => {
    for (const site of Acu.SITES) for (let seed = 1; seed <= 90; seed++) {
        const sim = new Acu.Simulator({ seed, site });
        for (const band of [Acu.KU, Acu.CBAND]) {
            const lons = Acu.makeSatellites(seed, site, band).map((s) => s.lonDeg);
            assert.ok(lons.some((a) => lons.some((b) => Math.abs(Acu.wrap180(a - b) - 2) < 1e-9)), `${site.name} ${seed} ${band.name}`);
        }
        for (const sat of sim.sky.filter((s) => s.inclinationDeg > 0.1)) {
            for (let t = 0; t < 86400; t += 1800) {
                const az = sim.acu.azEncoderFor(Acu.lookAt(site, sat, t, true).azimuthDeg);
                assert.ok(az >= sim.pkg.az.minDeg && az <= sim.pkg.az.maxDeg, `${site.name} ${seed} ${sat.id}: ${az}`);
            }
        }
    }
});

test("the NOC reports a carrier over a transponder edge, or inside another carrier's drift range", () => {
    let edges = 0, drifts = 0;
    for (let seed = 1; seed <= 20 && !(edges && drifts); seed++) {
        const { sim, sat } = aimed({ seed });
        sim.uplink.on = sim.uplink.override = true;
        const mine = sim.uplink.carriers[0];
        Object.assign(mine, { mode: "carrier", symbolRate: 1e6, powerW: 0.01 });
        for (const tp of sat.transponders.filter((t) => t.pol === sim.acu.rxPol)) {
            mine.freqHz = tp.uplinkHz + tp.bandwidthHz / 2 - 0.2e6;
            sim.step(0.05);
            assert.ok(sim.noc().violations.some((v) => v.includes("spills over the edge")), tp.id);
            edges++;
            for (const c of tp.carriers.filter((c) => c.drift)) {
                // just inside the far end of the drift range
                mine.freqHz = tp.uplinkHz + c.offsetHz - Acu.reachHz(c);
                sim.step(0.05);
                assert.ok(sim.noc().violations.some((v) => v.endsWith(`on top of carrier ${c.id}`)), c.id);
                drifts++;
            }
        }
    }
    assert.ok(edges && drifts);
});

test("changing your symbol rate recomputes the transponder intermodulation", () => {
    const build = (symbolRate) => {
        const { sim, sat } = aimed();
        const tp = sat.transponders.find((t) => t.pol === sim.acu.rxPol);
        sim.uplink.on = sim.uplink.override = true;
        Object.assign(sim.uplink.carriers[0], { mode: "carrier", symbolRate, powerW: 2, freqHz: tp.uplinkHz });
        sim.step(0.05);
        return { sim, tp };
    };
    const intermod = ({ sim, tp }) => sim.received().components.find((c) => c.tpId === tp.id && c.shape.type === "bins").shape.share;
    const changed = build(0.5e6);
    intermod(changed);                                     // fill the cache
    changed.sim.uplink.carriers[0].symbolRate = 8e6;
    changed.sim.touch();
    assert.deepEqual(intermod(changed), intermod(build(8e6)));
});

test("16APSK rings follow the code rate and keep unit mean power", () => {
    for (const mc of Acu.MODCODS.filter((m) => m.modulation === "16APSK")) {
        const p = Acu.symbolPoints(mc.modulation, mc.ringRatio), n = p.length / 2;
        const radius = (k) => Math.hypot(p[2 * k], p[2 * k + 1]);
        close(assert, radius(n - 1) / radius(0), mc.ringRatio, 1e-9, mc.name);
        close(assert, p.reduce((s, v) => s + v * v, 0) / n, 1, 1e-9, mc.name);
    }
    assert.deepEqual(Acu.MODCODS.filter((m) => m.modulation === "16APSK").map((m) => m.ringRatio), [3.15, 2.85, 2.7]);
});

test("changing the antenna keeps a mismatched feed", () => {
    const { sim } = aimed();
    sim.acu.rxPol = "R";
    assert.equal(sim.withAntenna(3.8).acu.rxPol, "R");
});
