// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";
import * as modem from "@rsl/modem";
import { ndarray } from "@rsl/ndarray";

/** QPSK/QAM link with a channel in between, returning the error ratio and the modulation error ratio */
function link({ modulation = "16qam", channel = {}, filter, equalizer }) {
    const L = new modem.LinkFormat({ modulation }), g = new block.Graph();
    const b = {
        src: new modem.BitSource({ pattern: "random" }), frm: null, enc: new modem.Encoder(L), fr: new modem.Framer(L), map: new modem.SymbolMapper(L),
        shp: new modem.PulseShaper({ fc: 70e6 }), ch: new modem.Impairments({ noise: false, ...channel }),
        filt: new block.BandFilter({ centerHz: 70e6, bandwidthHz: 1e9, insertionLossDb: 0, ...filter }),
        agc: new modem.RxAgc(), mf: new modem.MatchedFilter(), tim: new modem.TimingRecovery(),
        eq: new modem.Equalizer(L, { enabled: false, ...equalizer }), car: new modem.CarrierRecovery(L), fs: new modem.FrameSync(L),
        dem: new modem.Demapper(L), dec: new modem.Decoder(L),
    };
    delete b.frm;
    let prev;
    for (const [id, x] of Object.entries(b)) { g.add(id, x, prev ? [prev] : []); prev = id; }
    b.ber = new modem.BerMeter();
    g.add("ber", b.ber, ["src", "dec"]);
    for (let i = 0; i < 60; i++) g.step(6000);
    b.ber.clearStats();
    for (let i = 0; i < 40; i++) g.step(6000);
    return { ber: b.ber.stats.errors / b.ber.stats.bits, mer: b.dem.merDb, bits: b.ber.stats.bits, b };
}

describe("equalizer", () => {
    it('should undo an echo', () => {
        const channel = { echoDb: -10, echoSymbols: 1.5, echoPhaseDeg: 60 };
        const off = link({ channel }), on = link({ channel, equalizer: { enabled: true, taps: 21 } });
        assert.ok(on.mer > off.mer + 6, `${off.mer} -> ${on.mer}`);
        assert.equal(on.ber, 0);
    });
    it('should undo group delay distortion', () => {
        const filter = { bandwidthHz: 5e5, order: 4, edgeDelayNs: 9000, taps: 255 };       // about 255 ksym/s
        const flat = link({ filter: { ...filter, edgeDelayNs: 0 } }), off = link({ filter }), on = link({ filter, equalizer: { enabled: true, taps: 21 } });
        assert.ok(off.mer < flat.mer - 10, `delay costs MER: ${flat.mer} -> ${off.mer}`);
        assert.ok(on.mer > off.mer + 5, `${off.mer} -> ${on.mer}`);
    });
    it('should refine in decision-directed mode, half-symbol spaced', () => {
        const x = dsp.map(new dsp.RNG(2).bits(40000), dsp.constellation("qpsk"));
        const two = dsp.upsample(x, 2), h = new dsp.FIR([0.2, 1, 0.5, 0.15]);
        const eq = new dsp.Equalizer(dsp.constellation("qpsk").points, 15, 0.005, "cma", 2);
        eq.process(h.process(two));
        assert.ok(eq.trace.error.slice(-2000).reduce((a, v) => a + v, 0) / 2000 < 0.1);
    });
});

describe("group delay in the RF filter", () => {
    const delayAt = (offset, p) => {
        // phase of the filtered tone at two nearby frequencies gives the group delay
        const Fs = 100e6, phase = (f) => {
            const filter = new block.BandFilter({ centerHz: 1e9, bandwidthHz: 20e6, order: 2, insertionLossDb: 0, ...p });
            const tone = new block.ToneSource({ Fs, fc: 1e9, offset: f, powerDbm: 30 }).generate(4096);
            const y = filter.process1(tone).data, x = tone.data, i = 4000;
            return Math.atan2(y.data[2 * i + 1] * x.data[2 * i] - y.data[2 * i] * x.data[2 * i + 1], y.data[2 * i] * x.data[2 * i] + y.data[2 * i + 1] * x.data[2 * i + 1]);
        };
        let d = phase(offset + 2e5) - phase(offset - 2e5);
        d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
        return -d / (2 * Math.PI * 4e5);
    };
    it('should follow the requested parabola', () => {
        const p = { edgeDelayNs: 100 };
        const extra = delayAt(8e6, p) - delayAt(0, p);
        assert.ok(Math.abs(extra - 64e-9) < 8e-9, `${extra}`);
        assert.ok(Math.abs(delayAt(8e6, {}) - delayAt(0, {})) < 2e-9, "linear phase without it");
    });
});

describe("overlap-save FIR", () => {
    it('should equal direct convolution for any chunking', () => {
        const rng = new dsp.RNG(8), h = Float64Array.from({ length: 129 }, () => rng.normal() / 10);
        for (const dtype of ["cf64", "f64"]) {
            const n = 5000, x = new ndarray(n, { dtype });
            for (let i = 0; i < x.data.length; i++) x.data[i] = rng.normal();
            const fast = new dsp.FIR(h), whole = fast.process(x);
            // chunks shorter than the filter take the direct path
            const slow = new dsp.FIR(h), parts = [];
            for (let at = 0; at < n; at += 100) parts.push(...slow.process(x.slice(at, Math.min(n, at + 100))).data);
            const mixed = new dsp.FIR(h), m = [...mixed.process(x.slice(0, 1000)).data, ...mixed.process(x.slice(1000, 1050)).data, ...mixed.process(x.slice(1050, n)).data];
            for (let i = 0; i < whole.data.length; i++) {
                assert.ok(Math.abs(whole.data[i] - parts[i]) < 1e-9, `${dtype} ${i}`);
                assert.ok(Math.abs(m[i] - parts[i]) < 1e-9, `${dtype} mixed ${i}`);
            }
        }
    });
});

describe("decision-feedback equalizer", () => {
    const run = (feedbackLength) => {
        const points = dsp.constellation("qpsk").points, x = dsp.map(new dsp.RNG(5).bits(80000), dsp.constellation("qpsk"));
        const y = new dsp.FIR([1, 0.6, 0.35]).process(x);                      // echoes that trail the symbol
        const eq = new dsp.Equalizer(points, 3, 0.01, "dd", 1, feedbackLength);
        eq.process(y.slice(0, 20000));                         // let it settle
        eq.process(y);
        return eq.trace.error.slice(-4000).reduce((a, v) => a + v, 0) / 4000;
    };
    it('should cancel trailing echoes that a short linear filter cannot', () => {
        const linear = run(0), feedback = run(2);
        assert.ok(feedback < linear / 4, `error ${linear} -> ${feedback}`);
        assert.ok(feedback < 0.01, `${feedback}`);
    });
    it('should be a plain linear equalizer without feedback taps, and give the same output whatever the chunking', () => {
        const points = dsp.constellation("qpsk").points, x = dsp.map(new dsp.RNG(6).bits(8000), dsp.constellation("qpsk"));
        const y = new dsp.FIR([1, 0.4]).process(x);
        const a = new dsp.Equalizer(points, 5, 0.01, "dd", 1, 2), b = new dsp.Equalizer(points, 5, 0.01, "dd", 1, 2);
        const whole = a.process(y).data, parts = [];
        for (let i = 0; i < y.size; i += 777) parts.push(...b.process(y.slice(i, Math.min(y.size, i + 777))).data);
        assert.deepEqual(Array.from(whole), parts);
    });
});
