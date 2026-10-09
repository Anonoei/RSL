// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";
import * as block from "@rsl/block";
import { assertClose } from "../../../tests/helpers.js";

const dbm = (p) => 10 * Math.log10(p) + 30;

describe("rsl.block parameters", () => {
    it('should expose the schema and defaults', () => {
        const g = new block.Gain();
        assert.equal(g.get("gainDb"), 0);
        assert.equal(block.Gain.params[0].unit, "dB");
        assert.deepEqual(new block.ModSource().specs().map(s => s.name).slice(0, 2), ["modulation", "symbolRate"]);
    });
    it('should validate values', () => {
        const m = new block.ModSource();
        assert.throws(() => m.set("beta", 2), /above maximum/);
        assert.throws(() => m.set("sps", 2.5), /integer/);
        assert.throws(() => m.set("modulation", "foo"), /one of/);
        assert.throws(() => m.set("nope", 1), /unknown parameter/);
        assert.throws(() => new block.Gain({ gainDb: NaN }), /finite/);
        assert.equal(new block.Gain({ gainDb: 3 }).get("gainDb"), 3);
    });
    it('should describe every block', () => {
        for (const b of [new block.ToneSource(), new block.ModSource(), new block.Gain(), new block.Awgn(), new block.FreqShift(), new block.Sum(), new block.FIRBlock([1])]) {
            const d = b.describe();
            assert.ok(d.name && d.summary);
        }
    });
});

describe("rsl.block graph", () => {
    it('should reject bad wiring', () => {
        const g = new block.Graph().add("src", new block.ToneSource());
        assert.throws(() => g.add("src", new block.Gain(), ["src"]), /duplicate/);
        assert.throws(() => g.add("a", new block.Gain(), ["missing"]), /does not exist/);
        assert.throws(() => g.add("b", new block.Gain(), []), /takes 1 input/);
        assert.throws(() => g.add("c", new block.Sum(), []), /takes 1-64/);
        assert.throws(() => g.add("d", new block.ToneSource(), ["src"]), /takes 0/);
    });
    it('should track absolute sample position and propagate meta', () => {
        const g = new block.Graph();
        g.chain([["src", new block.ToneSource({ fc: 14e9, Fs: 1e6 })], ["g", new block.Gain({ gainDb: 10 })]]);
        const p = g.probe("g");
        g.run(3000, 1000);
        assert.equal(p.meta.pos, 2000);
        assert.equal(p.meta.fc, 14e9);
        assert.equal(p.count, 3000);
    });
    it('should apply a parameter change at the next chunk', () => {
        const g = new block.Graph();
        g.chain([["src", new block.ToneSource({ powerDbm: 0 })], ["g", new block.Gain()]]);
        const p = g.probe("g");
        g.step(2000);
        assert.ok(Math.abs(p.power().dbm) < 1e-3);
        g.setParam("g", "gainDb", -20);
        g.step(2000);
        assert.ok(Math.abs(p.power(2000).dbm + 20) < 1e-3, `${p.power(2000).dbm}`);
    });
    it('should combine branches (DAG) with Sum', () => {
        const g = new block.Graph();
        g.add("a", new block.ToneSource({ offset: 100e3, powerDbm: -10 }));
        g.add("b", new block.ToneSource({ offset: -200e3, powerDbm: -10 }));
        g.add("sum", new block.Sum(), ["a", "b"]);
        const p = g.probe("sum");
        g.run(8192);
        const r = p.power(8192);
        assert.ok(Math.abs(r.dbm - (-10 + 3.0103)) < 0.01, `${r.dbm}`);   // two uncorrelated equal tones
        const s = p.psd({ nfft: 1024 });
        const top = Array.from(s.dbmPerHz).map((v, i) => [v, i]).sort((x, y) => y[0] - x[0]).slice(0, 6).map(x => s.freq[x[1]]);
        assert.ok(top.some(f => Math.abs(f - 100e3) < 2e3) && top.some(f => Math.abs(f + 200e3) < 2e3));
    });
    it('should reset streaming state', () => {
        const g = new block.Graph();
        g.chain([["src", new block.ModSource()], ["n", new block.Awgn()]]);
        const p = g.probe("n");
        g.step(500);
        const first = Array.from(p.latest().data);
        g.reset();
        g.step(500);
        assert.deepEqual(Array.from(p.latest().data), first);
    });
});

describe("rsl.block streaming", () => {
    function build() {
        const g = new block.Graph();
        g.chain([
            ["src", new block.ModSource({ modulation: "16qam", sps: 4, seed: 9, powerDbm: -20 })],
            ["amp", new block.Gain({ gainDb: 7 })],
            ["noise", new block.Awgn({ noiseDbm: -50, seed: 4 })],
            ["lpf", new block.FIRBlock(dsp.firwin(41, 0.4))],
            ["shift", new block.FreqShift({ shiftHz: 12345 })],
        ]);
        return [g, g.probe("shift", 1 << 17)];
    }
    it('should give identical output regardless of chunking', () => {
        const [g1, p1] = build(); g1.run(20000, 20000);
        const ref = Array.from(p1.latest().data);
        for (const chunk of [1, 7, 333, 4096]) {
            const [g, p] = build();
            g.run(20000, chunk);
            assertClose(Array.from(p.latest().data), ref, { rtol: 1e-9, atol: 1e-9 }, `chunk ${chunk}`);
        }
    });
    it('should produce the requested source power', () => {
        const g = new block.Graph();
        g.add("src", new block.ModSource({ modulation: "64qam", powerDbm: -13, sps: 8 }));
        const p = g.probe("src", 1 << 16);
        g.run(60000);
        assert.ok(Math.abs(p.power().dbm + 13) < 0.15, `${p.power().dbm}`);
    });
    it('should match noise power', () => {
        const g = new block.Graph();
        g.chain([["z", new block.ToneSource({ powerDbm: -300 })], ["n", new block.Awgn({ noiseDbm: -40 })]]);
        const p = g.probe("n", 1 << 17);
        g.run(100000);
        assert.ok(Math.abs(p.power().dbm + 40) < 0.1);
    });
});

describe("rsl.block probes", () => {
    it('should place a tone at its absolute RF frequency', () => {
        const g = new block.Graph().add("t", new block.ToneSource({ fc: 14.25e9, offset: 100e3, Fs: 1e6 }));
        const p = g.probe("t");
        g.run(16384);
        const s = p.psd({ nfft: 1024 });
        const pk = s.dbmPerHz.indexOf(Math.max(...s.dbmPerHz));
        assert.ok(Math.abs(s.freq[pk] - (14.25e9 + 100e3)) < 1e3, `${s.freq[pk]}`);
        // integrated power is the tone power (0 dBm)
        const total = Array.from(s.dbmPerHz).reduce((a, v) => a + 10 ** ((v - 30) / 10), 0) * s.rbw;
        assert.ok(Math.abs(dbm(total)) < 0.3, `${dbm(total)}`);
    });
    it('should mirror the axis for inverted spectra', () => {
        const mk = (inverted) => {
            const p = new block.Probe(4096);
            const x = new dsp.NCO().generate(4096, 100e3, 1e6, "cf32");
            p.push({ data: x, meta: block.makeMeta({ Fs: 1e6, fc: 5e9, inverted }) });
            const s = p.psd({ nfft: 512 });
            return s.freq[s.dbmPerHz.indexOf(Math.max(...s.dbmPerHz))];
        };
        assert.ok(Math.abs(mk(false) - (5e9 + 100e3)) < 3e3);
        assert.ok(Math.abs(mk(true) - (5e9 - 100e3)) < 3e3);
    });
    it('should show a passband waveform with the signal as its envelope', () => {
        const g = new block.Graph().add("t", new block.ToneSource({ offset: 0, powerDbm: 0, Fs: 1e6 }));
        const p = g.probe("t");
        g.step(4096);
        const pb = p.passband(1024, 250e3);
        let peak = 0;
        for (const v of pb.y) peak = Math.max(peak, Math.abs(v));
        assert.ok(Math.abs(peak - Math.sqrt(1e-3)) < 1e-6);                 // amplitude sqrt(1 mW)
        assert.equal(pb.displayCarrier, 250e3);
    });
    it('should recover transmitted bits from the constellation after a matched filter', () => {
        const span = 16, sps = 8, seed = 5;
        const g = new block.Graph();
        g.chain([
            ["tx", new block.ModSource({ modulation: "qpsk", sps, spanSymbols: span, seed })],
            ["mf", new block.FIRBlock(dsp.rrc(span * sps + 1, { sps, beta: 0.35 }))],
        ]);
        const p = g.probe("mf", 1 << 18);
        g.run(8 * 2000);
        const { i, q } = p.constellation();
        const c = dsp.constellation("qpsk");
        const syms = new rsl.ndarray(i.length, { dtype: "cf64" });
        let pw = 0;
        for (let k = 0; k < i.length; k++) { pw += i[k] ** 2 + q[k] ** 2; }
        const norm = Math.sqrt(pw / i.length);
        for (let k = 0; k < i.length; k++) { syms.data[2 * k] = i[k] / norm; syms.data[2 * k + 1] = q[k] / norm; }
        const rx = dsp.demap(syms, c);
        const tx = new dsp.RNG(seed).bits(2 * 2000 + 2 * span);
        const lo = 2 * span * 2, hi = 2 * 1900;                      // skip start-up transient
        assert.deepEqual(Array.from(rx.slice(lo, hi)), Array.from(tx.slice(lo - 2 * span, hi - 2 * span)));
    });
    it('should build an eye diagram and CCDF', () => {
        const g = new block.Graph().add("tx", new block.ModSource({ modulation: "16qam", sps: 8 }));
        const p = g.probe("tx", 1 << 16);
        g.run(20000);
        const e = p.eye({ spans: 2, traces: 50 });
        assert.equal(e.traces.length, 50);
        assert.equal(e.samplesPerTrace, 16);
        const cc = p.ccdf();
        assert.equal(cc.prob[0] > 0.2, true);
        assert.ok(cc.prob[cc.prob.length - 1] < 0.001);
        assert.ok(p.power().paprDb > 3 && p.power().paprDb < 12);
    });
    it('should report AM/AM between two probes', () => {
        const g = new block.Graph();
        g.chain([["s", new block.ModSource({ powerDbm: -10 })], ["g", new block.Gain({ gainDb: 6 })]]);
        const a = g.probe("s"), b = g.probe("g");
        g.run(4096);
        const r = block.Probe.amam(a, b, 2048);
        for (let k = 100; k < 200; k++) {
            if (r.pinDbm[k] > -60) { assert.ok(Math.abs(r.poutDbm[k] - r.pinDbm[k] - 6) < 1e-3); assert.ok(Math.abs(r.phaseDeg[k]) < 1e-3); }
        }
    });
});
