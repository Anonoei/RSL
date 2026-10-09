// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Oscillator phase noise: L(f) masks, and a generator that follows a mask from its lowest offset to half the sample
 * rate.
 *
 * The generator is a ladder of noise streams at fixed rates 4^k Hz, each shaped to the mask over its own two octaves,
 * [rate / 32, rate / 8], and read at the caller's instants. Neighbors cross over so that their powers add to one. The
 * streams below half the caller's sample rate depend only on the mask and the seed, so every reader of one oscillator sees
 * the same slow wander whatever its sample rate. One more stream, at the sample rate, covers what is left above them.
 */
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";

/** single-sideband phase noise L(f): pairs of [offset Hz, dBc/Hz], increasing offset */
export type PhaseNoiseMask = Array<[number, number]>;

/** a typical PLL synthesizer (illustrative; replace with the datasheet profile of the LO being modelled) */
export const PLL_PHASE_NOISE: PhaseNoiseMask = [[100, -70], [1e3, -85], [10e3, -95], [100e3, -105], [1e6, -125], [10e6, -140]];
/** a free-running dielectric resonator oscillator, as in a low-cost LNB (illustrative; use the datasheet) */
export const DRO_PHASE_NOISE: PhaseNoiseMask = [[100, -30], [1e3, -55], [10e3, -80], [100e3, -100], [1e6, -120], [10e6, -135]];
/** a good 10 MHz reference oscillator (illustrative OCXO profile; use the datasheet of the actual reference) */
export const OCXO_10MHZ: PhaseNoiseMask = [[1, -95], [10, -125], [100, -140], [1e3, -150], [10e3, -155], [100e3, -155]];

/** L(f) in linear (1/Hz) from a mask: log-frequency interpolation, flat beyond both ends */
export function maskLinear(mask: PhaseNoiseMask, f: number): number {
    if (f <= mask[0]![0]) return 10 ** (mask[0]![1] / 10);
    const last = mask[mask.length - 1]!;
    if (f >= last[0]) return 10 ** (last[1] / 10);
    let i = 1;
    while (mask[i]![0] < f) i++;
    const [f0, l0] = mask[i - 1]!, [f1, l1] = mask[i]!;
    return 10 ** ((l0 + (l1 - l0) * Math.log(f / f0) / Math.log(f1 / f0)) / 10);
}

/** rms phase error (rad) of a mask integrated over [fLow, fHigh]: sqrt(2 * integral L(f) df) */
export function integratedPhaseNoise(mask: PhaseNoiseMask, fLow: number, fHigh: number, steps = 4000): number {
    let acc = 0;
    const a = Math.log(fLow), b = Math.log(fHigh), d = (b - a) / steps;
    for (let i = 0; i < steps; i++) {
        const f = Math.exp(a + (i + 0.5) * d);
        acc += maskLinear(mask, f) * f * d;
    }
    return Math.sqrt(2 * acc);
}

/**
 * Phase noise of an LO locked to a reference: inside the loop bandwidth it cannot be better than the reference
 * multiplied up to the LO frequency, L_ref(f) + 20 log10(f_LO / f_ref). Outside it the oscillator's own mask applies.
 */
export function lockedMask(lo: PhaseNoiseMask, ref: PhaseNoiseMask, loHz: number, loopHz: number, refHz = 10e6): PhaseNoiseMask {
    const mult = 20 * Math.log10(Math.max(loHz, refHz) / refHz), out: PhaseNoiseMask = [];
    const from = Math.min(lo[0]![0], ref[0]![0]), to = lo[lo.length - 1]![0];
    for (let i = 0; i <= 60; i++) {
        const f = from * (to / from) ** (i / 60), own = 10 * Math.log10(maskLinear(lo, f));
        const floor = 10 * Math.log10(maskLinear(ref, f)) + mult;
        out.push([f, f <= loopHz ? Math.max(own, floor) : own]);
    }
    return out;
}

// ------------------------------------------------------------------ the generator

const TAPS = 1023, GRID = 8193;
/** samples made at a time: what the filter's 4096-point transform yields, so that none of its work is wasted */
const BLOCK = 4096 - (TAPS - 1);
const rateOf = (k: number) => 4 ** k;

/** share of the power, 0 to 1, that lies above a crossover: over one octave around it */
function above(f: number, crossover: number): number {
    const t = Math.log2(Math.max(f, 1e-30) / crossover) + 0.5;
    return t <= 0 ? 0 : t >= 1 ? 1 : Math.sin(Math.PI * t / 2) ** 2;
}

/** the filters made so far: a design costs far more than a caller needs to wait for twice */
const designs = new Map<string, Float64Array>();
/** taps that shape unit-variance white noise at `rate` to the mask's density times `share(f)` */
function design(mask: PhaseNoiseMask, rate: number, lower: number, upper: number): Float64Array {
    const key = `${mask.join(";")}|${rate}|${lower}|${upper}`;
    let h = designs.get(key);
    if (!h) {
        const freq: number[] = [], gain: number[] = [];
        for (let i = 0; i < GRID; i++) {
            const f = i === GRID - 1 ? rate / 2 : i * (rate / 2) / (GRID - 1);
            const share = (lower > 0 ? above(f, lower) : 1) * (upper > 0 ? 1 - above(f, upper) : 1);
            freq.push(f); gain.push(Math.sqrt(maskLinear(mask, f) * share * rate));
        }
        h = dsp.firwin2(TAPS, freq, gain, { fs: rate, nfreqs: GRID }).data as Float64Array;
        if (designs.size >= 128) designs.clear();
        designs.set(key, h);
    }
    return h;
}

/** one stream of shaped noise, made a whole block at a time so that it never depends on how it is read */
class Stream {
    private rng: dsp.RNG;
    private fir: dsp.FIR;
    private buffer = new Float64Array(0);
    /** the index of the first sample held; sample -1 exists for the interpolation at time 0 */
    private first = -1;
    constructor(taps: Float64Array, seed: number) {
        this.rng = new dsp.RNG(seed);
        this.fir = new dsp.FIR(taps);
        this.make(TAPS - 1);                    // the filter's history, so the noise is stationary from the start
    }
    private make(n: number): Float64Array {
        const w = ndarray._raw(dt.f64, [n]);
        for (let i = 0; i < n; i++) w.data[i] = this.rng.normal();
        return this.fir.process(w).data as Float64Array;
    }
    /** makes sure samples `from` to `to` are held, letting go of those before `from` */
    hold(from: number, to: number): { data: Float64Array; first: number } {
        if (to >= this.first + this.buffer.length) {
            const keep = this.buffer.subarray(Math.max(0, Math.min(this.buffer.length, from - this.first)));
            const start = Math.max(this.first, Math.min(from, this.first + this.buffer.length));
            const blocks = Math.ceil((to + 1 - (start + keep.length)) / BLOCK);
            const next = new Float64Array(keep.length + blocks * BLOCK);
            next.set(keep);
            for (let b = 0; b < blocks; b++) next.set(this.make(BLOCK), keep.length + b * BLOCK);
            this.buffer = next; this.first = start;
        }
        return { data: this.buffer, first: this.first };
    }
}

/** the seed of one stream of an oscillator */
const mix = (seed: number, k: number) => (Math.imul(seed ^ 0x9e3779b9, 0x01000193) ^ Math.imul(k + 1, 0x85ebca6b)) >>> 0;

/** the ladder's rungs for a mask and a sample rate: indices k, lowest first */
function rungs(mask: PhaseNoiseMask, fs: number): number[] {
    // the lowest rung is the first whose top lies an octave above the mask's lowest offset: it takes all below that
    let k = Math.max(1, Math.ceil(Math.log2(16 * mask[0]![0]) / 2));
    const out: number[] = [];
    // a rung is used when its upper crossover lies wholly below half the sample rate
    for (; rateOf(k) / 8 * Math.SQRT2 <= fs / 2; k++) out.push(k);
    return out;
}

/** Phase noise (rad) sampled at `fs`, consecutive samples from time 0. */
export class PhaseNoise {
    private streams: { k: number; stream: Stream }[] = [];
    private top!: Stream;
    private pos = 0;
    constructor(private mask: PhaseNoiseMask, private seed: number, private fs: number) { this.reset(); }
    reset() {
        const used = rungs(this.mask, this.fs);
        this.pos = 0;
        this.streams = used.map((k, i) => ({
            k, stream: new Stream(design(this.mask, rateOf(k), i ? rateOf(k) / 32 : 0, rateOf(k) / 8), mix(this.seed, k)),
        }));
        const lower = used.length ? rateOf(used[used.length - 1]!) / 8 : 0;
        this.top = new Stream(design(this.mask, this.fs, lower, 0), mix(this.seed, -2));
    }
    generate(n: number): Float64Array {
        const out = new Float64Array(n);
        if (!n) return out;
        const end = this.pos + n - 1, top = this.top.hold(this.pos, end);
        for (let i = 0; i < n; i++) out[i] = top.data[this.pos + i - top.first]!;
        for (const { k, stream } of this.streams) {
            const step = rateOf(k) / this.fs;
            const { data, first } = stream.hold(Math.floor(this.pos * step) - 1, Math.floor(end * step) + 2);
            for (let i = 0; i < n; i++) {
                // cubic (Lagrange) interpolation between the stream's samples
                const p = (this.pos + i) * step, j = Math.floor(p), u = p - j, o = j - first;
                const a = data[o - 1]!, b = data[o]!, c = data[o + 1]!, d = data[o + 2]!;
                out[i] = out[i]! + b + u * (c - a / 3 - b / 2 - d / 6 + u * ((a + c) / 2 - b + u * ((d - a) / 6 + (b - c) / 2)));
            }
        }
        this.pos += n;
        return out;
    }
}

/**
 * The two-sided density of the phase (rad^2/Hz) on a grid of `bins` across `fs`, 0 Hz at index bins / 2: the mean of
 * L(f) over each bin, so that the middle bin holds all of the slow wander.
 */
export function phaseNoiseDensity(mask: PhaseNoiseMask, fs: number, bins: number): Float64Array {
    const out = new Float64Array(bins), df = fs / bins, half = bins / 2;
    const mean = (lo: number, hi: number) => {
        const steps = 64;
        let sum = 0;
        // flat below the mask's first offset: linear steps there, logarithmic above
        const knee = Math.min(hi, Math.max(lo, mask[0]![0]));
        sum += maskLinear(mask, 0) * (knee - lo);
        if (hi > knee) {
            const a = Math.log(knee), d = (Math.log(hi) - a) / steps;
            for (let i = 0; i < steps; i++) { const f = Math.exp(a + (i + 0.5) * d); sum += maskLinear(mask, f) * f * d; }
        }
        return sum / (hi - lo);
    };
    for (let k = 0; k <= half; k++) {
        const v = k === 0 ? mean(0, df / 2) : mean((k - 0.5) * df, Math.min((k + 0.5) * df, fs / 2));
        if (k < half) out[half + k] = v;
        if (k > 0) out[half - k] = v;
    }
    return out;
}
