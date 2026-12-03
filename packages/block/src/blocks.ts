// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray } from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";
import { Block, Source, Stage, Description } from "./block";
import { Domain, Frame, Meta, Scene, makeMeta, withMeta } from "./meta";
import { bandKey, combine, orient } from "./scene";
import { NoiseSource } from "./noise";
import { PsdBand, PsdScene, emptyBand, scalePsd, addNoise, shiftPsd, mirrorPsd, combinePsd, firPower } from "./psd";

const dbmToWatts = (dbm: number) => 10 ** ((dbm - 30) / 10);

const references = new Map<string, ndarray>();
/** a short fixed-seed record of the shaped modulated signal at unit power (cached) */
function modReference(modulation: string, beta: number, sps: number, span: number): ndarray {
    const key = `${modulation}|${beta}|${sps}|${span}`;
    let r = references.get(key);
    if (r) return r;
    const c = dsp.constellation(modulation), symbols = Math.ceil(8192 / sps) + span;
    const x = new dsp.FIR(dsp.rrc(span * sps + 1, { sps, beta })).process(dsp.upsample(dsp.map(new dsp.RNG(12345).bits(symbols * c.bitsPerSymbol), c), sps));
    r = x.slice(span * sps, span * sps + 8192).astype("cf64");
    let p = 0;
    for (let i = 0; i < 2 * r.size; i++) p += r.data[i]! ** 2;
    const k = 1 / Math.sqrt(p / r.size);
    for (let i = 0; i < 2 * r.size; i++) r.data[i] = r.data[i]! * k;
    references.set(key, r);
    return r;
}

/** tells the sources apart on the spectrum path */
let nextSource = 1;
/** an id for a source of another file */
export const newSourceId = () => nextSource++;

/** Continuous tone at a baseband offset */
export class ToneSource extends Source {
    static override params = [
        { name: "Fs", level: "expert" as const, label: "Sample rate", type: "number" as const, default: 1e6, unit: "Hz", min: 1 },
        { name: "fc", level: "basic" as const, label: "Center frequency", type: "number" as const, default: 0, unit: "Hz", min: 0 },
        { name: "offset", level: "basic" as const, label: "Tone offset", type: "number" as const, default: 100e3, unit: "Hz" },
        { name: "powerDbm", level: "basic" as const, label: "Power", type: "number" as const, default: 0, unit: "dBm" },
    ];
    private nco = new dsp.NCO();
    private pos = 0;
    private id = nextSource++;
    reset() { this.nco.reset(); this.pos = 0; }
    generate(n: number): Frame {
        const x = this.nco.generate(n, this.num("offset"), this.num("Fs"), "cf32").mul(Math.sqrt(dbmToWatts(this.num("powerDbm"))));
        const meta = makeMeta({ Fs: this.num("Fs"), fc: this.num("fc"), pos: this.pos });
        this.pos += n;
        return { data: x, meta };
    }
    override psd(_in: PsdScene[], bins: number): PsdScene {
        const Fs = this.num("Fs"), b = emptyBand(makeMeta({ Fs, fc: this.num("fc") }), bins);
        const x = this.num("offset") * bins / Fs + bins / 2, k = Math.floor(x), frac = x - k, d = dbmToWatts(this.num("powerDbm")) * bins / Fs;
        const at = (i: number) => ((i % bins) + bins) % bins;
        b.signal[at(k)] = d * (1 - frac); b.signal[at(k + 1)] = b.signal[at(k + 1)]! + d * frac;
        // the record turns at the tone's offset, so that blocks with memory see it where it is
        const r = new ndarray(8192, { dtype: "cf64" });
        for (let i = 0; i < r.size; i++) {
            const a = 2 * Math.PI * this.num("offset") * i / Fs;
            r.data[2 * i] = Math.cos(a); r.data[2 * i + 1] = Math.sin(a);
        }
        b.reference = r;                       // constant envelope
        b.sources = [this.id];
        return [b];
    }
    describe(): Description {
        return { name: "Tone source", summary: "A single carrier at a fixed offset from the center frequency.", equations: ["x[n] = sqrt(P) exp(j 2 pi f n / Fs)"] };
    }
}

/**
 * Random data -> Gray-mapped symbols -> root-raised-cosine pulse shaping, at an exact average power.
 * Streaming: the output is the same however it is chunked.
 */
export class ModSource extends Source {
    static override params = [
        { name: "modulation", level: "basic" as const, label: "Modulation", type: "enum" as const, default: "qpsk", options: ["bpsk", "qpsk", "8psk", "16qam", "64qam"] },
        { name: "symbolRate", level: "basic" as const, label: "Symbol rate", type: "number" as const, default: 100e3, unit: "baud", min: 1 },
        { name: "sps", level: "advanced" as const, label: "Samples per symbol", type: "int" as const, default: 8, min: 2, max: 64 },
        { name: "beta", level: "basic" as const, label: "Roll-off", type: "number" as const, default: 0.35, min: 0, max: 1, step: 0.05 },
        { name: "spanSymbols", level: "advanced" as const, label: "Filter span", type: "int" as const, default: 16, unit: "symbols", min: 2, max: 64 },
        { name: "fc", level: "basic" as const, label: "Center frequency", type: "number" as const, default: 0, unit: "Hz", min: 0 },
        { name: "powerDbm", level: "basic" as const, label: "Power", type: "number" as const, default: 0, unit: "dBm" },
        { name: "seed", level: "expert" as const, label: "Data seed", type: "int" as const, default: 1, min: 0 },
    ];

    private rng = new dsp.RNG(1);
    private fir: dsp.FIR | null = null;
    private queue = new Float64Array(0);           // pending zero-stuffed symbols, interleaved
    private qlen = 0;                              // samples in queue
    private gain = 1;
    private pos = 0;
    private built = "";
    private id = nextSource++;

    reset() { this.built = ""; this.fir = null; this.qlen = 0; this.pos = 0; }

    /** (re)build filter and RNG when a structural parameter changed; power changes apply immediately */
    private build() {
        const key = ["modulation", "sps", "beta", "spanSymbols", "seed"].map(k => this.params[k]).join("|");
        if (key === this.built) return;
        this.built = key;
        const sps = this.num("sps"), taps = this.num("spanSymbols") * sps + 1;
        const h = dsp.rrc(taps, { sps, beta: this.num("beta") });
        let e = 0;
        for (let i = 0; i < taps; i++) e += h.data[i]! ** 2;
        this.fir = new dsp.FIR(h);
        // zero-stuffed unit-power symbols through h give mean power sum(h^2)/sps
        this.gain = 1 / Math.sqrt(e / sps);
        this.rng = new dsp.RNG(this.num("seed"));
        this.qlen = 0;
    }

    generate(n: number): Frame {
        this.build();
        const c = dsp.constellation(String(this.params.modulation)), sps = this.num("sps"), k = c.bitsPerSymbol;
        while (this.qlen < n) {
            const syms = dsp.upsample(dsp.map(this.rng.bits(k * 64), c), sps);
            const next = new Float64Array(2 * (this.qlen + syms.size));
            next.set(this.queue.subarray(0, 2 * this.qlen)); next.set(syms.data as Float64Array, 2 * this.qlen);
            this.queue = next; this.qlen += syms.size;
        }
        const chunk = new ndarray(n, { dtype: "cf64" });
        chunk.data.set(this.queue.subarray(0, 2 * n));
        this.queue = this.queue.slice(2 * n); this.qlen -= n;
        const y = this.fir!.process(chunk).mul(this.gain * Math.sqrt(dbmToWatts(this.num("powerDbm")))).astype("cf32");
        const rate = this.num("symbolRate");
        const meta = makeMeta({ Fs: rate * sps, fc: this.num("fc"), pos: this.pos, sps, symbolRate: rate,
            carriers: [{ offset: 0, symbolRate: rate, modulation: String(this.params.modulation) }] });
        this.pos += n;
        return { data: y, meta };
    }
    override psd(_in: PsdScene[], bins: number): PsdScene {
        const sps = this.num("sps"), rate = this.num("symbolRate"), Fs = rate * sps, mod = String(this.params.modulation);
        const h = dsp.rrc(this.num("spanSymbols") * sps + 1, { sps, beta: this.num("beta") });
        const b = emptyBand(makeMeta({ Fs, fc: this.num("fc"), sps, symbolRate: rate, carriers: [{ offset: 0, symbolRate: rate, modulation: mod }] }), bins);
        const H = firPower(h.data as Float32Array, null, bins);
        let sum = 0;
        for (const v of H) sum += v;
        const k = dbmToWatts(this.num("powerDbm")) * bins / (Fs * sum);
        for (let i = 0; i < bins; i++) b.signal[i] = H[i]! * k;
        b.reference = modReference(mod, this.num("beta"), sps, this.num("spanSymbols"));
        b.sources = [this.id];
        return [b];
    }
    describe(): Description {
        return { name: "Modulated source", summary: "Random bits mapped to Gray-coded PSK/QAM symbols and shaped with a root-raised-cosine filter.",
            equations: ["s(t) = sum_k a_k h_rrc(t - kT)", "P = power set exactly from the filter energy"] };
    }
}

/** Power gain/loss in dB (negative = attenuation) */
export class Gain extends Stage {
    static override accepts: Domain[] = ["baseband", "real-if", "symbols"];
    static override params = [{ name: "gainDb", level: "basic" as const, label: "Gain", type: "number" as const, default: 0, unit: "dB" }];
    process1(f: Frame): Frame { return { data: f.data.mul(10 ** (this.num("gainDb") / 20)), meta: withMeta(f.meta, { noiseTemp: f.meta.noiseTemp * 10 ** (this.num("gainDb") / 10) }) }; }
    override psd1(b: PsdBand): PsdBand {
        const g = 10 ** (this.num("gainDb") / 10);
        return scalePsd(b, g, withMeta(b.meta, { noiseTemp: b.meta.noiseTemp * g }));
    }
    describe(): Description { return { name: "Gain", summary: "Scales the signal power by a fixed number of dB.", equations: ["y = x * 10^(G/20)"] }; }
}

/** Adds white Gaussian noise of a fixed total power in the frame bandwidth */
export class Awgn extends Stage {
    static override params = [
        { name: "noiseDbm", level: "basic" as const, label: "Noise power (in Fs)", type: "number" as const, default: -60, unit: "dBm" },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private src = new NoiseSource();
    reset() { this.src.reset(); }
    /** the noise raises the system temperature by P / (k B), where B is Fs, or Fs/2 for a real signal */
    private after(m: Meta): Meta {
        const B = m.domain === "real-if" ? m.Fs / 2 : m.Fs;
        return withMeta(m, { noiseTemp: m.noiseTemp + dbmToWatts(this.num("noiseDbm")) / (1.380649e-23 * B) });
    }
    process1(f: Frame): Frame {
        const rng = this.src.get(this.num("seed"), bandKey(f.meta));
        const meta = f.meta.domain === "baseband" || f.meta.domain === "real-if" ? this.after(f.meta) : f.meta;
        return { data: dsp.awgn(f.data, dbmToWatts(this.num("noiseDbm")), rng), meta };
    }
    override psd1(b: PsdBand): PsdBand { return addNoise({ ...b, meta: this.after(b.meta) }, dbmToWatts(this.num("noiseDbm")) / b.meta.Fs); }
    describe(): Description { return { name: "AWGN", summary: "Adds white Gaussian noise; the power is the total across the sampled bandwidth.", equations: ["N0 = P_noise / Fs"] }; }
}

/** Any real FIR filter (taps given at construction) */
export class FIRBlock extends Stage {
    static override accepts: Domain[] = ["baseband", "real-if", "symbols"];
    private fir: dsp.FIR;
    constructor(taps: ndarray | ArrayLike<number>, readonly label = "FIR") { super(); this.fir = new dsp.FIR(taps); }
    reset() { this.fir.reset(); }
    process1(f: Frame): Frame { return { data: this.fir.process(f.data), meta: f.meta }; }
    override psd1(b: PsdBand): PsdBand { return scalePsd(b, firPower(this.fir.taps, this.fir.itaps, b.signal.length)); }
    describe(): Description { return { name: this.label, summary: "Finite impulse response filter.", equations: ["y[n] = sum_k h[k] x[n-k]"] }; }
}

/** Digital frequency shift inside the frame (does not change the RF center frequency) */
export class FreqShift extends Stage {
    static override accepts: Domain[] = ["baseband"];
    static override params = [{ name: "shiftHz", level: "basic" as const, label: "Shift", type: "number" as const, default: 0, unit: "Hz" }];
    private nco = new dsp.NCO();
    reset() { this.nco.reset(); }
    process1(f: Frame): Frame { return { data: this.nco.mix(f.data, this.num("shiftHz"), f.meta.Fs).astype("cf32"), meta: f.meta }; }
    override psd1(b: PsdBand): PsdBand { return shiftPsd(b, this.num("shiftHz")); }
    describe(): Description { return { name: "Frequency shift", summary: "Mixes the baseband signal with a complex exponential.", equations: ["y[n] = x[n] exp(j 2 pi f n / Fs)"] }; }
}

/**
 * Adds streams. Bands that share a window (fc, Fs, orientation) add sample by sample; bands at different
 * places in the spectrum stay separate, so the output is the union of the input scenes.
 */
export class Sum extends Block {
    static override minIn = 1;
    static override maxIn = 64;
    process(ins: Scene[]): Scene { return combine(ins.flat()).map(f => ({ data: f.data.astype("cf32"), meta: f.meta })); }
    override psd(ins: PsdScene[]): PsdScene { return combinePsd(ins.flat()); }
    describe(): Description { return { name: "Combiner", summary: "Adds signals together without loss. Bands at the same place in the spectrum add, and others stay separate." }; }
}

/** Re-express inverted bands without the lazy conjugate (what a receiver does to undo spectral inversion) */
export class Orient extends Stage {
    process1(f: Frame): Frame { return orient(f); }
    override psd1(b: PsdBand): PsdBand { return b.meta.inverted ? mirrorPsd(b, withMeta(b.meta, { inverted: false })) : b; }
    describe(): Description { return { name: "Un-invert", summary: "Conjugates the samples of a spectrally inverted band so that the spectrum reads in the normal direction.", equations: ["y = conj(x)"] }; }
}
