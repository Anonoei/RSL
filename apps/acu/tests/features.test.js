// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { Acu, close, place, aimed, offAxis } from "./helpers.js";

const db = (x) => 10 * Math.log10(x);

test("C and Ku see the same sky; each satellite carries one or both bands", () => {
    for (const site of Acu.SITES) for (let seed = 1; seed <= 20; seed++) {
        const sky = Acu.makeSky(seed, site), c = Acu.makeSatellites(seed, site, Acu.CBAND), ku = Acu.makeSatellites(seed, site, Acu.KU);
        assert.ok(sky.length >= 28 && c.length >= 12 && ku.length >= 16, `${sky.length} ${c.length} ${ku.length}`);
        for (const o of sky) {
            assert.equal(c.some((s) => s.id === o.id), o.bands.includes("C"));
            assert.equal(ku.some((s) => s.id === o.id), o.bands.includes("Ku"));
        }
        assert.ok(ku.every((s) => s.polarization === "linear"));
        assert.equal(new Set(c.map((s) => s.beacons[0].freqHz)).size, c.length);
        for (const s of c) for (const t of s.transponders) {
            assert.ok(t.downlinkHz > 3.7e9 && t.downlinkHz < 4.2e9);
            close(assert, t.uplinkHz - t.downlinkHz, 2.225e9, 1);
            assert.ok(s.polarization === "circular" ? ["R", "L"].includes(t.pol) : ["H", "V"].includes(t.pol));
        }
    }
});

test("the C-band LNB mixes from above, inverting the spectrum", () => {
    close(assert, Acu.toIf(Acu.CBAND, 3.7e9), 1.45e9, 1);
    close(assert, Acu.toIf(Acu.CBAND, 4.2e9), 0.95e9, 1);
    close(assert, Acu.toIf(Acu.KU, 11.7e9), 0.95e9, 1);
    for (const band of [Acu.CBAND, Acu.KU]) close(assert, Acu.fromIf(band, Acu.toIf(band, 4e9)), 4e9, 1e-3);
});

for (const diameterM of [1.2, 2.4, 6.3]) {
    test(`C band, ${diameterM} m: acquire, peak and polarize, linear and circular`, () => {
        const done = new Set();
        for (let seed = 1; seed <= 6; seed++) {
            const sim = new Acu.Simulator({ seed, diameterM, band: "C" });
            const sat = sim.satellites[seed % sim.satellites.length];
            sim.acu.selected = sat.id;
            sim.acu.start("acquire");
            assert.ok(sim.runUntilIdle(5000));
            sim.acu.start("autoPeak");
            assert.ok(sim.runUntilIdle(2000));
            const t = offAxis(sim, sat.id);
            assert.ok(t.offAxisDeg / sim.acu.beamwidthDeg(sat.id) < 0.12, `seed ${seed}: ${t.offAxisDeg / sim.acu.beamwidthDeg(sat.id)}`);
            const b = sim.acu.beacon(sat.id), cross = b.port === "X" ? "Y" : "X";
            const signal = sim.received().components.find((c) => c.kind === "beacon" && c.satId === sat.id);
            const isolation = db(signal[b.port.toLowerCase()] / signal[cross.toLowerCase()]);
            if (sat.polarization === "circular") assert.ok(isolation > Acu.NOC_LIMITS.circularXpdDb, `seed ${seed}: isolation ${isolation}`);
            else assert.ok(Math.abs(t.polErrorDeg) < 1, `seed ${seed}: pol ${t.polErrorDeg}`);
            done.add(sat.polarization);
        }
        assert.equal(done.size, 2);
    });
}

function circular() {
    for (let seed = 1; ; seed++) {
        const sky = Acu.makeSatellites(seed, Acu.SITES[0], Acu.CBAND);
        const index = sky.findIndex((s) => s.polarization === "circular" && Math.abs(s.lonDeg + 104.8) < 40);
        if (index >= 0) return aimed({ seed, band: "C", diameterM: 3.8 }, index);
    }
}

test("circular polarization: the matching feed is fitted, hands are separated and a linear feed loses 3 dB", () => {
    const s = circular();
    assert.ok(["R", "L"].includes(s.sim.acu.rxPol));
    assert.ok(s.sim.acu.log.some((l) => l.text.includes("circular feed fitted")));
    const wanted = () => s.sim.received().components.find((c) => c.satId === s.sat.id && c.kind === "carrier" && c.pol === "R");
    s.sim.acu.rxPol = "R"; s.sim.touch();
    const matched = wanted().x;
    assert.ok(db(matched / wanted().y) > 24);
    // rotating a circular feed leaves the wanted level alone
    place(s.sim, { pol: s.aim.pol + 60 });
    close(assert, db(wanted().x / matched), 0, 0.01);
    s.sim.acu.rxPol = "H"; s.sim.touch();
    close(assert, db(wanted().x / matched), -3, 0.25);
});

test("circular uplink loops back with good isolation", () => {
    const s = circular(), tp = s.sat.transponders.find((t) => t.pol === s.sim.acu.rxPol);
    Object.assign(s.sim.uplink, { on: true, override: true });
    s.sim.uplink.carriers[0].freqHz = Acu.clearSlot(tp).freqHz;
    s.sim.step(0.05);
    const noc = s.sim.noc();
    assert.equal(noc.carriers[0].transponder.id, tp.id);
    assert.equal(noc.xpdLimitDb, Acu.NOC_LIMITS.circularXpdDb);
    assert.ok(noc.carriers[0].xpdDb > 24, `${noc.carriers[0].xpdDb}`);
});

test("third-order products fall at 2a - b with the two-tone level, and lines make no regrowth", () => {
    const p = Acu.thirdOrder([{ freqHz: 100, widthHz: 0, power: 0.1 }, { freqHz: 110, widthHz: 0, power: 0.2 }], 4);
    assert.deepEqual(p.map((x) => x.freqHz).sort((a, b) => a - b), [90, 120]);
    close(assert, p.find((x) => x.freqHz === 90).power, 4 * 0.1 ** 2 * 0.2, 1e-12);
    const three = Acu.thirdOrder([1, 2, 4].map((f) => ({ freqHz: f, widthHz: 0, power: 1 })), 1);
    close(assert, three.find((x) => x.freqHz === -1).power, 4, 1e-12);      // 1 + 2 - 4: all different, 6 dB up
    assert.equal(Acu.thirdOrder([{ freqHz: 0, widthHz: 0, power: 1 }], 1).length, 0);
    assert.equal(Acu.thirdOrder([{ freqHz: 0, widthHz: 1e6, power: 1 }], 1).length, 1);
});

/** two CW carriers in an otherwise vacant transponder of a large station */
function twoTone(powerW) {
    const s = aimed({ diameterM: 6.3 });
    const tp = s.sat.transponders.find((t) => t.pol === "H");
    tp.carriers.length = 0;
    Object.assign(s.sim.uplink, { on: true, override: true });
    const c = { ...s.sim.uplink.carriers[0], freqHz: tp.uplinkHz - 2e6, powerW };
    s.sim.uplink.carriers = [c, { ...c, freqHz: tp.uplinkHz + 1e6 }];
    s.sim.step(0.05);
    const at = (offset) => s.sim.received().components.filter((x) => x.tpId === tp.id && x.shape.type === "line"
        && Math.abs(x.freqHz - tp.downlinkHz - offset) < 1).reduce((sum, x) => sum + x.x, 0);
    return { ...s, tp, at };
}

test("intermodulation rises 3 dB per dB, in the transponder and in the transmitter", () => {
    const low = twoTone(0.05), high = twoTone(0.1);
    // products at 2 f1 - f2 and 2 f2 - f1: transponder and transmitter contributions together
    for (const offset of [-5e6, 4e6]) {
        assert.ok(low.at(offset) > 0);
        close(assert, db(high.at(offset) / low.at(offset)), 9, 0.4);
    }
    const c = low.sim.uplink.carriers[0];
    const imDbc = (powerW) => Acu.transmitter({ on: true, override: true,
        carriers: [{ ...c, powerW }, { ...c, powerW, freqHz: c.freqHz + 3e6 }] }, 125).imDbc;
    close(assert, imDbc(4) - imDbc(2), 6, 0.05);
});

test("a hard-driven transmitter compresses, makes products and is reported", () => {
    const s = twoTone(125);
    const noc = s.sim.noc();
    assert.ok(noc.transmitter.compressionDb > 3);
    assert.ok(noc.transmitter.outputW < s.sim.pkg.bucMaxW);
    assert.ok(noc.violations.some((v) => v.includes("intermodulation")));
    assert.ok(s.sim.received().components.some((c) => c.kind === "intermod"));
});

test("a loaded transponder has intermodulation that counts against a carrier; a single carrier has less", () => {
    const s = aimed({ diameterM: 3.8 });
    const busy = s.sat.transponders.find((t) => t.pol === "H" && t.carriers.length > 4);
    const q = s.sim.carrierQuality(s.sim.signals(busy.id)[0]);
    assert.ok(q.cimDb > 10 && q.cimDb < 45, `C/IM ${q.cimDb}`);
    assert.ok(q.cnTotalDb < q.cnDownDb);
});

test("modcod thresholds and error ratios", () => {
    assert.equal(Acu.modcod("QPSK 3/4").esn0Db, 4.03);
    for (const m of ["QPSK", "8PSK", "16APSK"]) {
        const p = Acu.symbolPoints(m);
        close(assert, p.reduce((s, v) => s + v * v, 0) / (p.length / 2), 1, 1e-9, m);
        assert.ok(Acu.uncodedBer(m, 8) > Acu.uncodedBer(m, 14));
    }
    // QPSK at Es/N0 = 9.59 dB + 3.01 dB is Eb/N0 = 9.59 dB: BER 1e-5
    close(assert, Math.log10(Acu.uncodedBer("QPSK", 9.59 + 3.0103)), -5, 0.02);
    assert.ok(Acu.uncodedBer("QPSK", 10) < Acu.uncodedBer("8PSK", 10) && Acu.uncodedBer("8PSK", 10) < Acu.uncodedBer("16APSK", 10));
});

test("the demodulator loses lock as the antenna leaves the peak", () => {
    const s = aimed({ diameterM: 2.4 });
    const tp = s.sat.transponders.find((t) => t.pol === "H" && t.carriers.length === 1);
    const state = () => s.sim.demodulate(s.sim.signals(tp.id)[0]);
    assert.equal(state().state, "locked");
    place(s.sim, { el: s.aim.el + 1.1 });
    assert.equal(state().state, "unlocked");
});

test("your own modulated carrier can be demodulated; a CW cannot", () => {
    const s = aimed({ diameterM: 3.8 });
    const tp = s.sat.transponders.find((t) => t.pol === "H");
    tp.carriers.length = 0;
    Object.assign(s.sim.uplink, { on: true, override: true });
    Object.assign(s.sim.uplink.carriers[0], { freqHz: tp.uplinkHz, powerW: 20 });
    s.sim.step(0.05);
    assert.equal(s.sim.demodulate(s.sim.signals(tp.id)[0]), null);
    Object.assign(s.sim.uplink.carriers[0], { mode: "carrier", modcod: "8PSK 2/3" });
    s.sim.touch();
    const d = s.sim.demodulate(s.sim.signals(tp.id)[0]);
    assert.equal(d.modcod.name, "8PSK 2/3");
    assert.equal(d.state, "locked");
});

test("a measurement window gives the same power as computing the whole sky", () => {
    for (const band of ["C", "Ku"]) {
        const s = aimed({ band, diameterM: 1.2 });
        const b = s.sim.acu.beacon(s.sat.id);
        for (const [f, bw] of [[b.freqHz, 10e3], [s.sat.transponders[3].downlinkHz, 36e6]]) {
            s.sim.touch();
            const windowed = s.sim.power(b.port, f, bw);
            s.sim.received();
            close(assert, db(windowed / s.sim.power(b.port, f, bw)), 0, 0.01, `${band} ${f}`);
        }
    }
});
