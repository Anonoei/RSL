// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as rsl from "@rsl/ndarray";
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";
import * as rf from "@rsl/rf";

const dbm = (w) => 10 * Math.log10(w) + 30;
const source = (p = {}) => new block.ModSource({ symbolRate: 5e6, sps: 4, powerDbm: -10, ...p });
function run(blocks, { steps = 20, chunk = 4096 } = {}) {
    const g = new block.Graph();
    g.add("src", blocks[0]);
    const ids = ["src", ...g.chain(blocks.slice(1).map((b, i) => [`b${i}`, b]), "src")];
    const probes = ids.map(id => g.probe(id, 1 << 17));
    for (let i = 0; i < steps; i++) g.step(chunk);
    return { g, ids, probes, last: probes[probes.length - 1] };
}
/** power (W) between two frequencies from a spectrum {freq, dbmPerHz, rbw} */
function bandPower(s, lo, hi) {
    let p = 0;
    for (let k = 0; k < s.freq.length; k++) if (s.freq[k] >= lo && s.freq[k] < hi) p += 10 ** ((s.dbmPerHz[k] - 30) / 10) * s.rbw;
    return p;
}

describe("modem IF", () => {
    it('should interpolate without changing power or adding images', () => {
        const { last } = run([source(), new rf.Interpolator({ factor: 8 })]);
        assert.equal(last.meta.Fs, 160e6);
        assert.equal(last.meta.sps, 32);
        assert.ok(Math.abs(last.power().dbm + 10) < 0.2, `${last.power().dbm}`);
        const s = last.psd({ nfft: 1024, segments: 16 });
        assert.ok(dbm(bandPower(s, 15e6, 80e6)) < -60, `images ${dbm(bandPower(s, 15e6, 80e6))}`);
    });
    it('should go to a real 70 MHz IF, through DAC and filter, and back', () => {
        const chain = [source(), new rf.Interpolator({ factor: 12 }), new rf.Duc({ ifHz: 70e6 }),
            new rf.Dac({ bits: 12, fullScaleDbm: 5, images: 1 }), new rf.IfFilter({ centerHz: 70e6, bandwidthHz: 20e6 }),
            new rf.Ddc({ ifHz: 70e6, bandwidthHz: 20e6, taps: 255 })];
        const { probes, last } = run(chain);
        const duc = probes[2];
        assert.equal(duc.meta.domain, "real-if");
        assert.ok(duc.latest(100).data.every((v, i) => i % 2 === 0 || v === 0), "real samples");
        const s = duc.psd({ nfft: 1024, segments: 16 });
        assert.ok(Math.abs(dbm(bandPower(s, 60e6, 80e6)) + 13) < 0.3, "half the power at +IF");
        assert.ok(probes[3].bands.length === 2 && probes[3].bands[1].fc === 240e6, "an image around the sample rate");
        assert.equal(probes[4].bands.length, 1, "the filter removes it");
        assert.ok(probes[4].latest(100).data.every((v, i) => i % 2 === 0 || v === 0), "still real");
        assert.equal(last.meta.fc, 70e6);
        const droop = 20 * Math.log10(Math.sin(Math.PI * 70 / 240) / (Math.PI * 70 / 240));       // zero-order hold
        assert.ok(Math.abs(last.power().dbm - (-10 + droop)) < 0.3, `${last.power().dbm} vs ${-10 + droop}`);
    });
    it('should match its analytic spectrum', () => {
        const { g, ids, probes } = run([source(), new rf.Interpolator({ factor: 12 }), new rf.Duc({ ifHz: 70e6 }),
            new rf.Dac({ bits: 8, fullScaleDbm: 0 }), new rf.IfFilter({ centerHz: 70e6, bandwidthHz: 20e6 })], { steps: 40 });
        const scenes = g.spectrum(1024);
        ids.forEach((id, i) => {
            const want = block.psdSpectrum(scenes.get(id))[0].powerDbm;
            assert.ok(Math.abs(probes[i].power().dbm - want) < 0.5, `${id}: ${probes[i].power().dbm} vs ${want}`);
        });
    });
    it('should floor a locked LO at the multiplied reference noise', () => {
        const free = new rf.Converter({ loHz: 12.8e9 }), locked = new rf.Converter({ loHz: 12.8e9, reference: "external", refNoiseDb: 40, refLoopHz: 1000 });
        const at = (c, f) => 10 * Math.log10(rf.maskLinear(c.effectiveMask(), f));
        const floor = 10 * Math.log10(rf.maskLinear(rf.OCXO_10MHZ, 100)) + 40 + 20 * Math.log10(1280);
        assert.ok(Math.abs(at(locked, 100) - floor) < 1, `${at(locked, 100)} vs ${floor}`);
        assert.ok(Math.abs(at(locked, 1e5) - at(free, 1e5)) < 0.5, "outside the loop");
        assert.ok(at(locked, 100) > at(free, 100) + 10);
    });
});

describe("linearizer", () => {
    const models = {
        saleh: { model: "saleh", satInDbm: 0, psatDbm: 40, nfDb: 0 },
        rapp: { model: "rapp", gainDb: 40, psatDbm: 40, smoothness: 2, nfDb: 0 },
    };
    for (const [name, p] of Object.entries(models)) {
        it(`should make ${name} linear up to saturation`, () => {
            const amp = new rf.Amplifier({ ...p, linearizer: true }), curve = amp.curve(), G = 10 ** (amp.smallSignalGainDb() / 20);
            const sat = Math.sqrt(10 ** ((40 - 30) / 10));
            for (const f of [0.05, 0.3, 0.6, 0.9, 0.97]) {
                const [out, phase] = curve(f * sat / G);
                assert.ok(Math.abs(out / (f * sat) - 1) < 0.01, `amplitude at ${f}: ${out / (f * sat)}`);
                assert.ok(Math.abs(phase) < 0.01, `phase at ${f}: ${phase}`);
            }
            assert.ok(curve(10 * sat / G)[0] <= sat * 1.0001, "no more than saturation");
        });
    }
    const regrowth = (linearizer, drive = -12) => {
        const { g, last } = run([source({ powerDbm: drive, modulation: "16qam" }), new rf.Amplifier({ ...models.saleh, linearizer })], { steps: 24 });
        const s = last.psd({ nfft: 512, segments: 40 });
        const sampled = dbm(bandPower(s, -3e6, 3e6)) - dbm(bandPower(s, 4e6, 10e6));
        const c = g.spectrum(512).get("b0")[0], a = block.psdSpectrum([c])[0];
        return { sampled, analytic: dbm(bandPower(a, -3e6, 3e6)) - dbm(bandPower(a, 4e6, 10e6)) };
    };
    it('should lower spectral regrowth, in both engines', () => {
        const off = regrowth(false), on = regrowth(true);
        assert.ok(on.sampled > off.sampled + 8, `${off.sampled} -> ${on.sampled}`);
        assert.ok(Math.abs(on.analytic - on.sampled) < 3 && Math.abs(off.analytic - off.sampled) < 3, JSON.stringify({ off, on }));
    });
    it('should do the same as a separate stage, and less well with errors', () => {
        const measure = (pre) => {
            const amp = new rf.Amplifier({ ...models.saleh });
            const { last } = run([source({ powerDbm: -10, modulation: "16qam", sps: 8 }), new rf.Predistorter(amp, pre), amp], { steps: 24 });
            const s = last.psd({ nfft: 512, segments: 40 });
            return dbm(bandPower(s, -3e6, 3e6)) - dbm(bandPower(s, 4e6, 12e6));
        };
        const off = measure({ enabled: false }), ideal = measure({}), poor = measure({ phaseErrorDeg: 15, gainErrorDb: 1 });
        assert.ok(ideal > off + 8 && poor < ideal - 3, `${off} ${ideal} ${poor}`);
    });
    it('should undo a memory polynomial amplifier by indirect learning', () => {
        const pa = new rf.MemoryPolynomial([[[1, 0], [-0.12, 0.06], [-0.01, 0]], [[0.15, -0.05], [-0.03, 0.01], [0, 0]]]);
        const rng = new dsp.RNG(4);
        const x = new rsl.ndarray(20000, { dtype: "cf64" });          // bounded amplitude, as behind a pulse shaper
        for (let i = 0; i < x.size; i++) { const r = 0.9 * Math.sqrt(rng.uniform()), a = 2 * Math.PI * rng.uniform(); x.data[2 * i] = r * Math.cos(a); x.data[2 * i + 1] = r * Math.sin(a); }
        const frame = (data) => ({ data, meta: block.makeMeta({ Fs: 1 }) });
        const through = (b, d) => { b.reset(); return b.process1(frame(d)).data; };
        const y = through(pa, x);
        const error = (out) => dsp.metrics.evm(out.slice(10), x.astype("cf32").slice(10));
        const fitted = new rf.MemoryPolynomial(rf.fitMemoryPolynomial(y.astype("cf64"), x, 4, 4));
        const memoryless = new rf.MemoryPolynomial(rf.fitMemoryPolynomial(y.astype("cf64"), x, 1, 4));
        const none = error(y), full = error(through(pa, through(fitted, x))), flat = error(through(pa, through(memoryless, x)));
        assert.ok(full < none / 4, `${none} -> ${full}`);
        assert.ok(flat > 3 * full, `memoryless ${flat} vs ${full}`);
    });
});
