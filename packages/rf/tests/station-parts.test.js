// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";
import { ndarray, dt } from "@rsl/ndarray";

const K = 1.380649e-23, Fs = 1e6, fc = 12e9;
const db = (x) => 10 * Math.log10(x);
const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);
const tone = (dbm, otherBand = false) => new block.ToneSource({ powerDbm: dbm, Fs, fc: otherBand ? fc + 1e9 : fc });
const power = (f) => { let s = 0; const d = f.data.data; for (let i = 0; i < d.length; i++) s += d[i] * d[i]; return s / f.data.size; };
const through = (unit, dbm = -30, n = 4096) => { const g = new block.Graph(); g.add("s", tone(dbm)).add("u", unit, ["s"]); g.step(n); return g.output("u")[0]; };

describe("station RF parts", () => {
    it('isolator: a loss with its noise', () => {
        const out = through(new rf.Isolator({ insertionLossDb: 3, physTempK: 290 }));
        near(db(power(out) / power(through(new rf.Attenuator({ lossDb: 0 })))), -3, 0.2);
        near(out.meta.noiseTemp, 290 * (1 - 10 ** -0.3), 1e-6);
    });
    it('phase shifter: turns the phase and does nothing else', () => {
        const a = through(new rf.PhaseShifter({ insertionLossDb: 0, phaseDeg: 0, physTempK: 0 }), -30, 64), b = through(new rf.PhaseShifter({ insertionLossDb: 0, phaseDeg: 90, physTempK: 0 }), -30, 64);
        for (let i = 0; i < 64; i++) {
            const ar = a.data.data[2 * i], ai = a.data.data[2 * i + 1], br = b.data.data[2 * i], bi = b.data.data[2 * i + 1];
            near(br, -ai, 1e-9); near(bi, ar, 1e-9);
        }
        assert.throws(() => new rf.PhaseShifter({}).process1({ data: ndarray._raw(dt.f32, [8]), meta: block.makeMeta({ Fs, fc }) }), /I\/Q/);
    });
    it('dummy load: gives back only its own thermal noise, on both paths', () => {
        const out = through(new rf.DummyLoad({ tempK: 300 }), 0, 1 << 16);
        near(db(power(out) / (K * 300 * Fs)), 0, 0.2, "kTB");
        assert.equal(out.meta.noiseTemp, 300);
        const band = new rf.DummyLoad({ tempK: 300 }).psd1(block.addNoise(block.emptyBand(block.makeMeta({ Fs, fc }), 64), 0));
        near(block.psdPower(band, "noise"), K * 300 * Fs, K * 300 * Fs * 1e-9);
    });
    it('circulator and switch: pass one input and leak the other at the isolation', () => {
        const run = (unit, a, b) => { const g = new block.Graph(); g.add("a", tone(a, true)).add("b", tone(b)).add("u", unit, ["a", "b"]); g.step(4096); return g.output("u"); };
        const c = run(new rf.Circulator({ lossDb: 0, isolationDb: 20, physTempK: 0 }), -50, -10).find(f => f.meta.label === "TX leakage");
        near(db(power(c)) - db(power(through(new rf.Attenuator({ lossDb: 0, physTempK: 0 }), -10))), -20, 0.2);
        const sw = (select) => run(new rf.RfSwitch({ select, lossDb: 0, isolationDb: 60, physTempK: 0 }), -20, -40);
        const A = sw("A"), B = sw("B");
        assert.ok(A.find(f => f.meta.label === "switch leakage") && B.find(f => f.meta.label === "switch leakage"));
        const main = (o) => o.find(f => f.meta.label !== "switch leakage");
        near(db(power(main(A))), db(power(through(new rf.Attenuator({ lossDb: 0, physTempK: 0 }), -20))), 0.2, "A passes the first input");
        near(db(power(main(B))), db(power(through(new rf.Attenuator({ lossDb: 0, physTempK: 0 }), -40))), 0.2, "B passes the second");
    });
    it('amplifier units have the character of the part', () => {
        const lna = through(new rf.Lna({}), -80), sspa = new rf.Sspa({}), twta = new rf.Twta({}), lim = new rf.Limiter({});
        near(lna.meta.noiseTemp / 1000, 290 * (10 ** 0.06 - 1), 0.5, "an LNA's noise: 0.6 dB is about 42 K at its input");
        assert.ok(twta.get("nfDb") > sspa.get("nfDb"));
        const hot = through(lim, 20), cold = through(new rf.Limiter({}), -30);
        near(db(power(hot)) + 30, 10, 1, "it holds the output at its limit");
        near(db(power(cold)) - db(power(through(new rf.Attenuator({ lossDb: 0, physTempK: 0 }), -30))), -0.5, 0.2, "and passes weak signals with its loss");
    });
});

describe("instruments", () => {
    const meter = (params, dbm, n = 1 << 15) => {
        const g = new block.Graph(), m = new rf.PowerMeter(params);
        g.add("s", tone(dbm)).add("m", m, ["s"]); g.run(n, 4096);
        return m;
    };
    it('power meter: shows the power, within its accuracy, and leaves the signal alone', () => {
        const m = meter({ accuracyDb: 0.2, averageMs: 1, seed: 3 }, -20);
        near(m.dbm, -20, 0.2 + 0.01, "reading");
        assert.deepEqual(meter({ accuracyDb: 0.2, seed: 3 }, -20).dbm, meter({ accuracyDb: 0.2, seed: 3 }, -20).dbm, "the unit's error is its own and repeats");
        const a = through(new rf.PowerMeter({}), -20), b = through(new rf.Attenuator({ lossDb: 0, physTempK: 0 }), -20);
        near(db(power(a)), db(power(b)), 1e-6);
    });
    it('power meter: cannot read below its floor', () => {
        const m = meter({ floorDbm: -60, accuracyDb: 0, averageMs: 1 }, -90);
        near(m.dbm, -60, 0.5, "it reads its floor");
        assert.ok(m.belowFloor);
        assert.ok(!meter({ floorDbm: -60, accuracyDb: 0, averageMs: 1 }, -30).belowFloor);
    });
    it('frequency counter: counts the carrier on its own timebase, to its resolution', () => {
        const run = (params, offset) => {
            const g = new block.Graph(), c = new rf.FrequencyCounter(params);
            g.add("s", new block.ToneSource({ powerDbm: -30, Fs, fc, offset })).add("c", c, ["s"]); g.step(1 << 14);
            return c.hz;
        };
        near(run({ gateS: 1e-3 }, 123e3), fc + 123e3, 1e3, "to a kilohertz");
        near(run({ gateS: 1e-3, timebasePpm: 2 }, 0), fc * (1 + 2e-6), 1e3, "a timebase 2 ppm out reads 2 ppm out: 24 kHz at 12 GHz");
    });
});
