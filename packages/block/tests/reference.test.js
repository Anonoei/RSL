// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";

const station = (p) => new block.ReferenceStation(p);
const unit = (reference, onLoss = "free-run") => ({ reference, onLoss, freeRunPpm: 3 });
const tone = () => new block.ToneSource({ fc: 14e9, offset: 0, Fs: 1e6, powerDbm: 0 });
const UNITS = [block.ModulatorReference, block.DemodulatorReference, block.BucReference, block.LnbReference];

/** a tone through `u`; returns the probe */
function run(u, chunk = 4096, total = 1 << 15) {
    const g = new block.Graph();
    g.add("t", tone()).add("u", u, ["t"]);
    const p = g.probe("u", 1 << 16);
    g.run(total, chunk);
    return p;
}
/** mean frequency of a tone, from the phase steps between samples, Hz */
function frequency(p) {
    const x = p.latest(p.count), d = x.data;
    let re = 0, im = 0;
    for (let i = 1; i < x.size; i++) {
        re += d[2 * i] * d[2 * i - 2] + d[2 * i + 1] * d[2 * i - 1];
        im += d[2 * i + 1] * d[2 * i - 2] - d[2 * i] * d[2 * i - 1];
    }
    return Math.atan2(im, re) * p.meta.Fs / (2 * Math.PI);
}

describe("rsl.block station reference", () => {
    it('should say what state the station source is in, and how far off it is', () => {
        assert.deepEqual(station().status(), { state: "gps-locked", ppm: block.GPS_LOCKED_PPM });
        assert.equal(station({ gpsAntenna: false, holdoverHours: 0 }).status().ppm, block.HOLDOVER_PPM);
        const day = station({ gpsAntenna: false, holdoverHours: 48 }).status();
        assert.equal(day.state, "holdover");
        assert.equal(day.ppm, block.HOLDOVER_PPM + 2 * block.HOLDOVER_PPM_PER_DAY);
        assert.deepEqual(station({ source: "ocxo" }).status(), { state: "free-running", ppm: block.OCXO_PPM });
        assert.equal(station({ source: "off" }).status().state, "none");
        assert.throws(() => station({ source: "sundial" }), /one of/);
        assert.throws(() => station().set("nope", 1), /unknown parameter/);
    });
    it('should follow one rule for every unit', () => {
        const of = (s, u) => { const r = block.unitReference(s, u); return [r.state, r.ppm, r.muted]; };
        assert.deepEqual(of(station({ source: "off" }), unit("internal")), ["internal", 0, false]);
        assert.deepEqual(of(undefined, unit("external")), ["locked", 0, false]);
        assert.deepEqual(of(station(), unit("external")), ["locked", block.GPS_LOCKED_PPM, false]);
        assert.deepEqual(of(station({ source: "ocxo" }), unit("external")), ["free-running", block.OCXO_PPM, false]);
        assert.equal(of(station({ gpsAntenna: false }), unit("external"))[0], "holdover");
        for (const [s, u] of [[station(), "unconnected"], [undefined, "unconnected"], [station({ source: "off" }), "external"]]) {
            assert.deepEqual(of(s, unit(u)), ["no-reference", 3, false]);
            assert.deepEqual(of(s, unit(u, "mute")), ["muted", 0, true]);
        }
    });
    it('should pass the samples through untouched while the error is negligible', () => {
        for (const C of UNITS) {
            const u = new C();
            u.station = station();
            const f = { data: tone().generate(64).data, meta: tone().generate(64).meta };
            assert.equal(u.process1(f).data, f.data, C.name);
        }
    });
    it('should move the carrier by the synthesizer error, up on the transmit side and down on the receive side', () => {
        for (const [C, sense] of [[block.ModulatorReference, 1], [block.BucReference, 1], [block.LnbReference, -1], [block.DemodulatorReference, -1]]) {
            const u = new C({ reference: "unconnected", onLoss: "free-run", freeRunPpm: 4, oscillatorHz: 5e9, clock: false });
            assert.ok(Math.abs(frequency(run(u)) - sense * 20e3) < 1, `${C.name} ${frequency(run(u))}`);
            assert.equal(u.status().offsetHz, sense * 20e3);
        }
    });
    it('should offset the sample clock of a modem, in opposite directions at the two ends', () => {
        const count = (C) => run(new C({ reference: "unconnected", freeRunPpm: 100, oscillatorHz: 0 }), 4096, 60000).count;
        // a fast transmit clock finishes its symbols sooner; a fast receive clock takes more samples of them
        assert.ok(Math.abs(count(block.ModulatorReference) - 60000 * (1 - 1e-4)) < 4);
        assert.ok(Math.abs(count(block.DemodulatorReference) - 60000 * (1 + 1e-4)) < 4);
    });
    it('should give nothing when muted, and the signal again once reconnected', () => {
        const u = new block.BucReference({ reference: "unconnected" });
        assert.equal(u.status().state, "muted");
        assert.equal(run(u).power().watts, 0);
        u.set("reference", "external");
        assert.ok(Math.abs(run(u).power().dbm) < 0.01);
    });
    it('should not depend on how the stream is cut into chunks', () => {
        for (const C of UNITS) {
            const make = () => new C({ reference: "unconnected", onLoss: "free-run", freeRunPpm: 40 });
            const a = run(make(), 4096, 1 << 13), b = run(make(), 37, 1 << 13), n = Math.min(a.count, b.count);
            const x = a.latest(a.count).data, y = b.latest(b.count).data;
            for (let i = 0; i < 2 * n; i++) assert.ok(Math.abs(x[i] - y[i]) < 1e-5, `${C.name} sample ${i >> 1}`);
        }
    });
    it('should shift and mute the analytic spectrum as it does the samples', () => {
        const peak = (u) => {
            const g = new block.Graph();
            g.add("t", tone()).add("u", u, ["t"]);
            const b = g.spectrum(1024).get("u")[0], s = b.signal;
            let k = 0;
            for (let i = 1; i < s.length; i++) if (s[i] > s[k]) k = i;
            return { hz: (k - 512) * b.meta.Fs / 1024, total: s.reduce((a, v) => a + v, 0) };
        };
        const u = new block.LnbReference({ reference: "unconnected", freeRunPpm: 10, oscillatorHz: 10e9 });
        assert.ok(Math.abs(peak(u).hz + 100e3) < 1e3, `${peak(u).hz}`);
        u.set("onLoss", "mute");
        assert.equal(peak(u).total, 0);
    });
});

describe("rsl.block station unit oscillators", () => {
    const FS = 1e6, LOCKED = { reference: "external", onLoss: "free-run", clock: false };
    /** the phase of a carrier at 0 Hz after `u` */
    const phase = (u, n = 1 << 14, chunk = n) => {
        const g = new block.Graph();
        g.add("t", tone()).add("u", u, ["t"]);
        const p = g.probe("u", n);
        g.run(n, chunk);
        const d = p.latest(n).data;
        return Float64Array.from({ length: p.count }, (_, i) => Math.atan2(d[2 * i + 1], d[2 * i]));
    };
    const meanSquare = (make) => {
        let sum = 0;
        for (let s = 1; s <= 20; s++) sum += phase(make(s)).reduce((a, v) => a + v * v, 0) / (1 << 14);
        return sum / 20;
    };
    /** the power (dBm) near `hz` of a tone at `offset` through `u`, sampled and analytic */
    const lines = (u, offset, hz) => {
        const make = () => {
            const g = new block.Graph();
            g.add("t", new block.ToneSource({ fc: 0, offset, Fs: FS, powerDbm: 0 })).add("u", u, ["t"]);
            return g;
        };
        const g = make(), p = g.probe("u", 1 << 15);
        g.run(1 << 15, 4096);
        const s = p.psd({ nfft: 4096 });
        const sampled = s.freq.reduce((a, f, k) => a + (Math.abs(f - hz) < 5e3 ? 10 ** (s.dbmPerHz[k] / 10) * FS / 4096 : 0), 0);
        u.reset();
        const b = make().spectrum(512).get("u")[0], total = block.psdTotal(b);
        let analytic = 0;
        for (let k = -2; k <= 2; k++) analytic += total[256 + Math.round(hz / FS * 512) + k] * FS / 512;
        return [10 * Math.log10(sampled), 10 * Math.log10(analytic) + 30];
    };
    const near = (a, b, tol, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} is not within ${tol} of ${b}`);

    it('should give every unit the shared oscillator settings, off', () => {
        for (const C of UNITS) {
            const names = C.params.map((p) => p.name);
            for (const p of block.oscillatorParams({ phaseNoise: false })) assert.ok(names.includes(p.name), `${C.name} ${p.name}`);
            assert.equal(C.params.find((p) => p.name === "phaseNoise").default, false);
        }
    });
    it('should follow its own mask at its synthesizer frequency, floored by the reference when locked', () => {
        for (const C of UNITS) {
            const make = (s) => new C({ ...LOCKED, phaseNoise: true, loType: "dro", seed: s, oscillatorHz: 10e9 });
            near(Math.sqrt(meanSquare(make)) / block.integratedPhaseNoise(block.DRO_PHASE_NOISE, 1, FS / 2), 1, 0.25, C.name);
        }
        // at 100 GHz the multiplied reference is far above a PLL's own noise inside the loop
        const make = (reference) => (s) => new block.LnbReference({ ...LOCKED, reference, freeRunPpm: 0, phaseNoise: true, seed: s, oscillatorHz: 1e12 });
        assert.ok(meanSquare(make("external")) > 3 * meanSquare(make("unconnected")));
    });
    it('should add its own error to the reference\'s, in carrier and symbol clock', () => {
        const u = new block.ModulatorReference({ reference: "unconnected", freeRunPpm: 3, ppm: 2, oscillatorHz: 1e9 });
        assert.deepEqual([u.status().offsetHz, u.status().clockPpm], [5000, 5]);
        near(frequency(run(u)), 5000, 1);
        const d = new block.DemodulatorReference({ reference: "external", ppm: 2, oscillatorHz: 1e9 });
        assert.deepEqual([d.status().offsetHz, d.status().clockPpm], [-2000, -2]);
    });
    it('should let drift move the carrier but not the symbol clock', () => {
        const u = new block.ModulatorReference({ reference: "external", driftPpmPerS: 1000, oscillatorHz: 1e9 });
        const p = run(u, 4096, 1 << 15);
        assert.equal(p.count, 1 << 15);
        assert.equal(u.status().clockPpm, 0);
        near(frequency(p), 1000 * 1e3 * (1 << 14) / FS, 50);
    });
    it('should show a spur in both paths', () => {
        for (const C of UNITS) {
            const u = new C({ ...LOCKED, spurHz: 125e3, spurDbc: -30 });
            for (const v of lines(u, 0, 125e3)) near(v, -30, 0.7, C.name);
        }
    });
    it('should put the I/Q image and leak on the modulator, and the DC offset on the demodulator', () => {
        const g = 10 ** (1 / 20), image = 10 * Math.log10((1 - 2 * g + g * g) / 4);
        const mod = new block.ModulatorReference({ ...LOCKED, iqGainDb: 1, loLeakDbm: -25 });
        for (const v of lines(mod, 125e3, -125e3)) near(v, image, 0.3, "image");
        for (const v of lines(mod, 125e3, 0)) near(v, -25, 0.3, "leak");
        const demod = new block.DemodulatorReference({ ...LOCKED, iqGainDb: 1, dcDbm: -22 });
        for (const v of lines(demod, 125e3, -125e3)) near(v, image, 0.3, "image");
        for (const v of lines(demod, 125e3, 0)) near(v, -22, 0.3, "dc");
        // the demodulator's DC does not move with its oscillator, the modulator's leak does
        for (const v of lines(new block.DemodulatorReference({ ...LOCKED, ppm: 50, oscillatorHz: 1e9, dcDbm: -22 }), 125e3, 0)) near(v, -22, 0.3);
        for (const v of lines(new block.ModulatorReference({ ...LOCKED, ppm: 50, oscillatorHz: 1e9, loLeakDbm: -25 }), 125e3, 50e3)) near(v, -25, 0.3);
    });
    it('should give nothing at all while muted', () => {
        const u = new block.ModulatorReference({ reference: "unconnected", onLoss: "mute", loLeakDbm: -10, phaseNoise: true });
        assert.equal(run(u).power().watts, 0);
    });
    it('should not depend on chunk size with every flaw on', () => {
        for (const C of UNITS) {
            const make = () => new C({ ...LOCKED, phaseNoise: true, loType: "dro", ppm: 1, driftPpmPerS: 2, spurHz: 3e3, spurDbc: -30,
                oscillatorHz: 1e9, seed: 4 });
            const a = phase(make(), 1 << 13), b = phase(make(), 1 << 13, 37);
            b.forEach((v, i) => near(v, a[i], 1e-5, `${C.name} ${i}`));
        }
    });
});
