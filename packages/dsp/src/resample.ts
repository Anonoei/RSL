// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, dt } from "@rsl/ndarray";
import { firwin } from "./filter";

function floatOf(x: ndarray) { return x.dtype.float ? x.dtype : dt.f64; }
const taps = (h: ndarray | ArrayLike<number>): Float64Array =>
    h instanceof ndarray ? Float64Array.from(h.data as any) : Float64Array.from(h);

/** the taps split by phase: row p holds H[p], H[p + up], H[p + 2 up], ... */
const polyphase = (H: Float64Array, up: number): Float64Array[] =>
    Array.from({ length: up }, (_, p) => Float64Array.from({ length: Math.max(0, Math.ceil((H.length - p) / up)) }, (_, j) => H[p + j * up]!));

/**
 * out[m] = sum of h[i] x[j - i] over the first `count` taps, for each of the `c` (1 or 2) components of a sample.
 * `j` is the sample index in `x` that the first tap multiplies.
 */
function dot(h: Float64Array, first: number, count: number, x: ArrayLike<number>, j: number, c: number, out: { [i: number]: number }, m: number) {
    if (c === 2) {
        let re = 0, im = 0;
        for (let i = 0, k = 2 * j; i < count; i++, k -= 2) { const t = h[first + i]!; re += t * x[k]!; im += t * x[k + 1]!; }
        out[2 * m] = re; out[2 * m + 1] = im;
    } else {
        let acc = 0;
        for (let i = 0; i < count; i++) acc += h[first + i]! * x[j - i]!;
        out[m] = acc;
    }
}

/** Full-length upsample / filter / downsample (scipy.signal.upfirdn), real taps, real or complex x */
export function upfirdn(h: ndarray | ArrayLike<number>, x: ndarray, up = 1, down = 1): ndarray {
    const H = taps(h), L = H.length, n = x.size, c = x.dtype.ncomp;
    const outLen = n === 0 ? 0 : Math.floor(((n - 1) * up + L - 1) / down) + 1;
    const out = ndarray._raw(floatOf(x), [outLen]);
    const phases = polyphase(H, up);
    for (let m = 0; m < outLen; m++) {
        const t = m * down, j = Math.min(n - 1, Math.floor(t / up)), k = t - j * up;      // newest input used, and its tap
        const h = phases[k % up]!, first = Math.floor(k / up);
        dot(h, first, Math.max(0, Math.min(h.length - first, j + 1)), x.data as any, j, c, out.data as any, m);
    }
    return out;
}

/** The anti-image/anti-alias filter used by scipy.signal.resample_poly (gain `up`) */
export function resamplePolyTaps(up: number, down: number, opts: { halfLen?: number; beta?: number } = {}): ndarray {
    const m = Math.max(up, down), half = (opts.halfLen ?? 10) * m;
    const h = firwin(2 * half + 1, 1 / m, { window: ["kaiser", opts.beta ?? 5.0] });
    for (let i = 0; i < h.size; i++) h.data[i] = h.data[i]! * up;
    return h;
}

/** Whole-signal rational resampling with zero group delay (scipy.signal.resample_poly) */
export function resamplePoly(x: ndarray, up: number, down: number, h?: ndarray): ndarray {
    const g = Math.floor(gcd(up, down)); up /= g; down /= g;
    if (up === 1 && down === 1) return x.copy();
    const H = h ? taps(h) : taps(resamplePolyTaps(up, down));
    const halfLen = (H.length - 1) >> 1, n = x.size;
    const nOut = Math.ceil((n * up) / down);
    const prePad = down - (halfLen % down), preRemove = Math.floor((halfLen + prePad) / down);
    const outLen = (lh: number) => Math.floor(((n - 1) * up + lh - 1) / down) + 1;
    let post = 0;
    while (outLen(H.length + prePad + post) < nOut + preRemove) post++;
    const padded = new Float64Array(prePad + H.length + post);
    padded.set(H, prePad);
    return upfirdn(padded, x, up, down).slice(preRemove, preRemove + nOut);
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * Streaming rational resampler: upsample by `up`, filter with `h`, downsample by `down`.
 * Output equals the leading part of upfirdn() of the whole stream (the filter tail needs future input),
 * for any chunking. Group delay is (len(h)-1)/2 samples at the up-sampled rate.
 */
export class Resampler {
    private H: Float64Array;
    private phases: Float64Array[];
    private buf = new Float64Array(0);
    private off = 0;        // absolute input index of buf[0]
    private nin = 0;        // total inputs received
    private m = 0;          // next output index
    private comps = 0;

    constructor(readonly up: number, readonly down: number, h: ndarray | ArrayLike<number>) {
        if (!Number.isInteger(up) || !Number.isInteger(down) || up < 1 || down < 1) throw new Error("up/down must be positive integers");
        this.H = taps(h);
        this.phases = polyphase(this.H, up);
    }
    reset() { this.buf = new Float64Array(0); this.off = 0; this.nin = 0; this.m = 0; }

    process(x: ndarray): ndarray {
        const c = x.dtype.ncomp, L = this.H.length, up = this.up, down = this.down;
        if (this.comps !== c) { this.reset(); this.comps = c; }
        const merged = new Float64Array(this.buf.length + x.data.length);
        merged.set(this.buf); merged.set(x.data as any, this.buf.length);
        this.buf = merged; this.nin += x.size;
        // output m is available once input floor(m down / up) is
        const count = this.nin > 0 ? Math.max(0, Math.floor((this.nin - 1) * up / down) + 1 - this.m) : 0;
        const out = ndarray._raw(floatOf(x), [count]);
        for (let i = 0; i < count; i++, this.m++) {
            const t = this.m * down, p = t % up, j = (t - p) / up, h = this.phases[p]!;
            dot(h, 0, Math.min(h.length, j + 1), this.buf, j - this.off, c, out.data as any, i);
        }
        const keepFrom = Math.min(this.nin, Math.max(this.off, Math.ceil((this.m * down - (L - 1)) / up)));
        this.buf = this.buf.slice((keepFrom - this.off) * c); this.off = keepFrom;
        return out;
    }
}

/**
 * Streaming cubic-Lagrange (Farrow) interpolator: output m is the input evaluated at index
 * `start + m*step`. step = 1 + ppm*1e-6 models a sample clock offset; start is a fractional delay.
 */
export class FarrowResampler {
    private buf = new Float64Array(0);
    private off = 0;
    private nin = 0;
    private p: number;
    private comps = 0;
    constructor(public step: number = 1, private start: number = 0) { this.p = start; }
    reset() { this.buf = new Float64Array(0); this.off = 0; this.nin = 0; this.p = this.start; }

    process(x: ndarray): ndarray {
        const c = x.dtype.ncomp;
        if (this.comps !== c) { this.reset(); this.comps = c; }
        const merged = new Float64Array(this.buf.length + x.data.length);
        merged.set(this.buf); merged.set(x.data as any, this.buf.length);
        this.buf = merged; this.nin += x.size;
        const outs: number[] = [];
        const at = (j: number, comp: number) => j < 0 ? 0 : this.buf[(j - this.off) * c + comp]!;
        while (Math.floor(this.p) + 2 < this.nin) {
            const i = Math.floor(this.p), mu = this.p - i;
            const w0 = -mu * (mu - 1) * (mu - 2) / 6, w1 = (mu + 1) * (mu - 1) * (mu - 2) / 2,
                  w2 = -(mu + 1) * mu * (mu - 2) / 2, w3 = (mu + 1) * mu * (mu - 1) / 6;
            for (let comp = 0; comp < c; comp++) outs.push(w0 * at(i - 1, comp) + w1 * at(i, comp) + w2 * at(i + 1, comp) + w3 * at(i + 2, comp));
            this.p += this.step;
        }
        const keepFrom = Math.min(this.nin, Math.max(this.off, Math.floor(this.p) - 1));
        this.buf = this.buf.slice((keepFrom - this.off) * c); this.off = keepFrom;
        const out = ndarray._raw(floatOf(x), [outs.length / c]);
        out.data.set(outs);
        return out;
    }
}
