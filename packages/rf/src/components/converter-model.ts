// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * What a data converter does to one stream of samples besides rounding: input noise, static error, dither, noise
 * shaping and delta-sigma loops, unit-element mismatch with dynamic element matching, predistortion, time-interleaving
 * mismatch and gain ranging. A `Quantizer` converts one rail one sample at a time (so the result does not depend on the
 * chunk size); the functions after it are the same on a spectrum.
 */
import { ParamSpec, Params, PsdBand, PsdScene, addNoise, binFreq, mapPsd, psdPower, psdTotal, scalePsd, shiftPsd, singleCarrier, withMeta } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import type { ndarray } from "@rsl/ndarray";
import { staticNonlinearity } from "./clipping";

// ------------------------------------------------------------------ settings

export type Dither = "none" | "rectangular" | "triangular" | "shaped";
export type Dem = "none" | "random" | "data-weighted";

/** the settings both converters have */
export const FLAW_PARAMS: ParamSpec[] = [
    { name: "noiseLsb", level: "expert" as const, label: "Input noise (rms)", type: "number", default: 0, unit: "LSB", min: 0 },
    { name: "inlLsb", level: "expert" as const, label: "Integral nonlinearity (S-shaped, peak)", type: "number", default: 0, unit: "LSB", min: 0 },
    { name: "dnlLsb", level: "expert" as const, label: "Differential nonlinearity (rms code width)", type: "number", default: 0, unit: "LSB", min: 0 },
    { name: "dither", level: "advanced" as const, label: "Dither", type: "enum", default: "none", options: ["none", "rectangular", "triangular", "shaped"] },
    { name: "noiseShaping", level: "expert" as const, label: "Noise shaping order", type: "int", default: 0, min: 0, max: 3 },
    { name: "shapingLoop", level: "expert" as const, label: "Noise shaping by", type: "enum", default: "error-feedback", options: ["error-feedback", "delta-sigma"] },
];
/** the settings of the ADC alone (a DAC cannot take a dither back out) */
export const ADC_FLAW_PARAMS: ParamSpec[] = [
    { name: "ditherSubtractive", level: "expert" as const, label: "Subtract the dither again", type: "bool", default: false },
    { name: "gainRanging", level: "expert" as const, label: "Gain ranging", type: "bool", default: false },
    { name: "rangeStepDb", level: "expert" as const, label: "Gain range step", type: "number", default: 6, unit: "dB", min: 1, max: 20 },
    { name: "rangeReleaseSamples", level: "expert" as const, label: "Gain range release time", type: "int", default: 1024, unit: "samples", min: 1 },
    { name: "interleave", level: "expert" as const, label: "Time-interleaved channels", type: "int", default: 1, min: 1, max: 16 },
    { name: "tiOffsetLsb", level: "expert" as const, label: "Channel offset mismatch (rms)", type: "number", default: 0, unit: "LSB", min: 0 },
    { name: "tiGainPct", level: "expert" as const, label: "Channel gain mismatch (rms)", type: "number", default: 0, unit: "%", min: 0 },
    { name: "tiSkewPs", level: "expert" as const, label: "Channel timing skew (rms)", type: "number", default: 0, unit: "ps", min: 0 },
    { name: "tiCalibrate", level: "expert" as const, label: "Calibrate the channels", type: "bool", default: false },
    { name: "tiCalibrationDb", level: "expert" as const, label: "Calibration removes", type: "number", default: 40, unit: "dB", min: 0 },
];
/** the settings of the DAC alone */
export const DAC_FLAW_PARAMS: ParamSpec[] = [
    { name: "elementMismatchPct", level: "expert" as const, label: "Unit element mismatch (rms)", type: "number", default: 0, unit: "%", min: 0 },
    { name: "dem", level: "expert" as const, label: "Dynamic element matching", type: "enum", default: "none", options: ["none", "random", "data-weighted"] },
    { name: "dpd", level: "expert" as const, label: "Predistort for the measured levels", type: "bool", default: false },
    { name: "inverseSinc", level: "advanced" as const, label: "Inverse-sinc equalizer", type: "bool", default: false },
    { name: "mode", level: "basic" as const, label: "Output mode", type: "enum", default: "normal", options: ["normal", "mix"] },
];

export interface Flaws {
    bits: number; noiseLsb: number; inlLsb: number; dnlLsb: number;
    dither: Dither; subtractive: boolean; order: number; loop: "error-feedback" | "delta-sigma";
    elementPct: number; dem: Dem; dpd: boolean;
}
/** the converter flaws in a block's settings (a setting the block does not have is off) */
export function flawsOf(p: Params): Flaws {
    return {
        bits: Number(p.bits), noiseLsb: Number(p.noiseLsb ?? 0), inlLsb: Number(p.inlLsb ?? 0), dnlLsb: Number(p.dnlLsb ?? 0),
        dither: String(p.dither ?? "none") as Dither, subtractive: !!p.ditherSubtractive, order: Number(p.noiseShaping ?? 0),
        loop: String(p.shapingLoop ?? "error-feedback") as Flaws["loop"], elementPct: Number(p.elementMismatchPct ?? 0),
        dem: String(p.dem ?? "none") as Dem, dpd: !!p.dpd,
    };
}

/** whether anything beyond plain rounding is asked of the quantizer */
export const isPlain = (f: Flaws) => !(f.noiseLsb || f.inlLsb || f.dnlLsb || f.elementPct || f.order || f.dither !== "none");

// ------------------------------------------------------------------ static levels

/** FNV-style mix of a number to seed the streams of one converter */
const mix = (seed: number, salt: number) => (Math.imul(seed ^ salt, 0x9e3779b1) >>> 0) || 1;

/** the transfer curve of one rail: where each code really lands, as errors in LSB */
export class Curve {
    /** error of code k (k = code + 2^(bits-1)), LSB: S-shaped INL and the running sum of random code widths */
    readonly err: Float64Array;
    /** the error of each unit element, LSB (a unary converter with `elements` of them) */
    readonly elements: Float64Array;
    constructor(readonly bits: number, inlLsb: number, dnlLsb: number, elementPct: number, dem: Dem, seed: number) {
        const n = 2 ** bits;
        if (dnlLsb > 0 && bits > 16) throw new Error("DNL is modelled up to 16 bits");
        if (elementPct > 0 && bits > 10) throw new Error("unit-element mismatch is modelled up to 10 bits");
        this.err = new Float64Array(inlLsb > 0 || dnlLsb > 0 || elementPct > 0 ? n : 0);
        this.elements = new Float64Array(elementPct > 0 ? n - 1 : 0);
        if (!this.err.length) return;
        const dnl = new dsp.RNG(mix(seed, 0xd11)), unit = new dsp.RNG(mix(seed, 0xe1e));
        let walk = 0, units = 0;
        for (let i = 0; i < this.elements.length; i++) this.elements[i] = unit.normal() * elementPct / 100;
        for (let k = 0; k < n; k++) {
            if (k > 0) {
                walk += dnl.normal() * dnlLsb;
                // with matching, the elements' errors are not a fixed curve: they are added per sample
                if (dem === "none" && elementPct > 0) units += this.elements[k - 1]!;
            }
            this.err[k] = inlLsb * Math.sin(Math.PI * (2 * k / (n - 1) - 1)) + walk + units;
        }
    }
    /** the static error at input fraction x of full scale (-1..1), LSB: for the spectrum path */
    errorAt(x: number): number {
        if (!this.err.length) return 0;
        const n = this.err.length, k = Math.max(0, Math.min(n - 1, Math.floor((x + 1) / 2 * n)));
        return this.err[k]!;
    }
}

// ------------------------------------------------------------------ the quantizer

/** the weights that give a noise transfer function (1 - z^-1)^L as 1 + sum h_k z^-k */
const HOLD = [[], [-1], [-2, 1], [-3, 3, -1]];

/**
 * One rail of a converter: `convert` takes the value to be converted (volts) and gives what the converter puts out.
 * `fullScale` is the amplitude that is the top code's edge.
 */
export class Quantizer {
    readonly step: number;
    private levels: number;
    private half: number;
    private curve: Curve;
    private noise: dsp.RNG;
    private dither: dsp.RNG;
    private past: number[] = [0, 0, 0];
    private lastRect = 0;
    private integrators = [0, 0];
    private previous = 0;
    private order: number;
    // unit elements: the order in use, the pointer of data-weighted matching, running sums for it
    private pick: Uint16Array;
    private pointer = 0;
    private prefix: Float64Array;
    private mix: dsp.RNG;
    /** what the last conversion added as dither, volts (an ADC takes it out again) */
    lastDither = 0;

    constructor(private f: Flaws, readonly fullScale: number, seed: number) {
        this.levels = 2 ** f.bits; this.half = this.levels / 2; this.step = 2 * fullScale / this.levels;
        this.curve = new Curve(f.bits, f.inlLsb, f.dnlLsb, f.elementPct, f.dem, seed);
        this.noise = new dsp.RNG(mix(seed, 0x701)); this.dither = new dsp.RNG(mix(seed, 0xd17)); this.mix = new dsp.RNG(mix(seed, 0xde3));
        this.order = f.loop === "delta-sigma" ? Math.min(f.order, 2) : f.order;
        if (f.loop === "delta-sigma" && f.order > 2) throw new Error("a delta-sigma loop has order 1 or 2");
        const n = this.curve.elements.length;
        this.pick = Uint16Array.from({ length: n }, (_, i) => i);
        this.prefix = new Float64Array(2 * n + 1);
        for (let i = 0; i < 2 * n; i++) this.prefix[i + 1] = this.prefix[i]! + this.curve.elements[i % n]!;
    }

    /** the dither of this sample, in steps */
    private rect(): number { return this.dither.uniform() - 0.5; }
    private nextDither(): number {
        switch (this.f.dither) {
            case "rectangular": return this.rect();
            case "triangular": return this.rect() + this.rect();
            case "shaped": { const r = this.rect(), d = r - this.lastRect; this.lastRect = r; return d; }
            default: return 0;
        }
    }

    /** the code a value lands in, clipping at the ends */
    private codeOf(u: number): number { return Math.max(-this.half, Math.min(this.half - 1, Math.floor(u / this.step))); }

    /** where a code really puts the output, volts */
    private level(code: number): number {
        const k = code + this.half, ideal = (code + 0.5) * this.step;
        let e = this.curve.err.length ? this.curve.err[k]! : 0;
        // dynamic element matching: k elements on, chosen at random or round the circle
        if (this.curve.elements.length && this.f.dem !== "none") {
            const n = this.curve.elements.length;
            if (this.f.dem === "random") {
                let sum = 0;
                for (let i = 0; i < k; i++) {
                    const j = i + Math.floor(this.mix.uniform() * (n - i)), t = this.pick[i]!;
                    this.pick[i] = this.pick[j]!; this.pick[j] = t;
                    sum += this.curve.elements[this.pick[i]!]!;
                }
                e += sum;
            } else {
                e += this.prefix[this.pointer + k]! - this.prefix[this.pointer]!;
                this.pointer = (this.pointer + k) % n;
            }
        }
        return ideal + e * this.step;
    }

    convert(v: number): number {
        const f = this.f, step = this.step;
        if (f.noiseLsb > 0) v += f.noiseLsb * step * this.noise.normal();
        let u = v;
        const d = this.nextDither() * step;
        let y: number;
        if (f.loop === "delta-sigma" && this.order > 0) {
            // integrators driven by the input and the output; the output follows the input after `order` samples
            const w = this.order === 1 ? this.integrators[0]! : this.integrators[1]!;
            y = (this.codeOf(w + d) + 0.5) * step;
            const [a, b] = this.integrators;
            this.integrators[0] = a! + (u - y);
            if (this.order === 2) this.integrators[1] = b! + a! - 2 * y;
            this.previous = y;
            this.lastDither = d;
            return this.level(this.codeOf(w + d)) - (f.subtractive ? d : 0);
        }
        // error feedback: the quantizer is given what cancels the error it made before, so that the error is shaped
        const h = HOLD[this.order]!;
        for (let k = 0; k < h.length; k++) u += h[k]! * this.past[k]!;
        let code = this.codeOf(u + d);
        if (f.dpd && (this.curve.err.length || this.curve.elements.length)) code = this.nearest(u + d, code);
        y = (code + 0.5) * step;
        const e = Math.max(-step, Math.min(step, y - (u + d)));
        for (let k = h.length - 1; k > 0; k--) this.past[k] = this.past[k - 1]!;
        if (h.length) this.past[0] = e;
        this.lastDither = d;
        return this.level(code) - (f.subtractive ? d : 0);
    }

    /** the code whose real level is nearest the wanted one: predistortion from the measured table */
    private nearest(want: number, from: number): number {
        let best = from, off = Infinity;
        for (let c = Math.max(-this.half, from - 32); c <= Math.min(this.half - 1, from + 32); c++) {
            const k = c + this.half, got = (c + 0.5) * this.step + this.curve.err[k]! * this.step;
            if (Math.abs(got - want) < off) { off = Math.abs(got - want); best = c; }
        }
        return best;
    }

    /** the static error of the converter at a value, volts (for the spectrum) */
    errorAt(v: number): number { return this.curve.errorAt(v / this.fullScale) * this.step; }
}

// ------------------------------------------------------------------ the same on a spectrum

/** |NTF|^2 of order L at baseband frequency f of a stream sampled at Fs */
export const ntfPower = (order: number, f: number, fs: number) => (2 * Math.sin(Math.PI * f / fs)) ** (2 * order);

/** white-ish noise whose density is `density * shape(f)` (f baseband), added to a band */
export function addShapedNoise(b: PsdBand, density: number, shape: (f: number) => number): PsdBand {
    if (!(density > 0)) return b;
    const noise = b.noise.map((v, k) => v + density * shape(binFreq(b, k)));
    return { ...b, noise };
}

export interface Geometry {
    /** the amplitude that is full scale on each rail, volts */
    fullScale: number;
    /** sample rate of the stream, Hz */
    fs: number;
    /** 2 for the two rails of an I/Q converter, 1 for a real one */
    rails: number;
    /** the band's carrier record, if it is one carrier */
    record?: ndarray | undefined;
}

/**
 * The noise and distortion a converter adds to a spectrum. Quantization error is taken as white with variance
 * step^2 / 12 per rail, shaped by the noise transfer function; dither that is not taken out adds to it; static error is
 * split into a scaled copy and spread distortion.
 */
export function convertPsd(b: PsdBand, f: Flaws, g: Geometry, seed: number): PsdBand {
    const step = 2 * g.fullScale / 2 ** f.bits, q = g.rails * step * step / 12 / g.fs;
    const order = f.loop === "delta-sigma" ? Math.min(f.order, 2) : f.order;
    let x = b;
    // static error: levels that are not where they should be
    const quantizer = new Quantizer({ ...f, order: 0, dither: "none", noiseLsb: 0 }, g.fullScale, seed);
    if (f.inlLsb > 0 || f.dnlLsb > 0 || (f.elementPct > 0 && f.dem === "none")) {
        x = staticNonlinearity(x, v => quantizer.errorAt(v), g.rails === 2, g.record);
    }
    let tags: string | undefined;
    // thermal noise ahead of the converter
    x = addNoise(x, g.rails * (f.noiseLsb * step) ** 2 / g.fs);
    // quantization error through the noise transfer function
    x = addShapedNoise(x, q, fr => ntfPower(order, fr, g.fs));
    // dither the output keeps
    const keep = !f.subtractive;
    if (f.dither === "rectangular" && keep) x = addNoise(x, q);
    if (f.dither === "triangular" && keep) x = addNoise(x, 2 * q);
    if (f.dither === "shaped" && keep) x = addShapedNoise(x, q, fr => ntfPower(1, fr, g.fs));
    // element mismatch, matched dynamically: noise of k(N - k) / N unit errors, taken at mid-scale (data-weighted: shaped once)
    if (f.elementPct > 0 && f.dem !== "none") {
        const nElem = 2 ** f.bits - 1, sigma = f.elementPct / 100 * step, mid = sigma * sigma * nElem / 4;
        x = addShapedNoise(x, g.rails * mid / g.fs / (f.dem === "data-weighted" ? 2 : 1), fr => (f.dem === "data-weighted" ? ntfPower(1, fr, g.fs) : 1));
        tags = "element-matching noise is taken at mid-scale";
    }
    if (f.loop === "delta-sigma" && order > 0) tags = f.bits <= 2 ? "a few-level delta-sigma loop is not white-noise: taken as (1 - z^-1)^L" : "delta-sigma noise taken as (1 - z^-1)^L";
    return noted(x, tags ?? lowLevel(b, f, g));
}

/** `b` tagged `approx` with a reason, if there is one (a tag it came with stays) */
export function noted(b: PsdBand, reason: string | undefined | null): PsdBand {
    return reason ? { ...b, meta: withMeta(b.meta, { tags: { ...b.meta.tags, approx: b.meta.tags.approx ? `${b.meta.tags.approx}; ${reason}` : reason } }) } : b;
}

/**
 * A signal only a few steps big, undithered and without noise to shake it, leaves quantization error that follows the
 * signal; the spectrum takes it as white.
 */
export function lowLevel(b: PsdBand, f: Flaws, g: Geometry): string | undefined {
    const step = 2 * g.fullScale / 2 ** f.bits, order = f.loop === "delta-sigma" ? Math.min(f.order, 2) : f.order;
    return f.dither === "none" && !f.noiseLsb && order === 0 && psdPower(b) < (8 * step) ** 2 / g.rails
        ? "the signal is only a few steps big: quantization error is correlated with it, not white" : undefined;
}

// ------------------------------------------------------------------ interleaving

/** the mismatch of each channel: [offsets in volts, gain errors (fraction), skews in seconds], from the seed, less what calibration removes */
export function channelMismatch(p: Params, step: number, seed: number): { offset: Float64Array; gain: Float64Array; skew: Float64Array } {
    const m = Math.max(1, Number(p.interleave ?? 1)), rng = new dsp.RNG(mix(seed, 0x7a1));
    const left = p.tiCalibrate ? 10 ** (-Number(p.tiCalibrationDb ?? 0) / 20) : 1;
    const draw = (sigma: number) => Float64Array.from({ length: m }, () => rng.normal() * sigma * left);
    return { offset: draw(Number(p.tiOffsetLsb ?? 0) * step), gain: draw(Number(p.tiGainPct ?? 0) / 100), skew: draw(Number(p.tiSkewPs ?? 0) * 1e-12) };
}

/** the DFT coefficient j of a periodic sequence, magnitude squared of (1/M) sum e_n exp(-2 pi i j n / M) */
const lineJ = (e: Float64Array, j: number) => {
    const m = e.length;
    let re = 0, im = 0;
    for (let n = 0; n < m; n++) { re += e[n]! * Math.cos(2 * Math.PI * j * n / m); im -= e[n]! * Math.sin(2 * Math.PI * j * n / m); }
    return (re * re + im * im) / (m * m);
};

/**
 * What mismatch between interleaved channels does to the spectrum of a real signal: offsets put lines at j Fs / M, gain
 * errors and skews put copies of the signal around those, the skew's weighted by (2 pi f)^2.
 */
export function interleavePsd(b: PsdBand, mis: { offset: Float64Array; gain: Float64Array; skew: Float64Array }, fs: number): PsdBand {
    const m = mis.gain.length;
    if (m < 2) return b;
    const n = b.signal.length, derivative = mapPsd(b, a => a.map((v, k) => v * (2 * Math.PI * binFreq(b, k)) ** 2));
    let out = b;
    const copies: PsdBand[] = [];
    for (let j = 1; j < m; j++) {
        const eg = lineJ(mis.gain, j), es = lineJ(mis.skew, j), eo = lineJ(mis.offset, j);
        const bit = (src: PsdBand, w: number) => {
            if (!(w > 0)) return;
            const moved = shiftPsd(src, j * fs / m);
            copies.push(scalePsd({ ...moved, signal: new Float64Array(n), noise: new Float64Array(n), distortion: moved.signal.map((v, k) => v + moved.distortion[k]! + moved.noise[k]!) }, w));
        };
        bit(b, eg); bit(derivative, es);
        if (eo > 0) {
            // an offset is a line at the channel rate's multiples: spread over its bin
            const k = Math.round(j * n / m) + n / 2, line = new Float64Array(n);
            line[k % n] = eo * n / fs;
            copies.push({ ...b, signal: new Float64Array(n), noise: new Float64Array(n), distortion: line });
        }
    }
    for (const c of copies) out = { ...out, distortion: out.distortion.map((v, k) => v + c.distortion[k]!) };
    return out;
}

// ------------------------------------------------------------------ gain ranging

/** the attenuation (in steps) that keeps a signal's peaks inside full scale; `crest` is peak over rms */
export function rangeFor(rmsVolts: number, crest: number, fullScale: number, stepDb: number): number {
    const over = 20 * Math.log10(Math.max(rmsVolts * crest, 1e-30) / fullScale);
    return over > 0 ? Math.ceil(over / stepDb) : 0;
}

/** gain ranging on a spectrum: attenuate to keep the peaks in, then lift the noise back by the same amount */
export function rangedPsd(b: PsdBand, p: Params, fullScale: number): { steps: number; scale: number } {
    const crest = singleCarrier(b) ? Math.SQRT2 : 4, steps = rangeFor(Math.sqrt(psdPower(b)), crest, fullScale, Number(p.rangeStepDb));
    return { steps, scale: 10 ** (steps * Number(p.rangeStepDb) / 10) };
}
export type { PsdScene };
void psdTotal;
