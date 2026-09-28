// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";
import { loadGolden, assertClose } from "../../../tests/helpers.js";

const g = loadGolden("dsp");
const arr = (a) => Array.from(a.data);
const T = { rtol: 1e-9, atol: 1e-12 };

/** run `block.process` over x whole and in random chunks; results must be identical */
function chunkInvariant(make, x, seed = 7) {
    const whole = make().process(x);
    const blk = make();
    const rng = new dsp.RNG(seed);
    const parts = [];
    for (let i = 0; i < x.size;) {
        const n = Math.min(x.size - i, rng.int(0, 40));
        parts.push(blk.process(x.slice(i, i + n)));
        i += n;
    }
    const joined = Array.from(parts.flatMap(p => Array.from(p.data)));
    assertClose(joined, arr(whole), { rtol: 1e-12, atol: 1e-12 }, "chunked");
}

describe("rsl.dsp windows vs scipy", () => {
    for (const [name, v] of Object.entries(g.windows)) {
        it(`should match ${name}`, () => {
            const opts = name === "kaiser" ? { beta: 8.6 } : {};
            assertClose(arr(dsp.window(name, 33, opts)), v.sym, T, "sym");
            if (v.per) assertClose(arr(dsp.window(name, 32, { ...opts, sym: false })), v.per, T, "periodic");
        });
    }
});

describe("rsl.dsp filter design", () => {
    it('should match scipy firwin', () => {
        assertClose(arr(dsp.firwin(51, 0.3)), g.firwin.lowpass, T, "lowpass");
        assertClose(arr(dsp.firwin(51, [0.2, 0.4], { window: "hann", passZero: false })), g.firwin.bandpass, T, "bandpass");
        assertClose(arr(dsp.firwin(51, 0.25, { window: ["kaiser", 8.0], passZero: false })), g.firwin.highpass, T, "highpass");
        assertClose(arr(dsp.firwin(41, 1e3, { window: "blackman", fs: 8e3 })), g.firwin.lowpass_fs, T, "fs");
    });
    const f32 = { rtol: 1e-6, atol: 1e-7 };
    it('should match RPPS rc / rrc, including the singular taps', () => {
        assertClose(arr(dsp.rrc(101, { sps: 4, beta: 0.35 })), g.pulses.rrc_101_4_035, f32, "rrc");
        assertClose(arr(dsp.rrc(65, { sps: 4, beta: 0.25 })), g.pulses.rrc_65_4_025, f32, "rrc singular");
        assertClose(arr(dsp.rc(101, { sps: 4, beta: 0.35 })), g.pulses.rc_101_4_035, f32, "rc");
        assertClose(arr(dsp.rc(65, { sps: 4, beta: 0.5 })), g.pulses.rc_65_4_05, f32, "rc singular");
    });
});

describe("rsl.dsp streaming filters", () => {
    it('should match lfilter (FIR, real + complex)', () => {
        const h = g.fir.h;
        assertClose(arr(new dsp.FIR(h).process(new rsl.ndarray(g.fir.x, { dtype: "f64" }))), g.fir.y, T, "real");
        assertClose(arr(new dsp.FIR(h).process(new rsl.ndarray(g.fir.xc, { dtype: "cf64" }))), g.fir.yc, T, "complex");
    });
    it('should match lfilter (IIR, real + complex)', () => {
        const mk = () => new dsp.IIR(g.iir.b, g.iir.a);
        assertClose(arr(mk().process(new rsl.ndarray(g.iir.x, { dtype: "f64" }))), g.iir.y, T, "real");
        assertClose(arr(mk().process(new rsl.ndarray(g.iir.xc, { dtype: "cf64" }))), g.iir.yc, T, "complex");
    });
    it('should be chunk invariant', () => {
        const xr = new rsl.ndarray(g.fir.x, { dtype: "f64" }), xc = new rsl.ndarray(g.fir.xc, { dtype: "cf64" });
        chunkInvariant(() => new dsp.FIR(g.fir.h), xr);
        chunkInvariant(() => new dsp.FIR(g.fir.h), xc);
        chunkInvariant(() => new dsp.IIR(g.iir.b, g.iir.a), xr);
        chunkInvariant(() => new dsp.IIR(g.iir.b, g.iir.a), xc);
    });
    it('should be chunk invariant when taps outnumber the chunk', () => {
        chunkInvariant(() => new dsp.FIR(new Array(64).fill(1/64)), new rsl.ndarray(g.fir.x, { dtype: "f64" }), 3);
    });
});

describe("rsl.dsp special functions", () => {
    it('should match scipy.special', () => {
        const rel = { rtol: 1e-10, atol: 1e-300 };
        assertClose(g.special.x.map(dsp.special.erfc), g.special.erfc, rel, "erfc");
        assertClose(g.special.x.map(dsp.special.erf), g.special.erf, { rtol: 1e-12, atol: 1e-14 }, "erf");
        assertClose(g.special.x.map(dsp.special.i0), g.special.i0, { rtol: 1e-12 }, "i0");
    });
});

describe("rsl.dsp bits and mapping", () => {
    it('should generate PRBS7/PRBS9 matching a reference LFSR', () => {
        assert.deepEqual(Array.from(dsp.scram.prbs(7, 254)), g.prbs7);
        assert.deepEqual(Array.from(dsp.scram.prbs(9, 1022)), g.prbs9);
        assert.equal(dsp.scram.prbs(7, 127).reduce((a, b) => a + b, 0), 64);
    });
    it('should apply Galois toggle taps (regression: toggle was ignored)', () => {
        const l = new dsp.scram.GaloisRight([0, 0, 1], [1, 1, 0]);
        assert.deepEqual(l.toggle, [1, 1, 0]);
        assert.equal(l.get_bit(), 1);          // last bit 1: shift to [0,0,0], then xor toggle
        assert.deepEqual(l.lfsr, [1, 1, 0]);
    });
    it('should be reproducible with a seeded RNG', () => {
        const a = new dsp.RNG(42), b = new dsp.RNG(42);
        for (let i = 0; i < 10; i++) assert.equal(a.normal(), b.normal());
        assert.notEqual(new dsp.RNG(1).uniform(), new dsp.RNG(2).uniform());
    });
    it('should have unit average power in every constellation', () => {
        for (const name of ["bpsk", "qpsk", "8psk", "16psk", "16qam", "64qam", "256qam"]) {
            const c = dsp.constellation(name), M = 1 << c.bitsPerSymbol;
            let p = 0;
            for (let i = 0; i < M; i++) p += c.points[2 * i] ** 2 + c.points[2 * i + 1] ** 2;
            assert.ok(Math.abs(p / M - 1) < 1e-12, `${name}: ${p / M}`);
        }
    });
    it('should be Gray coded (nearest neighbours differ by one bit)', () => {
        for (const name of ["8psk", "16qam", "64qam"]) {
            const c = dsp.constellation(name), M = 1 << c.bitsPerSymbol;
            for (let a = 0; a < M; a++) {
                let dmin = Infinity;
                for (let b = 0; b < M; b++) if (a !== b) dmin = Math.min(dmin, Math.hypot(c.points[2*a]-c.points[2*b], c.points[2*a+1]-c.points[2*b+1]));
                for (let b = 0; b < M; b++) {
                    if (a === b) continue;
                    const d = Math.hypot(c.points[2*a]-c.points[2*b], c.points[2*a+1]-c.points[2*b+1]);
                    if (d < dmin * 1.001) { const x = a ^ b; assert.equal(x & (x - 1), 0, `${name} ${a}-${b}`); }
                }
            }
        }
    });
    it('should map and demap round-trip', () => {
        const rng = new dsp.RNG(3);
        for (const name of ["bpsk", "qpsk", "8psk", "16qam", "256qam"]) {
            const c = dsp.constellation(name), bits = rng.bits(c.bitsPerSymbol * 200);
            assert.deepEqual(dsp.demap(dsp.map(bits, c), c), bits);
        }
    });
});

describe("rsl.dsp NCO, noise, metrics", () => {
    it('should keep NCO phase continuous across calls', () => {
        const a = new dsp.NCO().generate(100, 1234, 48000, "cf64");
        const n = new dsp.NCO();
        const b = n.generate(37, 1234, 48000, "cf64").concat(n.generate(63, 1234, 48000, "cf64"));
        assertClose(arr(b), arr(a), { rtol: 0, atol: 1e-12 });
    });
    it('should shift a tone to the right frequency', () => {
        const x = new dsp.NCO().generate(64, 8, 64, "cf64");   // 8 Hz tone
        const y = new dsp.NCO().mix(x, 4, 64);                  // -> 12 Hz
        const want = new dsp.NCO().generate(64, 12, 64, "cf64");
        assertClose(arr(y), arr(want), { rtol: 0, atol: 1e-12 });
    });
    it('should generate noise with the requested power', () => {
        const n = dsp.noise(200000, 2.5, new dsp.RNG(11), "cf64");
        assert.ok(Math.abs(dsp.metrics.power(n) / 2.5 - 1) < 0.01);
        assert.ok(Math.abs(n.real.mean()) < 0.01);
        assert.ok(Math.abs(n.real.mean()) < 0.01 && Math.abs(dsp.metrics.power(n.real) / 1.25 - 1) < 0.02);
    });
    it('should measure QPSK BER in AWGN within 3 sigma of theory', () => {
        const c = dsp.constellation("qpsk"), rng = new dsp.RNG(21);
        const nbits = 400000, bits = rng.bits(nbits), tx = dsp.map(bits, c);
        for (const ebn0 of [2, 4, 6]) {
            const n0 = 1 / dsp.metrics.fromDb(ebn0) / 2;      // Es = 1, Eb = 1/2 -> N0 = Eb/(Eb/N0)
            const rx = dsp.awgn(tx, n0, rng);
            const meas = dsp.metrics.ber(bits, dsp.demap(rx, c));
            const th = dsp.metrics.theoryBer("qpsk", ebn0);
            const sigma = Math.sqrt(th * (1 - th) / nbits);
            assert.ok(Math.abs(meas - th) < 3 * sigma, `Eb/N0=${ebn0}: ${meas} vs ${th}`);
        }
    });
});

describe("rsl.dsp spectrum", () => {
    for (const [tag, dtype] of [["c", "cf64"], ["r", "f64"]]) {
        it(`should match scipy.signal.welch (${dtype})`, () => {
            const w = g["welch_" + tag];
            const r = dsp.welch(new rsl.ndarray(w.x, { dtype }), { fs: 250, nperseg: 128, noverlap: 64 });
            assertClose(Array.from(r.freq), w.freq, { rtol: 1e-12, atol: 1e-12 }, "freq");
            assertClose(Array.from(r.psd), w.psd, { rtol: 1e-9, atol: 1e-15 }, "psd");
        });
    }
    it('should put a tone at its frequency and integrate to its power', () => {
        const fs = 1000, x = new dsp.NCO().generate(4096, 125, fs, "cf64").mul(2);   // power 4
        const { freq, psd } = dsp.welch(x, { fs, nperseg: 512 });
        const pk = psd.indexOf(Math.max(...psd));
        assert.ok(Math.abs(freq[pk] - 125) < fs / 512);
        const total = psd.reduce((a, b) => a + b, 0) * (fs / 512);
        assert.ok(Math.abs(total / 4 - 1) < 0.02, `${total}`);
    });
});

describe("rsl.dsp resampling vs scipy", () => {
    const x = new rsl.ndarray(g.upfirdn.x, { dtype: "f64" }), xc = new rsl.ndarray(g.upfirdn.xc, { dtype: "cf64" });
    for (const [key, v] of Object.entries(g.upfirdn.cases)) {
        const [up, down] = key.split("_").map(Number);
        it(`should match upfirdn (up=${up}, down=${down})`, () => {
            assertClose(arr(dsp.upfirdn(g.upfirdn.h, x, up, down)), v.y, T, "real");
            assertClose(arr(dsp.upfirdn(g.upfirdn.h, xc, up, down)), v.yc, T, "complex");
        });
        it(`should stream a prefix of upfirdn for any chunking (up=${up}, down=${down})`, () => {
            const full = arr(dsp.upfirdn(g.upfirdn.h, xc, up, down));
            const make = () => new dsp.Resampler(up, down, g.upfirdn.h);
            const whole = arr(make().process(xc));
            assertClose(whole, full.slice(0, whole.length), T, "prefix");
            assert.ok(whole.length >= full.length - 2 * (Math.ceil(23 / down) + 1), "streams most of the output");
            chunkInvariant(make, xc, up + down);
        });
    }
    for (const [key, y] of Object.entries(g.resample_poly.cases)) {
        const [up, down] = key.split("_").map(Number);
        it(`should match resample_poly (${up}/${down})`, () => {
            const r = dsp.resamplePoly(new rsl.ndarray(g.resample_poly.x, { dtype: "f64" }), up, down);
            assertClose(arr(r), y, { rtol: 1e-8, atol: 1e-10 }, "resample_poly");
        });
    }
    it('should interpolate fractionally (Farrow) and be chunk invariant', () => {
        const f = 0.05, n = 500, step = 1.0003, start = 0.4;
        const t = new rsl.ndarray(n, { dtype: "cf64" });
        for (let i = 0; i < n; i++) { t.data[2 * i] = Math.cos(2 * Math.PI * f * i); t.data[2 * i + 1] = Math.sin(2 * Math.PI * f * i); }
        const y = new dsp.FarrowResampler(step, start).process(t);
        for (let m = 2; m < y.size; m++) {
            const p = start + m * step;
            assert.ok(Math.abs(y.data[2 * m] - Math.cos(2 * Math.PI * f * p)) < 2e-3 && Math.abs(y.data[2 * m + 1] - Math.sin(2 * Math.PI * f * p)) < 2e-3, `m=${m}`);
        }
        assert.ok(y.size > n - 5 && y.size < n);
        chunkInvariant(() => new dsp.FarrowResampler(step, start), t, 4);
    });
});

describe("rsl.dsp shaped noise and sequences", () => {
    it('should match scipy firwin2', () => {
        assertClose(arr(dsp.firwin2(31, [0, .3, .5, 1], [1, 1, .1, 0])), g.firwin2.a, T, "a");
        assertClose(arr(dsp.firwin2(101, [0, .1, .2, .6, 1], [1, .5, .25, .01, .001], { window: "blackman" })), g.firwin2.b, T, "b");
        assertClose(arr(dsp.firwin2(64, [0, 1000, 2000], [0, 1, 0], { window: "hann", fs: 4000 })), g.firwin2.c, T, "fs");
    });
    it('should shape noise to the requested spectrum', () => {
        // low-pass shaped noise: strong below 0.1*Nyquist, ~60 dB down above 0.5*Nyquist
        const cn = new dsp.ColoredNoise(255, [0, 0.1, 0.2, 1], [1, 1, 0.001, 0.001], new dsp.RNG(8));
        const x = cn.generate(1 << 17);
        const { freq, psd } = dsp.welch(x, { fs: 2, nperseg: 1024 });
        const band = (lo, hi) => { let s = 0, n = 0; freq.forEach((f, i) => { if (f >= lo && f < hi) { s += psd[i]; n++; } }); return s / n; };
        const ratio = 10 * Math.log10(band(0.02, 0.08) / band(0.5, 0.9));
        assert.ok(ratio > 50 && ratio < 70, `${ratio} dB`);
    });
    it('should reproduce the DVB-S2 and CCSDS scrambler sequences (RPPS)', () => {
        assert.deepEqual(Array.from(dsp.scram.dvbEnergy(3000)), g.seq.dvb_energy);
        assert.deepEqual(Array.from(dsp.scram.ccsds(1024)), g.seq.ccsds);
        const bytes = [0xff, 0x48, 0x0e, 0xc0, 0x9a, 0x0d, 0x70, 0xbc];
        const bits = dsp.scram.ccsds(64);
        assert.deepEqual(bytes.map((_, i) => bits.slice(8 * i, 8 * i + 8).reduce((a, b) => (a << 1) | b, 0)), bytes);
    });
    it('should scramble and descramble', () => {
        const data = new dsp.RNG(1).bits(500);
        const s = dsp.scram.scramble(data, dsp.scram.dvbEnergy);
        assert.notDeepEqual(Array.from(s), Array.from(data));
        assert.deepEqual(Array.from(dsp.scram.scramble(s, dsp.scram.dvbEnergy)), Array.from(data));
    });
    it('should match scipy.special Bessel functions', () => {
        const b = g.bessel;
        assertClose(b.x.map(dsp.special.j0), b.j0, { rtol: 0, atol: 1e-9 }, "j0");
        assertClose(b.x.map(dsp.special.j1), b.j1, { rtol: 0, atol: 1e-9 }, "j1");
    });
});

describe("rsl.dsp synchronization", () => {
    it('should drive the output amplitude to the reference (AGC) and be chunk invariant', () => {
        const x = new rsl.ndarray(8000, { dtype: "cf64" });
        for (let i = 0; i < 8000; i++) { const a = i < 4000 ? 0.05 : 3; x.data[2 * i] = a * Math.cos(0.3 * i); x.data[2 * i + 1] = a * Math.sin(0.3 * i); }
        const y = new dsp.AGC(1, 4e-3).process(x);
        for (const k of [3999, 7999]) assert.ok(Math.abs(Math.hypot(y.data[2 * k], y.data[2 * k + 1]) - 1) < 0.05, `k=${k}`);
        chunkInvariant(() => new dsp.AGC(1, 4e-3), x, 9);
    });
    it('should recover QPSK through timing offset, clock drift, carrier offset and noise', () => {
        const sps = 4, nsym = 6000, rng = new dsp.RNG(2), c = dsp.constellation("qpsk");
        const tx = new dsp.FIR(dsp.rrc(8 * sps + 1, { sps })).process(dsp.upsample(dsp.map(rng.bits(2 * nsym), c), sps));
        let rx = new dsp.FarrowResampler(1.0001, 0.37).process(tx);               // fractional delay + 100 ppm clock error
        rx = new dsp.NCO().mix(rx, 0.0003, 1);                                   // carrier offset (cycles/sample)
        rx = dsp.awgn(rx, dsp.metrics.power(rx) / dsp.metrics.fromDb(25), rng);
        const mf = new dsp.FIR(dsp.rrc(8 * sps + 1, { sps })).process(rx);
        const run = () => {
            const agc = new dsp.AGC(1, 1e-3), mm = new dsp.ClockRecoveryMM(sps, { detector: "gardner" }), cos = new dsp.Costas(4, 0.02);
            return cos.process(mm.process(agc.process(mf)));
        };
        const y = run();
        assert.ok(y.size > nsym - 100 && y.size < nsym + 100, `symbols: ${y.size}`);
        // phase of y^4 should sit at a single value (pi for unit QPSK) once locked
        const tail = [];
        for (let k = y.size - 1500; k < y.size; k++) {
            const re = y.data[2 * k], im = y.data[2 * k + 1], a = Math.atan2(im, re);
            tail.push(Math.atan2(Math.sin(4 * a), Math.cos(4 * a)));
        }
        const mean = Math.atan2(tail.reduce((s, v) => s + Math.sin(v), 0), tail.reduce((s, v) => s + Math.cos(v), 0));
        const dev = Math.sqrt(tail.reduce((s, v) => s + (Math.atan2(Math.sin(v - mean), Math.cos(v - mean))) ** 2, 0) / tail.length);
        assert.ok(dev < 0.2, `phase spread ${dev} rad`);
        let mag = 0;
        for (let k = y.size - 1500; k < y.size; k++) mag += Math.hypot(y.data[2 * k], y.data[2 * k + 1]);
        assert.ok(Math.abs(mag / 1500 - 1) < 0.1, `mean |y| ${mag / 1500}`);
    });
    it('should be chunk invariant (Costas, clock recovery)', () => {
        const x = new rsl.ndarray(1200, { dtype: "cf64" });
        const rng = new dsp.RNG(5);
        for (let i = 0; i < 1200; i++) { x.data[2 * i] = Math.sign(Math.sin(Math.PI * i / 4)) + 0.1 * rng.normal(); x.data[2 * i + 1] = Math.sign(Math.cos(Math.PI * i / 8)) + 0.1 * rng.normal(); }
        chunkInvariant(() => new dsp.Costas(4, 0.02), x, 11);
        chunkInvariant(() => new dsp.ClockRecoveryMM(4), x, 12);
        chunkInvariant(() => new dsp.ClockRecoveryMM(4, { detector: "gardner" }), x, 13);
    });
});

describe("rsl.dsp complex-tap FIR", () => {
    const fc = g.fir_complex;
    it('should match lfilter with complex taps (real and complex input)', () => {
        const h = new rsl.ndarray(fc.h, { dtype: "cf64" });
        assertClose(arr(new dsp.FIR(h).process(new rsl.ndarray(fc.x, { dtype: "f64" }))), fc.y, T, "real in");
        assertClose(arr(new dsp.FIR(h).process(new rsl.ndarray(fc.xc, { dtype: "cf64" }))), fc.yc, T, "complex in");
        chunkInvariant(() => new dsp.FIR(h), new rsl.ndarray(fc.xc, { dtype: "cf64" }), 21);
    });
    it('should realize an asymmetric magnitude response', () => {
        // pass only positive baseband frequencies
        const h = dsp.firFromResponse(127, (f) => f > 0.02 ? 1 : f < -0.02 ? 0 : 0.5);
        const gain = (f0) => {
            const x = new dsp.NCO().generate(2000, f0, 1, "cf64");
            const y = new dsp.FIR(h).process(x);
            return dsp.metrics.power(y.slice(300));
        };
        assert.ok(Math.abs(gain(0.2) - 1) < 0.01, `+: ${gain(0.2)}`);
        assert.ok(gain(-0.2) < 1e-4, `-: ${gain(-0.2)}`);
    });
});
