// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, dt } from "@rsl/ndarray";
import * as utils from "./utils";
import { window } from "./window";
import { ifft, FFTPlan } from "@rsl/fft";

export interface PulseOpts { sps: number; beta: number }

function pulse(taps: number, sps: number, fn: (t: number) => number, scale: number) {
    const h = ndarray._raw(dt.f32, [taps]);
    const center = (taps - 1) / 2;
    for (let i = 0; i < taps; i++) h.data[i] = scale * fn((i - center) / sps);
    return h;
}

/** Raised cosine, t in symbols; unit peak at the center tap */
export function rc(taps: number, opts: Partial<PulseOpts> = {}) {
    const beta = opts.beta ?? 0.35, sps = opts.sps ?? 4;
    return pulse(taps, sps, (t) => {
        if (beta === 0) return utils.sinc(t);
        const den = 1 - (2 * beta * t) ** 2;
        if (Math.abs(den) < 1e-9) return Math.PI / 4 * utils.sinc(1 / (2 * beta));
        return utils.sinc(t) * Math.cos(Math.PI * beta * t) / den;
    }, 1);
}

/** Root raised cosine, t in symbols, scaled by 1/sps (same convention as RPPS) */
export function rrc(taps: number, opts: Partial<PulseOpts> = {}) {
    const beta = opts.beta ?? 0.35, sps = opts.sps ?? 4;
    return pulse(taps, sps, (t) => {
        if (beta === 0) return utils.sinc(t);
        if (Math.abs(t) < 1e-9) return 1 + beta * (4 / Math.PI - 1);
        if (Math.abs(Math.abs(t) - 1 / (4 * beta)) < 1e-9) {
            return beta / Math.SQRT2 * ((1 + 2 / Math.PI) * Math.sin(Math.PI / (4 * beta)) + (1 - 2 / Math.PI) * Math.cos(Math.PI / (4 * beta)));
        }
        return (Math.sin(Math.PI * t * (1 - beta)) + 4 * beta * t * Math.cos(Math.PI * t * (1 + beta)))
            / (Math.PI * t * (1 - (4 * beta * t) ** 2));
    }, 1 / sps);
}

/** Gaussian pulse (bt = bandwidth-symbol-time product), unit DC gain */
export function gaussian(taps: number, opts: { sps?: number; bt?: number } = {}) {
    const sps = opts.sps ?? 4, bt = opts.bt ?? 0.3;
    const a = Math.sqrt(Math.log(2) / 2) / bt;
    const h = pulse(taps, sps, (t) => Math.exp(-((Math.PI * t / a) ** 2)), 1);
    let s = 0;
    for (let i = 0; i < taps; i++) s += h.data[i]!;
    for (let i = 0; i < taps; i++) h.data[i] = h.data[i]! / s;
    return h;
}

export type WindowSpec = string | [string, number];

/** Window-method FIR design (scipy.signal.firwin). cutoff is in Hz when fs is given, else normalized to Nyquist=1 */
export function firwin(numtaps: number, cutoff: number | number[],
        opts: { window?: WindowSpec; passZero?: boolean; scale?: boolean; fs?: number } = {}): ndarray {
    const wspec = opts.window ?? "hamming", passZero = opts.passZero ?? true, scale = opts.scale ?? true;
    const nyq = (opts.fs ?? 2) / 2;
    let cut = (Array.isArray(cutoff) ? cutoff : [cutoff]).map(c => c / nyq);
    if (cut.length === 0 || cut.some(c => c <= 0 || c >= 1)) throw new Error("cutoff must be within (0, Nyquist)");
    const passNyquist = ((cut.length & 1) === 1) !== passZero;
    if (passNyquist && numtaps % 2 === 0) throw new Error("A filter with an even number of taps cannot pass Nyquist");
    if (passZero) cut = [0, ...cut];
    if (passNyquist) cut = [...cut, 1];
    const bands: Array<[number, number]> = [];
    for (let i = 0; i < cut.length; i += 2) bands.push([cut[i]!, cut[i + 1]!]);

    const [name, beta] = typeof wspec === "string" ? [wspec, undefined] : wspec;
    const win = window(name, numtaps, beta === undefined ? {} : { beta });
    const alpha = 0.5 * (numtaps - 1);
    const h = ndarray._raw(dt.f64, [numtaps]);
    for (let i = 0; i < numtaps; i++) {
        const m = i - alpha;
        let v = 0;
        for (const [l, r] of bands) v += r * utils.sinc(r * m) - l * utils.sinc(l * m);
        h.data[i] = v * win.data[i]!;
    }
    if (scale) {
        const [l, r] = bands[0]!;
        const f = l === 0 ? 0 : r === 1 ? 1 : 0.5 * (l + r);
        let s = 0;
        for (let i = 0; i < numtaps; i++) s += h.data[i]! * Math.cos(Math.PI * (i - alpha) * f);
        for (let i = 0; i < numtaps; i++) h.data[i] = h.data[i]! / s;
    }
    return h;
}

function outType(x: ndarray) { return x.dtype.float ? x.dtype : dt.f64; }

/** filters at least this long, on chunks at least as long as the filter, are applied by FFT (overlap-save) */
const FFT_TAPS = 96;
/** the same for complex taps, whose direct form costs twice as much */
const FFT_COMPLEX_TAPS = 48;

/**
 * Streaming FIR filter. Taps may be real or complex (complex taps give a response that is not
 * symmetric about 0 Hz). Output is independent of how the input is chunked.
 */
export class FIR {
    readonly taps: Float64Array;                 // real part
    readonly itaps: Float64Array | null = null;  // imaginary part, only for complex taps
    private hist: Float64Array | null = null;    // last (L-1) inputs per component
    private comps = 0;
    private fft: { plan: FFTPlan; H: Float64Array } | null = null;

    constructor(taps: ndarray | ArrayLike<number>) {
        if (taps instanceof ndarray) {
            if (taps.dtype.complex) {
                const n = taps.size;
                this.taps = new Float64Array(n); this.itaps = new Float64Array(n);
                for (let i = 0; i < n; i++) { this.taps[i] = taps.data[2 * i]!; this.itaps[i] = taps.data[2 * i + 1]!; }
            } else this.taps = Float64Array.from(taps.data as any);
        } else this.taps = Float64Array.from(taps);
        if (this.taps.length === 0) throw new Error("FIR needs at least one tap");
    }
    reset() { this.hist = null; }

    process(x: ndarray): ndarray {
        return this.itaps ? this.processComplexTaps(x) : this.processRealTaps(x);
    }

    private processRealTaps(x: ndarray): ndarray {
        const L = this.taps.length, c = x.dtype.ncomp, n = x.size, hl = L - 1;
        if (this.hist === null || this.comps !== c) { this.hist = new Float64Array(hl * c); this.comps = c; }
        const out = ndarray._raw(outType(x), [...x.shape]);
        const H = this.hist, h = this.taps;
        const next = new Float64Array(hl * c);
        if (L >= FFT_TAPS && n >= L && c <= 2) {
            const u = new Float64Array((hl + n) * c);           // history followed by this chunk
            u.set(H);
            for (let i = 0; i < n * c; i++) u[hl * c + i] = x.data[i]!;
            this.overlapSave(u, out, c);
            this.hist = u.slice(n * c);
            return out;
        }
        const u = new Float64Array(hl + n);                    // history followed by this chunk, one component at a time
        for (let comp = 0; comp < c; comp++) {
            for (let j = 0; j < hl; j++) u[j] = H[j * c + comp]!;
            for (let i = 0; i < n; i++) u[hl + i] = x.data[i * c + comp]!;
            for (let i = 0; i < n; i++) {
                let acc = 0;
                for (let k = 0, j = i + hl; k < L; k++, j--) acc += h[k]! * u[j]!;
                out.data[i * c + comp] = acc;
            }
            for (let j = 0; j < hl; j++) next[j * c + comp] = u[n + j]!;
        }
        this.hist = next;
        return out;
    }

    /**
     * FFT convolution (overlap-save). `u` is the history followed by the chunk, with `c` components per sample; a complex
     * signal is transformed once (real taps then filter I and Q independently). The result equals direct convolution to
     * rounding error, whatever the chunking.
     */
    private overlapSave(u: Float64Array, out: ndarray, c: number) {
        const L = this.taps.length, hl = L - 1, n = u.length / c - hl;
        if (!this.fft) {
            let N = 1;
            while (N < 4 * L) N <<= 1;
            const plan = new FFTPlan(N), spectrum = new Float64Array(2 * N);
            for (let k = 0; k < L; k++) { spectrum[2 * k] = this.taps[k]!; spectrum[2 * k + 1] = this.itaps ? this.itaps[k]! : 0; }
            plan.forward(spectrum);
            this.fft = { plan, H: spectrum };
        }
        const { plan, H: S } = this.fft, N = plan.n, step = N - hl, w = new Float64Array(2 * N);
        for (let start = 0; start < n; start += step) {
            const count = Math.min(step, n - start);
            w.fill(0);
            if (c === 2) w.set(u.subarray(2 * start, 2 * (start + hl + count)));
            else for (let j = 0; j < hl + count; j++) w[2 * j] = u[start + j]!;
            plan.forward(w);
            for (let k = 0; k < N; k++) {
                const ar = w[2 * k]!, ai = w[2 * k + 1]!, br = S[2 * k]!, bi = S[2 * k + 1]!;
                w[2 * k] = ar * br - ai * bi; w[2 * k + 1] = ar * bi + ai * br;
            }
            plan.inverse(w);
            for (let i = 0; i < count; i++) {
                out.data[(start + i) * c] = w[2 * (hl + i)]!;
                if (c === 2) out.data[(start + i) * c + 1] = w[2 * (hl + i) + 1]!;
            }
        }
    }

    private processComplexTaps(x: ndarray): ndarray {
        const L = this.taps.length, n = x.size, cin = x.dtype.ncomp, hl = L - 1;
        if (this.hist === null || this.comps !== 2) { this.hist = new Float64Array(hl * 2); this.comps = 2; }
        const od = x.dtype === dt.f64 || x.dtype === dt.cf64 || !x.dtype.float ? dt.cf64 : dt.cf32;
        const out = ndarray._raw(od, [...x.shape]);
        const hr = this.taps, hi = this.itaps!;
        const u = new Float64Array(2 * (hl + n));               // history followed by this chunk, interleaved I and Q
        u.set(this.hist);
        if (cin === 2) for (let i = 0; i < 2 * n; i++) u[2 * hl + i] = x.data[i]!;
        else for (let i = 0; i < n; i++) u[2 * (hl + i)] = x.data[i]!;
        const next = u.slice(2 * n);
        if (L >= FFT_COMPLEX_TAPS && n >= L) this.overlapSave(u, out, 2);
        else {
            const od2 = out.data;
            for (let i = 0; i < n; i++) {
                let ar = 0, ai = 0;
                for (let k = 0, j = 2 * (i + hl); k < L; k++, j -= 2) {
                    const br = hr[k]!, bi = hi[k]!, xr = u[j]!, xi = u[j + 1]!;
                    ar += br * xr - bi * xi;
                    ai += br * xi + bi * xr;
                }
                od2[2 * i] = ar; od2[2 * i + 1] = ai;
            }
        }
        this.hist = next;
        return out;
    }
}

/**
 * FIR (complex taps) whose magnitude response is `mag(f)`, f in cycles/sample on [-0.5, 0.5).
 * The response need not be symmetric, which is what an RF filter looks like in a complex baseband window.
 * Phase is linear with a group delay of (numtaps-1)/2 samples, plus `phase(f)` (radians) when given; the extra group
 * delay -d(phase)/d(2 pi f) must stay well inside the filter length.
 */
export function firFromResponse(numtaps: number, mag: (f: number) => number,
        opts: { window?: WindowSpec; nfft?: number; phase?: (f: number) => number } = {}): ndarray {
    let N = opts.nfft ?? 1;
    if (!opts.nfft) while (N < 8 * numtaps) N <<= 1;
    const spec = ndarray._raw(dt.cf64, [N]);
    const delay = (numtaps - 1) / 2;
    for (let k = 0; k < N; k++) {
        const f = (k < N / 2 ? k : k - N) / N, m = mag(f), a = -2 * Math.PI * f * delay + (opts.phase ? opts.phase(f) : 0);
        spec.data[2 * k] = m * Math.cos(a); spec.data[2 * k + 1] = m * Math.sin(a);
    }
    const time = ifft(spec);
    const wspec = opts.window ?? "hamming";
    const [name, beta] = typeof wspec === "string" ? [wspec, undefined] : wspec;
    const win = window(name, numtaps, beta === undefined ? {} : { beta });
    const h = ndarray._raw(dt.cf64, [numtaps]);
    for (let i = 0; i < numtaps; i++) { h.data[2 * i] = time.data[2 * i]! * win.data[i]!; h.data[2 * i + 1] = time.data[2 * i + 1]! * win.data[i]!; }
    return h;
}

/** Streaming IIR filter, direct form II transposed (scipy.signal.lfilter with real coefficients) */
export class IIR {
    readonly b: Float64Array;
    readonly a: Float64Array;
    private z: Float64Array | null = null;
    private comps = 0;

    constructor(b: ArrayLike<number>, a: ArrayLike<number>) {
        const a0 = a[0]!;
        if (!a0) throw new Error("IIR: a[0] must be non-zero");
        const n = Math.max(a.length, b.length);
        this.b = new Float64Array(n); this.a = new Float64Array(n);
        for (let i = 0; i < b.length; i++) this.b[i] = b[i]! / a0;
        for (let i = 0; i < a.length; i++) this.a[i] = a[i]! / a0;
    }
    reset() { this.z = null; }

    process(x: ndarray): ndarray {
        const n = x.size, c = x.dtype.ncomp, order = this.b.length - 1, b = this.b, a = this.a;
        if (this.z === null || this.comps !== c) { this.z = new Float64Array(order * c); this.comps = c; }
        const z = this.z, out = ndarray._raw(outType(x), [...x.shape]);
        for (let comp = 0; comp < c; comp++) {
            for (let i = 0; i < n; i++) {
                const xi = x.data[i * c + comp]!;
                const y = order > 0 ? b[0]! * xi + z[comp]! : b[0]! * xi;
                for (let k = 0; k < order; k++) {
                    const next = k + 1 < order ? z[(k + 1) * c + comp]! : 0;
                    z[k * c + comp] = next + b[k + 1]! * xi - a[k + 1]! * y;
                }
                out.data[i * c + comp] = y;
            }
        }
        return out;
    }
}

/**
 * Frequency-sampling FIR design (scipy.signal.firwin2): linear-phase filter whose magnitude follows
 * the piecewise-linear (freq, gain) curve. freq is increasing, starts at 0 and ends at fs/2 (Nyquist = 1 if fs omitted).
 */
export function firwin2(numtaps: number, freq: number[], gain: number[],
        opts: { window?: WindowSpec; fs?: number; nfreqs?: number } = {}): ndarray {
    const nyq = (opts.fs ?? 2) / 2;
    if (freq.length !== gain.length || freq.length < 2) throw new Error("freq and gain must have the same length (>= 2)");
    if (freq[0] !== 0 || freq[freq.length - 1] !== nyq) throw new Error("freq must start with 0 and end with fs/2");
    for (let i = 1; i < freq.length; i++) if (!(freq[i]! > freq[i - 1]!)) throw new Error("freq must be strictly increasing");
    const nfreqs = opts.nfreqs ?? 1 + 2 ** Math.ceil(Math.log2(numtaps));
    if (numtaps >= nfreqs) throw new Error(`nfreqs (${nfreqs}) must exceed the number of taps (${numtaps})`);
    const N = 2 * (nfreqs - 1);
    const spec = new Float64Array(2 * N);
    let seg = 0;
    for (let k = 0; k < nfreqs; k++) {
        const x = (k / (nfreqs - 1)) * nyq;
        while (seg < freq.length - 2 && x > freq[seg + 1]!) seg++;
        const t = (x - freq[seg]!) / (freq[seg + 1]! - freq[seg]!);
        const g = gain[seg]! + t * (gain[seg + 1]! - gain[seg]!);
        const a = -((numtaps - 1) / 2) * Math.PI * x / nyq;
        spec[2 * k] = g * Math.cos(a); spec[2 * k + 1] = g * Math.sin(a);
        if (k > 0 && k < nfreqs - 1) { spec[2 * (N - k)] = spec[2 * k]!; spec[2 * (N - k) + 1] = -spec[2 * k + 1]!; }
    }
    spec[1] = 0; spec[2 * (nfreqs - 1) + 1] = 0;
    const time = ifft(ndarray.wrap(spec, "cf64"));
    const [name, beta] = typeof (opts.window ?? "hamming") === "string" ? [(opts.window ?? "hamming") as string, undefined] : (opts.window as [string, number]);
    const win = window(name, numtaps, beta === undefined ? {} : { beta });
    const h = ndarray._raw(dt.f64, [numtaps]);
    for (let i = 0; i < numtaps; i++) h.data[i] = time.data[2 * i]! * win.data[i]!;
    return h;
}

/**
 * Streaming colored Gaussian noise: white noise through a linear-phase FIR designed from a magnitude curve.
 * Use for phase-noise and other shaped-noise models (`gain` is amplitude; PSD scales with gain^2).
 */
export class ColoredNoise {
    /** the shaping filter */
    readonly fir: FIR;
    constructor(readonly numtaps: number, freq: number[], gain: number[], private rng: { normal(): number }, opts: { fs?: number } = {}) {
        this.fir = new FIR(firwin2(numtaps, freq, gain, opts));
    }
    reset() { this.fir.reset(); }
    /** n samples of real noise, unit-variance white input before shaping */
    generate(n: number): ndarray {
        const w = ndarray._raw(dt.f64, [n]);
        for (let i = 0; i < n; i++) w.data[i] = this.rng.normal();
        return this.fir.process(w);
    }
}
