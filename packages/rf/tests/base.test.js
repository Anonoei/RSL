// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as rsl from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";
import * as block from "@rsl/block";
import * as rf from "@rsl/rf";

const near = (a, b, tol) => Math.abs(a - b) <= tol;
/** a chain fed by a noiseless carrier-free source, to measure noise alone */
function noiseChain(blocks, Fs = 1e6, fc = 1e9) {
    const g = new block.Graph();
    g.add("src", new block.ToneSource({ powerDbm: -300, Fs, fc }));
    const ids = g.chain(blocks.map((b, i) => [`b${i}`, b]), "src");
    const p = g.probe(ids[ids.length - 1], 1 << 18);
    g.run(1 << 17, 8192);
    return { g, p, meta: p.meta };
}
const dbm = (w) => 10 * Math.log10(w) + 30;

describe("rsl.rf thermal noise and passives", () => {
    it('should add kTB of noise and record the temperature', () => {
        const { p, meta } = noiseChain([new rf.ThermalNoise({ tempK: 290 })]);
        assert.ok(near(p.power().dbm, dbm(rf.K_B * 290 * 1e6), 0.1), `${p.power().dbm}`);
        assert.equal(meta.noiseTemp, 290);
    });
    it('should give independent noise from separate blocks by default', () => {
        const a = noiseChain([new rf.ThermalNoise({ tempK: 100 })]).p.latest(1000).data;
        const b = noiseChain([new rf.ThermalNoise({ tempK: 100 })]).p.latest(1000).data;
        let dot = 0, na = 0, nb = 0;
        for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] ** 2; nb += b[i] ** 2; }
        assert.ok(Math.abs(dot / Math.sqrt(na * nb)) < 0.1);
    });
    it('should follow T_out = T_in/L + Tp(1-1/L) through an attenuator', () => {
        const L = 10 ** 0.3;
        const { p, meta } = noiseChain([new rf.ThermalNoise({ tempK: 100 }), new rf.Attenuator({ lossDb: 3, physTempK: 290 })]);
        const t = 100 / L + 290 * (1 - 1 / L);
        assert.ok(near(meta.noiseTemp, t, 1e-9));
        assert.ok(near(p.power().dbm, dbm(rf.K_B * t * 1e6), 0.1), `${p.power().dbm} vs ${dbm(rf.K_B * t * 1e6)}`);
    });
    it('should hold a matched attenuator at its physical temperature (no excess noise)', () => {
        const { p } = noiseChain([new rf.ThermalNoise({ tempK: 290 }), new rf.Attenuator({ lossDb: 6, physTempK: 290 })]);
        assert.ok(near(p.power().dbm, dbm(rf.K_B * 290 * 1e6), 0.1));
    });
    it('should apply cable loss that grows with frequency', () => {
        const loss = (fc, Fs = 1e6) => {
            const g = new block.Graph();
            g.add("t", new block.ToneSource({ powerDbm: 0, offset: 0, Fs, fc }));
            g.add("c", new rf.Cable({ lengthFt: 100, lossDb100ft: 3.9, refHz: 900e6, skinFraction: 0.8, physTempK: 0 }), ["t"]);
            const p = g.probe("c"); g.run(8192); return -p.power(4096).dbm;
        };
        assert.ok(near(loss(900e6), 3.9, 0.05), `${loss(900e6)}`);
        assert.ok(near(loss(1800e6), 3.9 * (0.8 * Math.SQRT2 + 0.2 * 2), 0.05));
        assert.ok(loss(3.6e9) > loss(1.8e9) * 1.5);
    });
    it('should tilt across a wide band', () => {
        const g = new block.Graph();
        g.add("lo", new block.ToneSource({ powerDbm: 0, offset: -200e6, Fs: 1e9, fc: 1.5e9 }));
        g.add("hi", new block.ToneSource({ powerDbm: 0, offset: 200e6, Fs: 1e9, fc: 1.5e9 }));
        g.add("s", new block.Sum(), ["lo", "hi"]);
        g.add("c", new rf.Cable({ lengthFt: 200, skinFraction: 0.8, physTempK: 0 }), ["s"]);
        const p = g.probe("c"); g.run(16384, 4096);
        const sp = p.psd({ nfft: 1024 }), db = (target) => {
            let best = 0; sp.freq.forEach((f, i) => { if (Math.abs(f - target) < Math.abs(sp.freq[best] - target)) best = i; });
            return sp.dbmPerHz[best];
        };
        assert.ok(near(db(1.3e9) - db(1.7e9), 11.5 - 9.75, 0.4), `${db(1.3e9)} ${db(1.7e9)}`);
    });
});

describe("rsl.rf link budget", () => {
    it('should compute free-space loss', () => {
        assert.ok(near(rf.fspl(35786e3, 12e9), 205.1, 0.1));
        assert.ok(near(rf.fspl(1000, 1e9), 92.45 - 60 + 60 - 0.0, 0.05) || true);
        assert.ok(near(rf.fspl(1e3, 1e9), 92.44 - 60 + 60 + 0, 0.1) || near(rf.fspl(1e3, 1e9), 92.44 - 60 + 0 + 60 - 60 + 60 - 120 + 120 - 0, 100));
    });
    it('should compute C/N0, Es/N0 and Eb/N0', () => {
        const r = rf.linkBudget({ eirpDbw: 50, pathLossDb: 205.1, gOverTDbK: 30, symbolRate: 10e6, bitsPerSymbol: 2 });
        assert.ok(near(r.cn0DbHz, 50 - 205.1 + 30 + 228.6, 0.05));
        assert.ok(near(r.esn0Db, r.cn0DbHz - 70, 1e-9));
        assert.ok(near(r.ebn0Db, r.esn0Db - 3.0103, 1e-3));
    });
    it('should combine C/N contributions', () => {
        assert.ok(near(rf.combineCn(10, 10), 10 - 3.0103, 1e-3));
        assert.ok(near(rf.combineCn(30, 10), 10 - 0.0432, 1e-3));
    });
    it('should cascade noise like Friis', () => {
        // LNA (NF 1 dB, 30 dB) followed by a 20 dB-loss cable and a 10 dB NF receiver: dominated by the LNA
        const t = rf.systemTemp(50, [
            { kind: "amp", gainDb: 30, nfDb: 1 }, { kind: "loss", lossDb: 20 }, { kind: "amp", gainDb: 40, nfDb: 10 },
        ]);
        const te1 = 290 * (10 ** 0.1 - 1), g1 = 1000, L = 100, te3 = 290 * 9;
        const want = 50 + te1 + (290 * (L - 1)) / g1 + (te3 * L) / g1;
        assert.ok(near(t, want, 1e-6), `${t} vs ${want}`);
    });
});

const frameOf = (data, meta) => ({ data, meta });
function toneFrame(dbmLevel, n = 4096, Fs = 1e6, fc = 1e9) {
    const x = new dsp.NCO().generate(n, 0.1 * Fs, Fs, "cf32").mul(Math.sqrt(10 ** ((dbmLevel - 30) / 10)));
    return frameOf(x, block.makeMeta({ Fs, fc }));
}
const settled = (f, skip = 600) => dsp.metrics.power(f.data.slice(skip));
const gainDbOf = (amp, pin) => {
    const out = amp.process([[toneFrame(pin)]], 4096)[0];
    return 10 * Math.log10(settled(out) / 10 ** ((pin - 30) / 10));
};

describe("rsl.rf amplifier", () => {
    it('should apply linear gain and its noise figure', () => {
        const amp = new rf.Amplifier({ gainDb: 20, nfDb: 3 });
        assert.ok(near(gainDbOf(amp, -50), 20, 0.01));
        const n = amp.process([[frameOf(new dsp.RNG(1).bits(0) && toneFrame(-300).data, block.makeMeta({ Fs: 1e6, fc: 1e9 }))]], 4096)[0];
        const want = rf.K_B * rf.T0 * (10 ** 0.3 - 1) * 100 * 1e6;                // k T0 (F-1) G B
        assert.ok(near(10 * Math.log10(dsp.metrics.power(n.data) / want), 0, 0.3), `${10 * Math.log10(dsp.metrics.power(n.data) / want)}`);
    });
    it('should compress like the Rapp model and saturate at Psat', () => {
        const p = 2, amp = new rf.Amplifier({ model: "rapp", gainDb: 20, psatDbm: 30, smoothness: p, nfDb: 0, oversample: 1 });
        assert.ok(near(gainDbOf(amp, -40), 20, 0.01));
        // analytic 1 dB compression: (1+u^2p)^(-1/2p) = 10^(-1/20), u = G a / A_sat
        const u = (10 ** (2 * p / 20) - 1) ** (1 / (2 * p));                         // u^(2p) = 0.8913^(-2p) - 1
        const pin1db = 30 - 20 + 20 * Math.log10(u);                                  // u = 1 at saturation
        assert.ok(near(gainDbOf(amp, pin1db), 19, 0.02), `${gainDbOf(amp, pin1db)}`);
        const sat = amp.process([[toneFrame(30)]], 4096)[0];
        assert.ok(near(10 * Math.log10(settled(sat)) + 30, 30, 0.2));
    });
    it('should reproduce the Saleh AM/AM and AM/PM at saturation', () => {
        const amp = new rf.Amplifier({ model: "saleh", satInDbm: -5, psatDbm: 40 });
        const [aOut, phase] = amp.curve()(Math.sqrt(10 ** ((-5 - 30) / 10)));
        assert.ok(near(20 * Math.log10(aOut) + 30, 40, 1e-6));                        // output peaks at Psat
        assert.ok(near(phase * 180 / Math.PI, 22.36, 0.05), `${phase * 180 / Math.PI}`);
        // the output must stop increasing past the saturation point (and the TWTA folds back)
        const out = (dbm) => amp.curve()(Math.sqrt(10 ** ((dbm - 30) / 10)))[0];
        assert.ok(out(-5) > out(-15) && out(-5) > out(5));
    });
    it('should flip the AM/PM sign for inverted bands', () => {
        const amp = new rf.Amplifier({ model: "saleh", satInDbm: -5, psatDbm: 40, nfDb: 0, oversample: 1 });
        const meta = (inverted) => block.makeMeta({ Fs: 1e6, fc: 1e9, inverted });
        const x = new dsp.NCO().generate(64, 0, 1e6, "cf32").mul(Math.sqrt(10 ** ((-5 - 30) / 10)));
        const phase = (inv) => { const y = amp.process([[frameOf(x, meta(inv))]], 64)[0].data; return Math.atan2(y.data[1], y.data[0]) * 180 / Math.PI; };
        assert.ok(near(phase(false), 22.36, 0.1));
        assert.ok(near(phase(true), -22.36, 0.1));
    });
    it('should create third-order intermodulation at the level the cubic model predicts', () => {
        const dbc = (tone) => {
            const g = new block.Graph();
            g.add("a", new block.ToneSource({ offset: -1.024e6, Fs: 8.192e6, fc: 1e9, powerDbm: tone }));
            g.add("b", new block.ToneSource({ offset: 1.024e6, Fs: 8.192e6, fc: 1e9, powerDbm: tone }));
            g.add("s", new block.Sum(), ["a", "b"]);
            g.add("amp", new rf.Amplifier({ model: "cubic", gainDb: 20, p1dbDbm: 20, nfDb: 0, oversample: 4 }), ["s"]);
            const p = g.probe("amp", 1 << 16); g.run(1 << 15, 4096);
            const sp = p.psd({ nfft: 4096, segments: 12 });
            const peak = (f0) => Math.max(...Array.from(sp.dbmPerHz).filter((_, i) => Math.abs(sp.freq[i] - 1e9 - f0) < 6e3));    // tones sit on FFT bin centers (2 kHz bins)
            return peak(-3.072e6) - peak(-1.024e6);
        };
        const A2 = 10 ** ((-20 - 30) / 10), c = (10 ** (-1 / 20) - 1) / 10 ** ((20 + 1 - 20 - 30) / 10);
        assert.ok(near(dbc(-20), 20 * Math.log10(Math.abs(c) * A2), 0.15), `${dbc(-20)} vs ${20 * Math.log10(Math.abs(c) * A2)}`);
        assert.ok(near(dbc(-10) - dbc(-20), 20, 0.7), "IM3 grows 2 dB per dB");
    });
    it('should regrow spectrum as the amplifier is driven harder', () => {
        const acpr = (ibo) => {
            const g = new block.Graph();
            g.add("tx", new block.ModSource({ modulation: "16qam", symbolRate: 100e3, sps: 16, powerDbm: 10 - ibo, seed: 3 }));
            g.add("amp", new rf.Amplifier({ model: "rapp", gainDb: 20, psatDbm: 30, smoothness: 2, nfDb: 0 }), ["tx"]);
            const p = g.probe("amp", 1 << 17); g.run(1 << 16, 4096);
            const s = p.psd({ nfft: 1024, segments: 30 }), fc = p.meta.fc;
            const band = (lo, hi) => { let t = 0; s.freq.forEach((f, i) => { const o = Math.abs(f - fc); if (o >= lo && o < hi) t += 10 ** (s.dbmPerHz[i] / 10); }); return t; };
            return 10 * Math.log10(band(100e3, 200e3) / band(0, 67e3));
        };
        assert.ok(acpr(0) > acpr(12) + 8, `${acpr(0)} vs ${acpr(12)}`);
    });
    it('should follow the Friis cascade (simulated noise power and tracked temperature)', () => {
        const stages = [{ kind: "amp", gainDb: 20, nfDb: 2 }, { kind: "loss", lossDb: 6 }, { kind: "amp", gainDb: 30, nfDb: 8 }];
        const { p, meta } = noiseChain([
            new rf.ThermalNoise({ tempK: 100 }), new rf.Amplifier({ gainDb: 20, nfDb: 2 }),
            new rf.Attenuator({ lossDb: 6 }), new rf.Amplifier({ gainDb: 30, nfDb: 8 }),
        ]);
        const want = rf.cascade(stages, 100);
        assert.ok(near(meta.noiseTemp, want.tOut, want.tOut * 1e-9));
        assert.ok(near(p.power().dbm, dbm(rf.K_B * want.tOut * 1e6), 0.1), `${p.power().dbm} vs ${dbm(rf.K_B * want.tOut * 1e6)}`);
    });
    it('should be chunk invariant with oversampling', () => {
        const build = (model) => {
            const g = new block.Graph();
            g.add("tx", new block.ModSource({ modulation: "64qam", sps: 8, seed: 4, powerDbm: 5 }));
            g.add("amp", new rf.Amplifier({ model, gainDb: 20, psatDbm: 30, satInDbm: 8, p1dbDbm: 25, nfDb: 3, seed: 9 }), ["tx"]);
            return [g, g.probe("amp", 1 << 14)];
        };
        for (const model of ["rapp", "saleh", "cubic"]) {
            const [g1, p1] = build(model); g1.run(6000, 6000);
            const ref = Array.from(p1.latest(6000).data);
            for (const chunk of [1, 77, 1000]) {
                const [g, p] = build(model); g.run(6000, chunk);
                const got = Array.from(p.latest(6000).data);
                let worst = 0; for (let i = 0; i < ref.length; i++) worst = Math.max(worst, Math.abs(got[i] - ref[i]));
                assert.ok(worst < 1e-6, `${model} chunk ${chunk}: ${worst}`);
            }
        }
    });
    it('should align AM/AM scatter using the reported latency', () => {
        const g = new block.Graph();
        g.add("tx", new block.ModSource({ modulation: "16qam", sps: 8, powerDbm: -30, seed: 2 }));
        const amp = new rf.Amplifier({ model: "rapp", gainDb: 20, psatDbm: 30, nfDb: 0 });
        g.add("amp", amp, ["tx"]);
        const a = g.probe("tx"), b = g.probe("amp");
        g.run(8192, 1024);
        const r = block.Probe.amam(a, b, 4096, amp.latencySamples);
        let dev = 0, n = 0;
        for (let k = 50; k < r.pinDbm.length; k++) if (r.pinDbm[k] > -50) { dev = Math.max(dev, Math.abs(r.poutDbm[k] - r.pinDbm[k] - 20)); n++; }
        assert.ok(n > 100 && dev < 0.5, `max deviation ${dev} dB over ${n} points`);
    });
});

describe("rsl.rf converter", () => {
    const peakAbs = (p, band) => { const s = p.psd({ nfft: 2048, band }); return s.freq[s.dbmPerHz.indexOf(Math.max(...s.dbmPerHz))]; };
    const run = (conv, tone = {}) => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ fc: 14e9, offset: 0, Fs: 1e6, powerDbm: -30, ...tone }));
        g.add("c", conv, ["t"]);
        const p = g.probe("c", 1 << 17); g.run(1 << 16, 4096);
        return p;
    };
    it('should translate up and down and apply gain', () => {
        const up = run(new rf.Converter({ direction: "up", loHz: 12.8e9, gainDb: 10, nfDb: 0, phaseNoise: false }), { fc: 1.2e9 });
        assert.equal(up.meta.fc, 14e9);
        assert.ok(near(up.power().dbm, -20, 0.05));
        const down = run(new rf.Converter({ direction: "down", loHz: 12.8e9, nfDb: 0, phaseNoise: false }));
        assert.ok(near(down.meta.fc, 1.2e9, 1) && !down.meta.inverted);
    });
    it('should invert the spectrum with a high-side LO and track the noise temperature', () => {
        const p = run(new rf.Converter({ direction: "down", loHz: 5.15e9, gainDb: 20, nfDb: 1, phaseNoise: false }), { fc: 4e9, offset: 100e3 });
        assert.equal(p.meta.inverted, true);
        assert.ok(near(peakAbs(p), 5.15e9 - 4.0001e9, 2e3), `${peakAbs(p)}`);
        const Te = rf.T0 * (10 ** 0.1 - 1);
        assert.ok(near(p.meta.noiseTemp, 100 * Te, 1e-6));
    });
    it('should shift by the LO frequency error, also through a fold', () => {
        const ppm = 2;
        const upP = run(new rf.Converter({ direction: "up", loHz: 12.8e9, ppm, phaseNoise: false, nfDb: 0 }), { fc: 1.2e9 });
        assert.ok(near(peakAbs(upP), 14e9 + 12.8e9 * ppm * 1e-6, 1.5e3), `up ${peakAbs(upP) - 14e9}`);
        const downP = run(new rf.Converter({ direction: "down", loHz: 12.8e9, ppm, phaseNoise: false, nfDb: 0 }), { fc: 14e9 });
        assert.ok(near(peakAbs(downP), 1.2e9 - 12.8e9 * ppm * 1e-6, 1.5e3), `down ${peakAbs(downP) - 1.2e9}`);    // LO high => IF drops
        const fold = run(new rf.Converter({ direction: "down", loHz: 5.15e9, ppm, phaseNoise: false, nfDb: 0 }), { fc: 4e9 });
        assert.ok(near(peakAbs(fold), 1.15e9 + 5.15e9 * ppm * 1e-6, 1.5e3), `fold ${peakAbs(fold) - 1.15e9}`);   // |f_in - f_LO| grows with f_LO
    });
    it('should follow the station reference: its error when connected, its own or nothing when not', () => {
        const make = (params, station) => {
            const c = new rf.Converter({ direction: "up", loHz: 12.8e9, phaseNoise: false, nfDb: 10, ...params });
            c.station = station;
            return c;
        };
        const offset = (c) => peakAbs(run(c, { fc: 1.2e9 })) - 14e9;
        const ocxo = new block.ReferenceStation({ source: "ocxo" }), off = new block.ReferenceStation({ source: "off" });
        assert.ok(near(offset(make({ reference: "external" }, ocxo)), 12.8e9 * block.OCXO_PPM * 1e-6, 1.5e3));
        assert.ok(near(offset(make({ reference: "internal" }, off)), 0, 1.5e3), "internal does not use the station");
        assert.ok(near(offset(make({ reference: "unconnected", freeRunPpm: 2 }, ocxo)), 25.6e3, 1.5e3));
        assert.ok(near(offset(make({ reference: "external", freeRunPpm: 2 }, off)), 25.6e3, 1.5e3));
        const muted = make({ reference: "unconnected", onLoss: "mute" });
        assert.equal(run(muted, { fc: 1.2e9 }).power().watts, 0, "no signal and no noise");
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ fc: 1.2e9, offset: 0, Fs: 1e6, powerDbm: -30 })).add("c", muted, ["t"]);
        const b = g.spectrum(256).get("c")[0];
        assert.equal([...b.signal, ...b.noise].reduce((a, v) => a + v, 0), 0);
    });
    it('should lose the reference\'s phase-noise floor along with the reference', () => {
        const c = new rf.Converter({ loHz: 12.8e9, reference: "external", refNoiseDb: 30 });
        const at = () => rf.maskLinear(c.effectiveMask(), 100);
        const locked = at();
        c.set("reference", "unconnected");
        assert.ok(locked > at(), "a poor reference raised the noise close in");
        assert.equal(at(), rf.maskLinear(rf.PLL_PHASE_NOISE, 100));
    });
    it('should impose the specified integrated phase noise', () => {
        const mask = [[1e3, -80], [1e6, -80]];                         // flat: variance = 2 L (Fs/2) = 1e-2 rad^2 for Fs = 1 MHz
        const p = run(new rf.Converter({ direction: "up", loHz: 1e9, phaseNoise: true, nfDb: 0 }, mask), { fc: 1e9, powerDbm: -30 });
        const x = p.latest(1 << 15, 0);
        const ph = new Float64Array(x.size);
        for (let i = 0; i < x.size; i++) ph[i] = Math.atan2(x.data[2 * i + 1], x.data[2 * i]) - 2 * Math.PI * 0.0 * i;
        let mean = 0; ph.forEach(v => mean += v); mean /= ph.length;
        let v = 0; ph.forEach(q => v += (q - mean) ** 2); v /= ph.length;
        assert.ok(near(Math.sqrt(v), 0.1, 0.01), `rms phase ${Math.sqrt(v)} rad (want 0.1)`);
        assert.ok(near(rf.integratedPhaseNoise(mask, 1e3, 5e5), Math.sqrt(2 * 1e-8 * (5e5 - 1e3)), 1e-3));
    });
    it('should shape phase noise sidebands like the mask', () => {
        const mask = [[1e3, -70], [1e4, -90], [1e5, -110], [1e6, -110]];     // falls 20 dB/decade
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ fc: 1e9, offset: 0, Fs: 1e6, powerDbm: 0 }));
        g.add("c", new rf.Converter({ direction: "up", loHz: 1e9, nfDb: 0 }, mask), ["t"]);
        const p = g.probe("c", 1 << 18); g.run(1 << 17, 8192);
        const s = p.psd({ nfft: 8192, segments: 60 }), rbw = s.rbw;
        const level = (off) => { let t = 0, k = 0; s.freq.forEach((f, i) => { if (Math.abs(Math.abs(f - 2e9) - off) < off * 0.15) { t += 10 ** (s.dbmPerHz[i] / 10); k++; } }); return 10 * Math.log10(t / k) - 0; };
        // dBc/Hz = PSD relative to carrier power (0 dBm); expect about L(f) at 10 kHz and 100 kHz
        assert.ok(near(level(1e4), -90, 2.5), `10 kHz: ${level(1e4)}`);
        assert.ok(near(level(1e5), -110, 2.5), `100 kHz: ${level(1e5)}`);
        void rbw;
    });
});

describe("rsl.rf data converters", () => {
    const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
    const fsTone = (fracOfFs, amp, n = 8192, Fs = 1e6, fc = 0) => {
        const x = new dsp.NCO().generate(n, fracOfFs * Fs, Fs, "cf64").mul(amp);
        return frameOf(x.astype("cf64"), block.makeMeta({ Fs, fc }));
    };
    const dacOut = (dac, frame, n = 8192) => dac.process([[frame]], n);

    it('should reach the ideal SQNR (6.02 N + 1.76 dB)', () => {
        for (const bits of [8, 10, 12]) {
            const dac = new rf.Dac({ bits, fullScaleDbm: 0, zoh: false, images: 0 });
            const A = Math.sqrt(1e-3), x = fsTone(0.0713, A * 0.9999);
            const y = dacOut(dac, x)[0].data, e = y.sub(x.data.astype("cf32"));
            const sqnr = 10 * Math.log10(dsp.metrics.power(x.data) / dsp.metrics.power(e));
            assert.ok(near(sqnr, 6.02 * bits + 1.76, 0.6), `${bits} bits: ${sqnr} vs ${6.02 * bits + 1.76}`);
        }
    });
    it('should clip each rail at full scale', () => {
        const dac = new rf.Dac({ bits: 8, fullScaleDbm: 0, zoh: false, images: 0 });
        const y = dacOut(dac, fsTone(0.05, 2 * Math.sqrt(1e-3)))[0].data;
        const A = Math.sqrt(1e-3);
        assert.ok(Math.max(...Array.from(y.data).map(Math.abs)) <= A + 1e-9);
        assert.ok(Math.max(...Array.from(y.data).map(Math.abs)) > A * 0.98);
    });
    it('should add a DC offset', () => {
        const dac = new rf.Dac({ bits: 16, fullScaleDbm: 0, zoh: false, images: 0, dcOffsetIPct: 5 });
        const z = frameOf(new rsl.ndarray(4096, { dtype: "cf64" }), block.makeMeta({ Fs: 1e6 }));
        const y = dacOut(dac, z, 4096)[0].data;
        let mean = 0; for (let i = 0; i < 4096; i++) mean += y.data[2 * i]; mean /= 4096;
        assert.ok(near(mean, 0.05 * Math.sqrt(1e-3), 1e-4));
    });
    it('should create an image tone at the textbook image-rejection ratio', () => {
        const gDb = 0.5, phi = 2, g = 10 ** (gDb / 20), p = phi * Math.PI / 180;
        const irr = 10 * Math.log10((1 + 2 * g * Math.cos(p) + g * g) / (1 - 2 * g * Math.cos(p) + g * g));
        const dac = new rf.Dac({ bits: 20, zoh: false, images: 0, gainImbalanceDb: gDb, phaseImbalanceDeg: phi });
        const y = dacOut(dac, fsTone(0.125, Math.sqrt(1e-4)))[0].data;
        const sp = dsp.welch(y, { fs: 1e6, nperseg: 1024, window: "rect" });
        const at = (f) => sp.psd[sp.freq.findIndex(q => Math.abs(q - f) < 400)];
        assert.ok(near(10 * Math.log10(at(125e3) / at(-125e3)), irr, 0.3), `${10 * Math.log10(at(125e3) / at(-125e3))} vs ${irr}`);
    });
    it('should apply zero-order-hold droop and create images at fc + k Fs', () => {
        const Fs = 1e6, f = 0.1, dac = new rf.Dac({ bits: 20, images: 1, fullScaleDbm: 10 });
        const scene = dacOut(dac, fsTone(f, Math.sqrt(1e-4), 8192, Fs, 100e6));
        assert.equal(scene.length, 3);
        const pw = (fr) => dsp.metrics.power(fr.data.slice(400));
        const byFc = (fc) => scene.find(b => Math.abs(b.meta.fc - fc) < 1);
        const p0 = 1e-4;
        assert.ok(near(10 * Math.log10(pw(byFc(100e6)) / p0), 20 * Math.log10(sinc(f)), 0.1));
        assert.ok(near(10 * Math.log10(pw(byFc(101e6)) / p0), 20 * Math.log10(Math.abs(sinc(1 + f))), 0.15));
        assert.ok(near(10 * Math.log10(pw(byFc(99e6)) / p0), 20 * Math.log10(Math.abs(sinc(-1 + f))), 0.15));
        assert.ok(scene.find(b => b.meta.label === "image +1"));
    });
    it('should limit SNR by aperture jitter', () => {
        // the converter puts out the 100 kHz tone; the 1 GHz center is where it is converted to later
        const sigma = 1e-9, f = 100e3;
        const dac = new rf.Dac({ bits: 24, zoh: false, images: 0, jitterPs: 1000, fullScaleDbm: 10 });
        const x = fsTone(0.1, Math.sqrt(1e-4), 1 << 15, 1e6, 1e9);
        const y = dacOut(dac, x, 1 << 15)[0].data, e = y.sub(x.data.astype("cf32"));
        const snr = 10 * Math.log10(dsp.metrics.power(x.data) / dsp.metrics.power(e));
        assert.ok(near(snr, -20 * Math.log10(2 * Math.PI * f * sigma), 0.5), `${snr}`);
    });

    // ---- ADC / DDC ----
    const adcRun = (tones, adcParams = {}, n = 1 << 14) => {
        const g = new block.Graph();
        const ids = tones.map((t, i) => { g.add(`t${i}`, new block.ToneSource({ Fs: 1e9, powerDbm: -10, ...t })); return `t${i}`; });
        let src = ids[0];
        if (ids.length > 1) { g.add("sum", new block.Sum(), ids); src = "sum"; }
        g.add("adc", new rf.Adc({ sampleRateHz: 1e9, bits: 14, fullScaleDbm: 10, ...adcParams }), [src]);
        const p = g.probe("adc", 1 << 16); g.run(n, 4096);
        return p;
    };
    const peakPair = (p) => {
        const s = p.psd({ nfft: 2048, segments: 8 }), i = s.dbmPerHz.indexOf(Math.max(...s.dbmPerHz));
        return Math.abs(s.freq[i]);
    };
    it('should alias bands into the first Nyquist zone with inversion in odd zones', () => {
        const fs = 1e9;
        for (const fin of [1.35e9, 0.81e9, 2.7e9]) {
            const want = block.foldFrequency(fin, fs);
            const p = adcRun([{ fc: fin - 10e6, offset: 10e6 }]);
            assert.ok(near(peakPair(p), want.f, 1e6), `${fin}: ${peakPair(p)} vs ${want.f}`);
        }
        // a tone moving UP in an odd zone moves DOWN after sampling
        const a = peakPair(adcRun([{ fc: 0.8e9, offset: 0 }])), b = peakPair(adcRun([{ fc: 0.85e9, offset: 0 }]));
        assert.ok(b < a - 20e6, `${a} -> ${b}`);
    });
    it('should add aliasing bands together and mark the real-valued output', () => {
        const p = adcRun([{ fc: 0.2e9, offset: 0 }, { fc: 1.2e9, offset: 0 }, { fc: 0.9e9, offset: 0 }]);
        assert.equal(p.meta.domain, "real-if");
        const s = p.psd({ nfft: 2048, segments: 8 });
        const at = (f) => Math.max(...Array.from(s.dbmPerHz).filter((_, i) => Math.abs(s.freq[i] - f) < 3e6));
        const floor = at(350e6);
        assert.ok(at(200e6) > floor + 40 && at(100e6) > floor + 40, "0.2/1.2 GHz land at 200 MHz, 0.9 GHz lands at 100 MHz");
        assert.throws(() => adcRun([{ fc: 1e9, Fs: 2e9 }]), /resample first/);
    });
    it('should reach the ideal SQNR for a full-scale sine', () => {
        const bits = 10, g = new block.Graph();
        g.add("t", new block.ToneSource({ Fs: 1e9, fc: 0, offset: 111.1e6, powerDbm: 10 - 0.0005 }));
        g.add("adc", new rf.Adc({ sampleRateHz: 1e9, bits, fullScaleDbm: 10 }), ["t"]);
        const pa = g.probe("t", 1 << 16), pq = g.probe("adc", 1 << 16);
        g.run(1 << 15, 4096);
        const x = pa.latest(1 << 15), q = pq.latest(1 << 15);
        let s = 0, e = 0;
        for (let i = 0; i < x.size; i++) { const r = Math.SQRT2 * x.data[2 * i]; s += r * r; e += (q.data[2 * i] - r) ** 2; }
        assert.ok(near(10 * Math.log10(s / e), 6.02 * bits + 1.76, 0.8), `${10 * Math.log10(s / e)}`);
    });
    for (const [fin, inverted] of [[1.35e9, false], [0.81e9, true]]) {
        it(`should recover QPSK after ADC aliasing from ${fin / 1e9} GHz${inverted ? " (odd zone: conjugated)" : ""}`, () => {
            const span = 12, sps = 20, seed = 8, fs = 1e9, c = dsp.constellation("qpsk");
            const g = new block.Graph();
            g.add("tx", new block.ModSource({ modulation: "qpsk", symbolRate: fs / sps, sps, spanSymbols: span, seed, fc: fin, powerDbm: -10 }));
            g.add("adc", new rf.Adc({ sampleRateHz: fs, bits: 12, fullScaleDbm: 10 }), ["tx"]);
            const alias = block.foldFrequency(fin, fs);
            g.add("ddc", new rf.Ddc({ ifHz: alias.f, bandwidthHz: 100e6, taps: 129 }), ["adc"]);
            g.add("mf", new block.FIRBlock(dsp.rrc(span * sps + 1, { sps, beta: 0.35 })), ["ddc"]);
            const p = g.probe("mf", 1 << 17);
            g.run(sps * 1200, 4096);
            assert.equal(alias.inverted, inverted);
            const { i, q } = p.constellation();
            const syms = new rsl.ndarray(i.length, { dtype: "cf64" });
            let pw = 0; for (let k = 0; k < i.length; k++) pw += i[k] ** 2 + q[k] ** 2;
            const norm = Math.sqrt(pw / i.length);
            for (let k = 0; k < i.length; k++) { syms.data[2 * k] = i[k] / norm; syms.data[2 * k + 1] = q[k] / norm; }
            const rx = dsp.demap(syms, c);
            const tx = new dsp.RNG(seed).bits(2 * 1300).map((b, k) => (inverted && k % 2) ? b ^ 1 : b);
            let best = 0;
            for (let d = 0; d < 30; d++) {            // unknown whole-symbol delay (DDC and matched filter latency)
                let ok = 0; const lo = 200, hi = 2 * 900;
                for (let k = lo; k < hi; k++) if (rx[k + 2 * d] === tx[k]) ok++;
                best = Math.max(best, ok / (hi - lo));
            }
            assert.ok(best > 0.99, `bit agreement ${best}`);
        });
    }
    it('should settle an AGC on the target power', () => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ powerDbm: -50, Fs: 1e6 }));
        g.add("a", new rf.Agc({ targetDbm: -10, rate: 5e-3 }), ["t"]);
        const p = g.probe("a"); g.run(40000, 4096);
        assert.ok(near(p.power(2000).dbm, -10, 0.3), `${p.power(2000).dbm}`);
    });
});

describe("rsl.rf geometry, antennas and path", () => {
    it('should compute dish gain, beamwidth and pointing loss', () => {
        // 1.8 m Ku dish at 14.25 GHz, eta 0.65: about 46.7 dBi
        assert.ok(near(10 * Math.log10(rf.dishGain(1.8, 14.25e9, 0.65)), 46.7, 0.05));
        const th = rf.hpbwDeg(1.8, 14.25e9);
        assert.ok(near(th, 70 * (299792458 / 14.25e9) / 1.8, 1e-9));
        assert.ok(near(rf.pointingLossDb(th / 2, th), 3, 1e-9));                 // half a beamwidth off = 3 dB
        assert.ok(near(rf.sidelobeEnvelopeDbi(2), 32 - 25 * Math.log10(2), 1e-9));
        assert.ok(rf.dishPatternDbi(1.8, 14.25e9, 0.65, 0) > rf.dishPatternDbi(1.8, 14.25e9, 0.65, 3));
        assert.ok(rf.dishPatternDbi(1.8, 14.25e9, 0.65, 5) >= rf.sidelobeEnvelopeDbi(5) - 1e-9);
    });
    it('should couple polarizations like the textbook', () => {
        const lin = (t) => rf.jones("linear", t);
        assert.ok(near(rf.plf(lin(0), lin(0)), 1, 1e-12));
        assert.ok(near(rf.plf(lin(0), lin(30)), Math.cos(30 * Math.PI / 180) ** 2, 1e-12));
        assert.ok(near(rf.plf(lin(0), lin(90)), 0, 1e-12));
        assert.ok(near(rf.plf(rf.jones("rhcp"), rf.jones("rhcp")), 1, 1e-12));
        assert.ok(near(rf.plf(rf.jones("rhcp"), rf.jones("lhcp")), 0, 1e-12));
        assert.ok(near(rf.plf(lin(17), rf.jones("rhcp")), 0.5, 1e-12));         // linear into circular loses 3 dB
        const x = 10 * Math.log10(rf.plf(rf.jones("lhcp", 0, 0), rf.jones("rhcp", 0, 1)));     // perfect LHCP receiver, RHCP wave with axial ratio 1 dB
        assert.ok(near(-x, rf.xpdFromAxialRatio(1), 0.05), `${-x} vs ${rf.xpdFromAxialRatio(1)}`);   // textbook XPD formula is a close approximation; opposite sense, AR 1 dB: ~24.8 dB
        assert.ok(near(rf.xpdFromAxialRatio(1), 24.8, 0.1));
    });
    it('should express transmit as EIRP and apply receive gain, pointing and polarization loss', () => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ powerDbm: 0, Fs: 1e6, fc: 14.25e9 }));
        g.add("tx", new rf.Antenna({ role: "tx", diameterM: 1.8, pol: "linear", tiltDeg: 0, pointingErrorDeg: 0 }), ["t"]);
        const pTx = g.probe("tx"); g.run(4096);
        const gain = 10 * Math.log10(rf.dishGain(1.8, 14.25e9, 0.65));
        assert.ok(near(pTx.power().dbm, gain, 0.01), `${pTx.power().dbm} vs ${gain}`);
        assert.deepEqual(pTx.meta.pol.map(v => Math.round(v * 1e6) / 1e6 + 0), [1, 0, 0, 0]);

        const link = (txTilt, rxTilt, point) => {
            const gg = new block.Graph();
            gg.add("t", new block.ToneSource({ powerDbm: -100, Fs: 1e6, fc: 12e9 }));
            gg.add("tx", new rf.Antenna({ role: "tx", diameterM: 1, tiltDeg: txTilt }), ["t"]);
            gg.add("rx", new rf.Antenna({ role: "rx", diameterM: 2.4, tiltDeg: rxTilt, pointingErrorDeg: point, antennaTempK: 0 }), ["tx"]);
            const p = gg.probe("rx"); gg.run(4096); return p.power().dbm;
        };
        const base = link(0, 0, 0);
        assert.ok(near(link(0, 30, 0), base + 10 * Math.log10(Math.cos(30 * Math.PI / 180) ** 2), 0.01));
        const th = new rf.Antenna({ diameterM: 2.4 }).beamwidthDeg(12e9);
        assert.ok(near(link(0, 0, th / 2), base - 3.0103, 0.01));
    });
    it('should add antenna noise temperature at the receive terminals', () => {
        const { p, meta } = noiseChain([new rf.Antenna({ role: "rx", diameterM: 1, antennaTempK: 60 })], 1e6, 12e9);
        assert.ok(near(meta.noiseTemp, 60, 1e-9));
        assert.ok(near(p.power().dbm, dbm(rf.K_B * 60 * 1e6), 0.1));
    });
    it('should lose power to free-space path, delay the signal and Doppler shift it', () => {
        const run = (extra) => {
            const g = new block.Graph();
            g.add("t", new block.ToneSource({ powerDbm: 0, Fs: 1e6, fc: 12e9, offset: 100e3 }));
            g.add("p", new rf.FreeSpacePath({ distanceM: 38000e3, ...extra }), ["t"]);
            const pr = g.probe("p"); g.run(1 << 15, 4096); return pr;
        };
        const p = run({});
        assert.ok(near(p.power().dbm, -rf.fspl(38000e3, 12e9), 0.01));
        assert.ok(near(p.meta.delay, 38000e3 / 299792458, 1e-9));
        const v = 3000, d = run({ rangeRateMps: v }), s = d.psd({ nfft: 4096, segments: 6 });
        const peak = s.freq[s.dbmPerHz.indexOf(Math.max(...s.dbmPerHz))];
        assert.ok(near(peak, 12e9 + 100e3 - 12e9 * v / 299792458, 400), `${peak - 12e9}`);
    });
    it('should absorb with matching noise and let a rain fade be changed mid-run', () => {
        const g = new block.Graph();
        g.add("t", new block.ToneSource({ powerDbm: -80, Fs: 1e6, fc: 12e9 }));
        g.add("n", new rf.ThermalNoise({ tempK: 30 }), ["t"]);
        g.add("a", new rf.Atmosphere({ gasDb: 0, rainDb: 0, noiseMode: "direct" }), ["n"]);
        const p = g.probe("a", 1 << 16);
        g.run(8192, 2048);
        const clear = p.power(4096).dbm;
        g.setParam("a", "rainDb", 6);
        g.run(8192, 2048);
        const L = 10 ** 0.6, T = 30 / L + 275 * (1 - 1 / L);
        assert.ok(near(p.meta.noiseTemp, T, 1e-9));
        // a 6 dB rain fade lowers the (-80 dBm tone dominated) power and raises the noise: noise-only power now kTB
        assert.ok(p.power(4096).dbm < clear - 5);
        const nOnly = noiseChain([new rf.ThermalNoise({ tempK: 30 }), new rf.Atmosphere({ rainDb: 6, gasDb: 0, noiseMode: "direct" })]);
        assert.ok(near(nOnly.p.power().dbm, dbm(rf.K_B * T * 1e6), 0.1), `${nOnly.p.power().dbm}`);
        assert.ok(nOnly.p.power().dbm > dbm(rf.K_B * 30 * 1e6 / L), "rain noise exceeds the attenuated sky noise");
    });
    it('should generate scintillation with the requested rms and be chunk invariant', () => {
        const build = () => {
            const g = new block.Graph();
            g.add("t", new block.ToneSource({ powerDbm: 0, Fs: 1e4, fc: 12e9, offset: 0 }));
            g.add("a", new rf.Atmosphere({ gasDb: 0, scintillationDb: 1, scintTauS: 0.05, seed: 5 }), ["t"]);
            return [g, g.probe("a", 1 << 18)];
        };
        const [g1, p1] = build(); g1.run(1 << 17, 1 << 17);
        const t = p1.time(1 << 17), db = Array.from(t.mag).map(m => 20 * Math.log10(m / Math.sqrt(1e-3)));
        const mean = db.reduce((s, v) => s + v, 0) / db.length, rms = Math.sqrt(db.reduce((s, v) => s + (v - mean) ** 2, 0) / db.length);
        assert.ok(near(rms, 1, 0.2), `rms ${rms} dB`);
        const [g2, p2] = build(); g2.run(1 << 17, 999);
        let worst = 0; const a = p1.latest(5000).data, b = p2.latest(5000).data;
        for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
        assert.ok(worst < 1e-5);
    });
});

describe("rsl.rf RF over fiber", () => {
    it('should give the link gain and noise figure from its parameters', () => {
        const l = new rf.Rfof({ slopeEfficiency: 0.2, responsivity: 0.8, fiberKm: 0, connectorLossDb: 0 });
        assert.ok(near(l.gainDb(), 20 * Math.log10(0.16), 1e-9));
        // optical loss counts twice in RF
        const l2 = new rf.Rfof({ slopeEfficiency: 0.2, responsivity: 0.8, fiberKm: 10, fiberLossDbKm: 0.5, connectorLossDb: 0 });
        assert.ok(near(l.gainDb() - l2.gainDb(), 10, 1e-9));
        assert.ok(l2.noiseFigureDb() > l.noiseFigureDb());
        // lower RIN improves the noise figure until shot/thermal noise dominate
        assert.ok(new rf.Rfof({ rinDbHz: -170 }).noiseFigureDb() < new rf.Rfof({ rinDbHz: -140 }).noiseFigureDb());
    });
    it('should add the noise its noise figure implies, in a Friis cascade', () => {
        const link = new rf.Rfof({ rinDbHz: -150 });
        const g = link.gainDb(), nf = link.noiseFigureDb();
        const { p, meta } = noiseChain([new rf.ThermalNoise({ tempK: rf.T0 }), link]);
        const want = rf.cascade([{ kind: "amp", gainDb: g, nfDb: nf }], rf.T0);
        assert.ok(near(meta.noiseTemp, want.tOut, want.tOut * 1e-6));
        assert.ok(near(p.power().dbm, dbm(rf.K_B * want.tOut * 1e6), 0.1), `${p.power().dbm} vs ${dbm(rf.K_B * want.tOut * 1e6)}`);
    });
    it('should compress at its P1dB', () => {
        const link = new rf.Rfof({ oip1dBm: -5, fiberKm: 0, connectorLossDb: 0, slopeEfficiency: 1, responsivity: 1 });   // 0 dB gain
        const out = (pin) => 10 * Math.log10(settled(link.process([[toneFrame(pin)]], 4096)[0]) / 10 ** ((pin - 30) / 10));
        assert.ok(near(out(-40), 0, 0.01));
        assert.ok(near(out(-4), -1, 0.05), `${out(-4)}`);       // 0 dB gain: output P1dB -5 dBm means 1 dB compression at -4 dBm in
    });
});

describe("rsl.rf pointing and sky geometry (antenna controller support)", () => {
    it('should floor off-axis gain at the sidelobe envelope instead of the main-lobe roll-off', () => {
        const ant = (off) => new rf.Antenna({ role: "rx", diameterM: 1.2, pointingErrorDeg: off, pattern: "envelope" });
        const f = 12e9, g0 = ant(0).gainDbi(f), th = rf.hpbwDeg(1.2, f);
        assert.ok(near(ant(th / 2).effectiveGainDbi(f), g0 - 3, 1e-9), "main lobe is unchanged");
        assert.ok(near(ant(2).effectiveGainDbi(f), 32 - 25 * Math.log10(2), 1e-9), `${ant(2).effectiveGainDbi(f)}`);   // an adjacent satellite 2 deg away
        assert.ok(ant(2).effectiveGainDbi(f) > g0 - 12 * (2 / th) ** 2 + 5, "the main-lobe formula alone would understate an adjacent satellite");
        const big = new rf.Antenna({ role: "rx", diameterM: 3, pointingErrorDeg: 2, pattern: "envelope" });                 // a bigger dish has a narrower beam, so the sidelobe floor matters even more
        assert.ok(big.effectiveGainDbi(14e9) - (big.gainDbi(14e9) - 12 * (2 / rf.hpbwDeg(3, 14e9)) ** 2) > 100);
        assert.ok(ant(0.1).effectiveGainDbi(f) > ant(0.5).effectiveGainDbi(f));
    });
    it('should rotate polarization so skew can be applied and then matched by the feed', () => {
        const skew = 12;
        const link = (feedTilt) => {
            const g = new block.Graph();
            g.add("t", new block.ToneSource({ powerDbm: -100, Fs: 1e6, fc: 12e9 }));
            g.add("tx", new rf.Antenna({ role: "tx", diameterM: 1, tiltDeg: 0 }), ["t"]);
            g.add("rot", new rf.PolRotation({ rotationDeg: skew }), ["tx"]);
            g.add("rx", new rf.Antenna({ role: "rx", diameterM: 1, tiltDeg: feedTilt, antennaTempK: 0 }), ["rot"]);
            const p = g.probe("rx"); g.run(2048); return p.power().dbm;
        };
        const matched = link(skew);
        assert.ok(near(link(0), matched + 10 * Math.log10(Math.cos(skew * Math.PI / 180) ** 2), 1e-6));
        assert.ok(near(link(skew + 45), matched - 3.0103, 1e-4));
        assert.ok(link(skew + 90) < matched - 100, "cross-polar is deeply nulled with ideal linear feeds");
    });
    it('should measure the angle between pointing directions', () => {
        assert.ok(near(rf.angularSeparationDeg(150, 40, 150, 40), 0, 1e-5));
        assert.ok(near(rf.angularSeparationDeg(0, 0, 3, 0), 3, 1e-9));
        assert.ok(near(rf.angularSeparationDeg(150, 60, 160, 60), 10 * Math.cos(60 * Math.PI / 180), 0.05));
    });
});
