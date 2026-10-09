// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Analytic spectrum path: the same chain of blocks, but each band carries its power spectral density on a frequency
 * grid instead of samples. Blocks apply the same gains, filter responses, nonlinearity curves and noise sources as
 * the sample engine, so one evaluation costs a few array operations per block rather than thousands of samples.
 * It gives averages only: no waveform, constellation, eye, or loop transients.
 *
 * Bin k holds the density (W/Hz) at baseband frequency (k - N/2) Fs / N; the RF frequency follows `meta` exactly as
 * for samples. N is a power of two. Products of correlations are formed circularly, which matches the aliasing of the
 * sampled chain.
 */
import { ndarray, dt } from "@rsl/ndarray";
import { fft, ifft } from "@rsl/fft";
import type { Meta } from "./meta";
import { bandKey, toRf, markOverlaps } from "./scene";

export interface PsdBand {
    meta: Meta;
    /** wanted signal (and its linearly scaled copies) */
    signal: Float64Array;
    /** distortion created by nonlinearities */
    distortion: Float64Array;
    /** thermal, quantization and other added noise */
    noise: Float64Array;
    /**
     * A short unit-power record of the waveform (cf64, at the band's sample rate), present while the signal is a single
     * known carrier. Nonlinear blocks apply their curve to it to get gain and distortion for that modulation; without
     * it the signal is treated as Gaussian (many carriers, noise).
     */
    reference?: ndarray;
    /**
     * The same record as it stands after the nonlinearities passed so far, at unit power; `reference` stays the clean
     * waveform. Absent until a nonlinearity has acted, and dropped when a filter reshapes the band, which it does not
     * follow.
     */
    shaped?: ndarray;
    /** one id per source the band's signal comes from, so that copies of one signal can be told apart when combined */
    sources?: number[];
}

export type PsdScene = PsdBand[];

type Part = "signal" | "distortion" | "noise";
const PARTS: Part[] = ["signal", "distortion", "noise"];

export function emptyBand(meta: Meta, bins: number): PsdBand {
    if (bins < 8 || (bins & (bins - 1)) !== 0) throw new Error("spectrum bins must be a power of two, at least 8");
    return { meta, signal: new Float64Array(bins), distortion: new Float64Array(bins), noise: new Float64Array(bins) };
}

/** baseband frequency of bin k */
export function binFreq(b: PsdBand, k: number): number { const n = b.signal.length; return (k - n / 2) * b.meta.Fs / n; }

export function psdTotal(b: PsdBand): Float64Array {
    const out = new Float64Array(b.signal.length);
    for (let k = 0; k < out.length; k++) out[k] = b.signal[k]! + b.distortion[k]! + b.noise[k]!;
    return out;
}

/** power in watts of one part (default: everything) */
export function psdPower(b: PsdBand, part?: Part): number {
    let s = 0;
    for (const p of part ? [part] : PARTS) for (const v of b[p]) s += v;
    return s * b.meta.Fs / b.signal.length;
}

/** apply `fn(array, part)` to each part */
export function mapPsd(b: PsdBand, fn: (a: Float64Array, part: Part) => Float64Array, meta: Meta = b.meta): PsdBand {
    const out: PsdBand = { meta, signal: fn(b.signal, "signal"), distortion: fn(b.distortion, "distortion"), noise: fn(b.noise, "noise") };
    if (b.reference) out.reference = b.reference;
    if (b.shaped) out.shaped = b.shaped;
    if (b.sources) out.sources = b.sources;
    return out;
}

/** multiply by a power gain: a number, or one value per bin */
export function scalePsd(b: PsdBand, gain: number | Float64Array, meta: Meta = b.meta): PsdBand {
    const out = mapPsd(b, a => typeof gain === "number" ? a.map(v => v * gain) : a.map((v, k) => v * gain[k]!), meta);
    if (out.shaped && typeof gain !== "number" && reshapes(b, gain)) delete out.shaped;
    return out;
}

/** whether a gain per bin differs by more than 1 dB across the bins that hold the signal and its distortion */
function reshapes(b: PsdBand, gain: Float64Array): boolean {
    let peak = 0, lo = Infinity, hi = 0;
    for (let k = 0; k < gain.length; k++) peak = Math.max(peak, b.signal[k]! + b.distortion[k]!);
    for (let k = 0; k < gain.length; k++) {
        if (b.signal[k]! + b.distortion[k]! <= 0.01 * peak) continue;
        lo = Math.min(lo, gain[k]!); hi = Math.max(hi, gain[k]!);
    }
    return hi > 1.26 * lo;
}

const turns = new WeakMap<ndarray, Map<string, ndarray>>();
/** one result per record and change, so that blocks that cache by record see the same one again */
function once(x: ndarray, change: string, make: () => ndarray): ndarray {
    let made = turns.get(x);
    if (!made) turns.set(x, made = new Map());
    let y = made.get(change);
    if (!y) {
        made.set(change, y = make());
        if (made.size > 16) made.delete(made.keys().next().value!);
    }
    return y;
}

const conjugated = (x: ndarray) => once(x, "conj", () => x.conj());

/** a record moved up by df Hz at sample rate fs */
function turned(x: ndarray, df: number, fs: number): ndarray { return once(x, `${df}|${fs}`, () => rotate(x, df, fs)); }

function rotate(x: ndarray, df: number, fs: number): ndarray {
    const y = ndarray._raw(dt.cf64, [x.size]);
    for (let i = 0; i < x.size; i++) {
        const a = 2 * Math.PI * df * i / fs, c = Math.cos(a), s = Math.sin(a), re = x.data[2 * i]!, im = x.data[2 * i + 1]!;
        y.data[2 * i] = re * c - im * s; y.data[2 * i + 1] = re * s + im * c;
    }
    return y;
}

/** add white noise of density `density` (W/Hz) */
export function addNoise(b: PsdBand, density: number): PsdBand {
    if (!(density > 0)) return b;
    return { ...b, noise: b.noise.map(v => v + density) };
}

/** shift the spectrum up by df Hz within the window (wraps like the sampled signal) */
export function shiftPsd(b: PsdBand, df: number): PsdBand {
    if (df === 0) return b;
    const n = b.signal.length, s = df * n / b.meta.Fs, whole = Math.floor(s), frac = s - whole;
    const moved = mapPsd(b, a => {
        const out = new Float64Array(n);
        for (let k = 0; k < n; k++) {
            const j = (((k + whole) % n) + n) % n;
            out[j] = out[j]! + a[k]! * (1 - frac);
            out[(j + 1) % n] = out[(j + 1) % n]! + a[k]! * frac;
        }
        return out;
    });
    // the records move with the spectrum, or a following nonlinearity would put its distortion at the old place
    if (moved.reference) moved.reference = turned(moved.reference, df, b.meta.Fs);
    if (moved.shaped) moved.shaped = turned(moved.shaped, df, b.meta.Fs);
    return moved;
}

/** S(f) -> S(-f), the spectrum of the conjugated signal */
export function mirrorPsd(b: PsdBand, meta: Meta = b.meta): PsdBand {
    const n = b.signal.length;
    const out = mapPsd(b, a => a.map((_, k) => a[(n - k) % n]!), meta);
    if (out.reference) out.reference = conjugated(out.reference);
    if (out.shaped) out.shaped = conjugated(out.shaped);
    return out;
}

/**
 * What two bands about to be added come from. Powers are added as if the two were unrelated; when both hold the same
 * source's signal they really add by phase, which the spectrum path cannot know, so that is returned as a reason to tag
 * the result `approx`. A part 40 dB below the other does not matter.
 */
export function combinedSources(a: PsdBand, b: PsdBand): { sources?: number[]; approx?: string } {
    const sources = [...new Set([...(a.sources ?? []), ...(b.sources ?? [])])];
    if (!sources.length) return {};
    const pa = psdPower(a), pb = psdPower(b);
    const copies = a.sources?.some(id => b.sources?.includes(id)) && Math.min(pa, pb) > 1e-4 * Math.max(pa, pb);
    return copies ? { sources, approx: "copies of one signal combine: powers are added as if unrelated" } : { sources };
}

/** add bands that share a window and orientation (uncorrelated powers add); the rest stay separate */
export function combinePsd(scene: PsdScene): PsdScene {
    const out: PsdScene = [], index = new Map<string, number>();
    for (const b of scene) {
        const key = bandKey(b.meta), at = index.get(key);
        if (at === undefined) { index.set(key, out.length); out.push(b); continue; }
        const prev = out[at]!;
        if (prev.signal.length !== b.signal.length) throw new Error("cannot combine spectra with different bin counts");
        const label = [prev.meta.label, b.meta.label].filter(Boolean).join("+") || undefined;
        const meta: Meta = { ...prev.meta, tags: { ...prev.meta.tags }, carriers: [...(prev.meta.carriers ?? []), ...(b.meta.carriers ?? [])],
            noiseTemp: prev.meta.noiseTemp + b.meta.noiseTemp };
        if (label !== undefined) meta.label = label;
        const from = combinedSources(prev, b);
        if (from.approx) meta.tags.approx = from.approx;
        const sum = (p: Part) => prev[p].map((v, k) => v + b[p][k]!);
        const merged: PsdBand = { meta, signal: sum("signal"), distortion: sum("distortion"), noise: sum("noise") };
        if (from.sources) merged.sources = from.sources;
        // the reference waveform survives only if one input holds essentially all the power
        const pa = psdPower(prev), pb = psdPower(b), big = pa >= pb ? prev : b;
        if (Math.min(pa, pb) < 0.01 * Math.max(pa, pb) && big.reference) {
            merged.reference = big.reference;
            if (big.shaped) merged.shaped = big.shaped;
        }
        out[at] = merged;
    }
    const metas = markOverlaps(out.map(b => b.meta));
    return out.map((b, i) => (metas[i] === b.meta ? b : { ...b, meta: metas[i]! }));
}

/** the reference waveform, if the band is still essentially that single carrier */
export function singleCarrier(b: PsdBand): ndarray | undefined {
    return b.reference && psdPower(b, "signal") > 0.9 * psdPower(b) ? b.reference : undefined;
}

/** the mean of |x|^(2 order) over a unit-power reference record */
export function envelopeMoment(x: ndarray, order: number): number {
    let s = 0;
    for (let i = 0; i < x.size; i++) s += (x.data[2 * i]! ** 2 + x.data[2 * i + 1]! ** 2) ** order;
    return s / x.size;
}

/** autocorrelation (cf64, lag 0 first) of a centered density sampled on its grid: R[m] = sum_k S_k df e^(j 2 pi k m / N) */
export function psdToAcf(a: Float64Array, fs: number): ndarray {
    const n = a.length, x = ndarray._raw(dt.cf64, [n]);
    for (let i = 0; i < n; i++) x.data[2 * i] = a[(i + n / 2) % n]! * fs;     // ifft divides by n
    return ifft(x);
}
/** the density belonging to an autocorrelation (inverse of `psdToAcf`; tiny negative round-off is clipped) */
export function acfToPsd(r: ndarray, fs: number): Float64Array {
    const n = r.size, X = fft(r), out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[(i + n / 2) % n] = Math.max(0, X.data[2 * i]! / fs);
    return out;
}

/** |H|^2 of an FIR (real taps, plus imaginary taps if any) at the N bin frequencies */
export function firPower(re: ArrayLike<number>, im: ArrayLike<number> | null, bins: number): Float64Array {
    const x = ndarray._raw(dt.cf64, [bins]);
    for (let i = 0; i < re.length; i++) {                     // folding the taps samples the transform exactly
        const j = i % bins;
        x.data[2 * j] = x.data[2 * j]! + re[i]!;
        if (im) x.data[2 * j + 1] = x.data[2 * j + 1]! + im[i]!;
    }
    const X = fft(x), out = new Float64Array(bins);
    for (let i = 0; i < bins; i++) out[(i + bins / 2) % bins] = X.data[2 * i]! ** 2 + X.data[2 * i + 1]! ** 2;
    return out;
}

const dbm = (w: number) => 10 * Math.log10(Math.max(w, 1e-40)) + 30;

/** the scene as plot segments on the absolute RF axis, in the same shape as `Probe.spectrum` */
export function psdSpectrum(scene: PsdScene) {
    return scene.map(b => {
        const n = b.signal.length, total = psdTotal(b), freq = new Float64Array(n), p = new Float64Array(n);
        for (let k = 0; k < n; k++) {
            const j = b.meta.inverted ? n - 1 - k : k;
            freq[k] = toRf(b.meta, binFreq(b, j)); p[k] = dbm(total[j]!);
        }
        return { label: b.meta.label, fc: b.meta.fc, inverted: b.meta.inverted, freq, dbmPerHz: p, rbw: b.meta.Fs / n, powerDbm: dbm(psdPower(b)) };
    }).sort((a, b) => a.freq[0]! - b.freq[0]!);
}

/**
 * Carrier, noise and distortion inside `bandwidthHz` centered `offsetHz` from the band center (baseband), and the
 * resulting ratios in dB. The carrier is the whole signal part inside the bandwidth.
 */
export function carrierToNoise(b: PsdBand, bandwidthHz: number, offsetHz = 0) {
    const n = b.signal.length, df = b.meta.Fs / n;
    let c = 0, nz = 0, d = 0;
    for (let k = 0; k < n; k++) {
        // the share of this bin that lies inside the measurement bandwidth
        const f = binFreq(b, k), w = Math.max(0, Math.min(f + df / 2, offsetHz + bandwidthHz / 2) - Math.max(f - df / 2, offsetHz - bandwidthHz / 2));
        c += b.signal[k]! * w; nz += b.noise[k]! * w; d += b.distortion[k]! * w;
    }
    return { carrierDbm: dbm(c), noiseDbm: dbm(nz), distortionDbm: dbm(d),
        cnDb: 10 * Math.log10(c / nz), cnidDb: 10 * Math.log10(c / (nz + d)), cn0DbHz: 10 * Math.log10(c / (nz / bandwidthHz)) };
}
