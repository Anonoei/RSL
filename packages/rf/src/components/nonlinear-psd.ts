// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Spectrum of a signal after a memoryless AM/AM-AM/PM nonlinearity, using the same curve as the sample engine.
 *
 * For a circular Gaussian input of power s^2 and correlation R = s^2 rho, y = x g(|x|^2) has
 *   R_y = sum_n c_n rho |rho|^(2n),   c_n = s^2/(n+1) |E[g(s^2 u) u L_n^(1)(u)]|^2,   u ~ Exp(1)
 * (L^(1) are generalized Laguerre polynomials). n = 0 is the linearly amplified signal, n >= 1 the distortion.
 * A single modulated carrier is not Gaussian. While a band is one, the curve is applied to its short reference record
 * instead and split into y = a x + d (Bussgang decomposition): |a|^2 scales the spectrum and the spectrum of d is the
 * distortion. This ignores shaping applied to the carrier before the amplifier when forming d.
 */
import { PsdBand, psdTotal, psdPower, psdToAcf, acfToPsd, firPower, singleCarrier } from "@rsl/block";
import { ndarray } from "@rsl/ndarray";
import { welch } from "@rsl/dsp";
import { AmModel, NonlinearCore, noiseGain } from "./nonlinear";

const ORDERS = 8;

/** moments of the nonlinearity over |x|^2 = p u: weights[i] is the probability of u[i] */
function moments(model: AmModel, p: number, u: Float64Array, w: Float64Array, orders: number) {
    const gr = new Float64Array(orders), gi = new Float64Array(orders), L = new Float64Array(orders);
    let total = 0;
    for (let i = 0; i < u.length; i++) {
        const ui = u[i]!, a = Math.sqrt(p * ui);
        if (a === 0) continue;
        const [m, ph] = model(a), k = m / a, re = k * Math.cos(ph), im = k * Math.sin(ph);
        total += w[i]! * m * m;
        L[0] = 1; if (orders > 1) L[1] = 2 - ui;
        for (let n = 1; n < orders - 1; n++) L[n + 1] = ((2 * n + 2 - ui) * L[n]! - (n + 1) * L[n - 1]!) / (n + 1);
        for (let n = 0; n < orders; n++) { const f = w[i]! * ui * L[n]!; gr[n] = gr[n]! + f * re; gi[n] = gi[n]! + f * im; }
    }
    return { gr, gi, total };
}

let gauss: { u: Float64Array; w: Float64Array } | undefined;
/** quadrature for u ~ Exp(1), fine enough for the kinks of clipping curves */
function exponential() {
    if (!gauss) {
        const N = 1500, max = 45, u = new Float64Array(N), w = new Float64Array(N);
        let sum = 0;
        for (let i = 0; i < N; i++) {
            const t = (i + 0.5) / N;
            u[i] = max * t * t;                                    // denser near 0
            w[i] = Math.exp(-u[i]!) * 2 * max * t / N; sum += w[i]!;
        }
        for (let i = 0; i < N; i++) w[i] = w[i]! / sum;
        gauss = { u, w };
    }
    return gauss;
}

/** |H|^2 of the core's interpolation or decimation filter at frequencies `f(k)` for k < n (taps run at `fsTaps`) */
function response(taps: Float64Array, gain: number, fsTaps: number, n: number, f: (k: number) => number): Float64Array {
    const key = `${taps.length}|${gain}|${fsTaps}|${n}|${f(0)}|${f(1)}`;
    let out = responses.get(key);
    if (out) return out;
    const fine = 8192, H = firPower(taps, null, fine);
    out = new Float64Array(n);
    for (let k = 0; k < n; k++) {
        const i = Math.round(f(k) / fsTaps * fine + fine / 2);
        out[k] = H[Math.max(0, Math.min(fine - 1, i))]! * gain;
    }
    responses.set(key, out);
    return out;
}
const responses = new Map<string, Float64Array>();

/**
 * The curve applied to the record `drive` scaled to power p, split into a scaled copy of the clean record `ref` and the
 * rest: the gain |a|^2, the density of the rest, and the output at unit power.
 */
function fromRecord(ref: ndarray, drive: ndarray, model: AmModel, p: number, fs: number, bins: number) {
    const n = ref.size, d = ref.copy(), a = Math.sqrt(p);
    let cr = 0, ci = 0, out = 0;
    for (let i = 0; i < n; i++) {
        const xr = a * drive.data[2 * i]!, xi = a * drive.data[2 * i + 1]!, r = Math.hypot(xr, xi);
        let yr = 0, yi = 0;
        if (r > 0) {
            const [m, ph] = model(r), k = m / r, c = Math.cos(ph), s = Math.sin(ph);
            yr = k * (xr * c - xi * s); yi = k * (xr * s + xi * c);
        }
        d.data[2 * i] = yr; d.data[2 * i + 1] = yi;
        const rr = a * ref.data[2 * i]!, ri = a * ref.data[2 * i + 1]!;
        cr += yr * rr + yi * ri; ci += yi * rr - yr * ri; out += yr * yr + yi * yi;
    }
    cr /= n * p; ci /= n * p;
    const k = out > 0 ? Math.sqrt(n / out) : 0, shaped = d.copy();
    for (let i = 0; i < 2 * n; i++) shaped.data[i] = shaped.data[i]! * k;
    let dp = 0;
    for (let i = 0; i < n; i++) {
        const xr = a * ref.data[2 * i]!, xi = a * ref.data[2 * i + 1]!;
        const er = d.data[2 * i]! - (cr * xr - ci * xi), ei = d.data[2 * i + 1]! - (cr * xi + ci * xr);
        d.data[2 * i] = er; d.data[2 * i + 1] = ei; dp += er * er + ei * ei;
    }
    // a pure tone or a linear curve leaves only round-off
    const shape = dp / n > 1e-20 * p ? welch(d, { fs, nperseg: Math.min(bins, n) }).psd : null;
    return { gain: cr * cr + ci * ci, shape, shaped };
}

/** remembers the record evaluations of one block, so unchanged operating points cost nothing */
export class RecordCache {
    private map = new Map<string, ReturnType<typeof fromRecord>>();
    private refs = new WeakMap<ndarray, number>();
    private next = 0;
    private gains = new Map<string, number>();
    gain(curve: string, ref: ndarray | undefined, model: AmModel, p: number, compute: () => number): number {
        const key = `${curve}|${ref ? this.id(ref) : "gauss"}|${p.toPrecision(7)}`;
        let v = this.gains.get(key);
        if (v === undefined) {
            v = compute();
            if (this.gains.size >= 16) this.gains.delete(this.gains.keys().next().value!);
            this.gains.set(key, v);
        }
        return v;
    }
    private id(ref: ndarray): number {
        let id = this.refs.get(ref);
        if (id === undefined) { id = this.next++; this.refs.set(ref, id); }
        return id;
    }
    get(curve: string, ref: ndarray, drive: ndarray, model: AmModel, p: number, fs: number, bins: number) {
        const key = `${curve}|${this.id(ref)}|${this.id(drive)}|${p.toPrecision(7)}|${fs}|${bins}`;
        let v = this.map.get(key);
        if (!v) {
            v = fromRecord(ref, drive, model, p, fs, bins);
            if (this.map.size >= 16) this.map.delete(this.map.keys().next().value!);
            this.map.set(key, v);
        }
        return v;
    }
}

/** the band's operating noise gain: `noiseGain` averaged over the envelope of its single carrier, or a Gaussian's */
export function operatingNoiseGain(b: PsdBand, model: AmModel, cache?: { records: RecordCache; curve: string }): number {
    const p = psdPower(b), ref = singleCarrier(b) ? b.shaped ?? b.reference : undefined;
    return cache ? cache.records.gain(cache.curve, ref, model, p, () => averageNoiseGain(ref, model, p)) : averageNoiseGain(ref, model, p);
}

function averageNoiseGain(ref: ndarray | undefined, model: AmModel, p: number): number {
    let s = 0;
    if (ref) {
        const n = Math.ceil(ref.size / 4);
        for (let i = 0; i < ref.size; i += 4) s += noiseGain(model, Math.sqrt(p * (ref.data[2 * i]! ** 2 + ref.data[2 * i + 1]! ** 2)));
        return s / n;
    }
    const { u, w } = exponential();
    for (let i = 0; i < u.length; i++) s += w[i]! * noiseGain(model, Math.sqrt(p * u[i]!));
    return s;
}

/** the band after `model`, run at the oversampling of `core` through the same interpolation and decimation filters */
export function nonlinearPsd(b: PsdBand, model: AmModel, core: NonlinearCore, cache?: { records: RecordCache; curve: string }): PsdBand {
    const n = b.signal.length, os = core.os, over = os > 1 ? 2 ** Math.ceil(Math.log2(os)) : 1, N = n * over;
    const filters = core.filters;
    // The grid must be a power of two: for os = 3, 5, 6, 7 the next power of two is used, with the filters
    // evaluated at the true frequencies.
    const fs = b.meta.Fs, fsHi = fs * os, fsGrid = fs * over;
    /** index in the base window that frequency bin k of the wide grid aliases onto */
    const base = (k: number) => ((k - N / 2 + n / 2) % n + n) % n;
    const freq = (k: number) => (k - N / 2) * fs / n;

    const ref = singleCarrier(b);
    if (ref) {
        const p = psdPower(b);
        const drive = b.shaped ?? ref;
        const { gain, shape, shaped } = cache ? cache.records.get(cache.curve, ref, drive, model, p, fs, n) : fromRecord(ref, drive, model, p, fs, n);
        // linear part: through both filters at baseband
        let pass: Float64Array | null = null;
        if (filters) {
            const f = (k: number) => (k - n / 2) * fs / n;
            const u = response(filters.up, 1 / (os * os), fsHi, n, f), d = response(filters.down, 1, fsHi, n, f);
            pass = u.map((v, k) => v * d[k]!);
        }
        const lin = (a: Float64Array, g = gain) => a.map((v, k) => v * g * (pass ? pass[k]! : 1));
        // noise riding on the carrier sees the incremental gain, not the carrier's
        const gn = operatingNoiseGain(b, model, cache), noise = b.noise.map((v, k) => v * gn * (pass ? pass[k]! : 1));
        // after an earlier nonlinearity the record holds its distortion too, so what comes out of it replaces the
        // distortion that arrived, and the signal is the clean part of the output
        const clean = b.shaped ? gain * p / psdPower(b, "signal") : gain;
        const out: PsdBand = { ...b, signal: lin(b.signal, clean), distortion: b.shaped ? new Float64Array(n) : lin(b.distortion), noise, shaped };
        if (shape) for (let k = 0; k < n; k++) out.distortion[k] = out.distortion[k]! + shape[k]! * (pass ? pass[k]! : 1);
        return out;
    }

    const Hu = filters ? response(filters.up, 1 / (os * os), fsHi, N, freq) : null;      // the interpolator taps carry a gain of os
    const Hd = filters ? response(filters.down, 1, fsHi, N, freq) : null;
    const up = (a: Float64Array) => {
        const out = new Float64Array(N);
        for (let k = 0; k < N; k++) {
            if (Math.abs(freq(k)) > fsHi / 2) continue;
            out[k] = a[base(k)]! * (Hu ? Hu[k]! : 1);                       // images of the base window
        }
        return out;
    };
    const down = (a: Float64Array) => {
        const out = new Float64Array(n);
        for (let k = 0; k < N; k++) { const j = base(k); out[j] = out[j]! + a[k]! * (Hd ? Hd[k]! : 1); }
        return out;
    };

    const parts = { signal: up(b.signal), distortion: up(b.distortion), noise: up(b.noise) };
    const total = psdTotal({ meta: b.meta, ...parts });
    let p = 0;
    for (const v of total) p += v;
    p *= fsGrid / N;
    if (!(p > 0)) return { ...b, signal: b.signal.slice(), distortion: b.distortion.slice(), noise: b.noise.slice() };

    const { u, w } = exponential();
    const g = moments(model, p, u, w, ORDERS);
    const c = Array.from({ length: ORDERS }, (_, k) => p / (k + 1) * (g.gr[k]! ** 2 + g.gi[k]! ** 2));
    const gain = g.gr[0]! ** 2 + g.gi[0]! ** 2;
    const distPower = Math.max(0, g.total - c[0]!);

    // distortion spectrum shape from the series
    const r = psdToAcf(total, fsGrid), rd = r.copy();
    for (let i = 0; i < N; i++) {
        const a = r.data[2 * i]! / p, q = r.data[2 * i + 1]! / p, m2 = a * a + q * q;
        let s = 0, pw = m2;
        for (let k = 1; k < ORDERS; k++) { s += c[k]! * pw; pw *= m2; }
        rd.data[2 * i] = a * s; rd.data[2 * i + 1] = q * s;
    }
    const shape = acfToPsd(rd, fsGrid);
    let sp = 0;
    for (const v of shape) sp += v;
    sp *= fsGrid / N;
    const k = sp > 0 ? distPower / sp : 0;

    return {
        meta: b.meta,
        ...(b.sources ? { sources: b.sources } : {}),
        signal: down(parts.signal.map(v => v * gain)),
        distortion: down(parts.distortion.map((v, i) => v * gain + shape[i]! * k)),
        noise: down(parts.noise.map(v => v * gain)),
    };
}
