// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Predistortion linearizers: memoryless (inverse AM/AM and AM/PM) and memory polynomial. */
import { Stage, Description, Frame, ParamSpec, bandKey, withMeta, Domain, PsdBand, psdPower, psdTotal, firPower,
    singleCarrier } from "@rsl/block";
import { RNG, welch } from "@rsl/dsp";
import { ifft } from "@rsl/fft";
import { ndarray, dt } from "@rsl/ndarray";
import { AmModel, NonlinearCore } from "./nonlinear";
import { nonlinearPsd, RecordCache } from "./nonlinear-psd";
import type { Amplifier } from "./amplifier";

export interface PredistortOptions {
    /** linearize up to this far below the saturated output (full inversion of the last fraction of a dB is impossible) */
    ceilingDb?: number;
    /** errors of a real linearizer: how far its gain and phase correction are off */
    gainErrorDb?: number;
    phaseErrorDeg?: number;
}

const TABLE = 1024;

/**
 * The ideal predistorter of a memoryless amplifier: a curve p such that amp(p(x)) = G x with no added phase, up to the
 * output ceiling, beyond which the composite clips (an "ideal limiter"). G is the amplifier's small-signal gain.
 */
export function predistortModel(amp: AmModel, opts: PredistortOptions = {}): AmModel {
    const ceiling = 10 ** (-(opts.ceilingDb ?? 0.1) / 20), gainError = 10 ** ((opts.gainErrorDb ?? 0) / 20);
    const phaseError = (opts.phaseErrorDeg ?? 0) * Math.PI / 180;
    const tiny = 1e-12, G = amp(tiny)[0] / tiny;
    // saturation: the largest output over a logarithmic sweep of the input, relative to the linear estimate
    let peakOut = 0, peakIn = 0;
    for (let db = -80; db <= 80; db += 0.05) {
        const a = 10 ** (db / 20), out = amp(a)[0];
        if (out > peakOut * (1 + 1e-9)) { peakOut = out; peakIn = a; }
    }
    const target = peakOut * ceiling, clipIn = target / G;
    const inverse = new Float64Array(TABLE + 1), phase = new Float64Array(TABLE + 1);
    for (let i = 0; i <= TABLE; i++) {
        const want = G * clipIn * i / TABLE;
        let lo = 0, hi = peakIn;
        for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (amp(mid)[0] < want) lo = mid; else hi = mid; }
        inverse[i] = hi;
        phase[i] = amp(i ? hi : tiny)[1];
    }
    return (a) => {
        const x = Math.min(a / clipIn, 1) * TABLE, i = Math.min(TABLE - 1, Math.floor(x)), f = x - i;
        return [
            gainError * (inverse[i]! + f * (inverse[i + 1]! - inverse[i]!)),
            phaseError - (phase[i]! + f * (phase[i + 1]! - phase[i]!)),
        ];
    };
}

/** first `first`, then `second` */
export const cascadeModels = (first: AmModel, second: AmModel): AmModel => (a) => {
    const [b, p] = first(a), [c, q] = second(b);
    return [c, p + q];
};

/**
 * The predistorter on its own, so the pre-expanded signal can be looked at. It linearizes `amp` as configured at the
 * time of each chunk. Predistortion widens the spectrum, and as a separate stage it is limited to the frame's sample
 * rate; the `linearizer` option of `Amplifier` composes the two curves instead, which is the wideband ideal.
 */
export class Predistorter extends Stage {
    static override accepts: Domain[] = ["baseband"];
    static override params: ParamSpec[] = [
        { name: "enabled", level: "basic" as const, label: "Enabled", type: "bool", default: true },
        { name: "ceilingDb", level: "advanced" as const, label: "Linearize up to (below saturation)", type: "number", default: 0.1, unit: "dB", min: 0, max: 6, step: 0.1 },
        { name: "gainErrorDb", level: "advanced" as const, label: "Gain error", type: "number", default: 0, unit: "dB", min: -3, max: 3, step: 0.1 },
        { name: "phaseErrorDeg", level: "advanced" as const, label: "Phase error", type: "number", default: 0, unit: "deg", min: -45, max: 45, step: 1 },
        { name: "oversample", level: "expert" as const, label: "Oversampling", type: "int", default: 4, min: 1, max: 8 },
    ];
    private cores = new Map<string, NonlinearCore>();
    private built = "";
    private model: AmModel | null = null;
    private records = new RecordCache();
    constructor(readonly amp: Amplifier, params: Record<string, number | boolean | string> = {}) { super(params); }
    reset() { this.cores?.clear(); this.built = ""; }
    curve(): AmModel {
        const key = [this.params.ceilingDb, this.params.gainErrorDb, this.params.phaseErrorDeg, this.amp.curveKey()].join("|");
        if (key !== this.built) {
            this.built = key;
            this.model = predistortModel(this.amp.deviceCurve(), { ceilingDb: this.num("ceilingDb"), gainErrorDb: this.num("gainErrorDb"), phaseErrorDeg: this.num("phaseErrorDeg") });
        }
        return this.model!;
    }
    process1(f: Frame): Frame {
        if (!this.params.enabled) return f;
        const key = bandKey(f.meta), os = this.num("oversample");
        let core = this.cores.get(key);
        if (!core || core.os !== os) { core = new NonlinearCore(os); this.cores.set(key, core); }
        const data = core.process(f.data, this.curve(), f.meta.inverted ? -1 : 1).astype("cf32");
        return { data, meta: withMeta(f.meta, { delay: f.meta.delay + core.latency / f.meta.Fs }) };
    }
    override psd1(b: PsdBand): PsdBand {
        if (!this.params.enabled) return b;
        const model = this.curve(), core = new NonlinearCore(this.num("oversample"));
        const out = nonlinearPsd(b, model, core, { records: this.records, curve: this.built });
        return { ...out, meta: withMeta(b.meta, { delay: b.meta.delay + core.latency / b.meta.Fs }) };
    }
    describe(): Description {
        return {
            name: "Predistorter",
            summary: "Expands and counter-rotates the signal ahead of a power amplifier so that the cascade is linear up to saturation. It lowers spectral regrowth and constellation distortion; it cannot get more than the saturated power out.",
            equations: ["amp(pre(x)) = G x   for G|x| below the ceiling", "pre = amp^-1 (AM/AM), phase = -Phi(pre(|x|))"],
            references: ["memoryless inverse of the AM/AM and AM/PM curves"],
        };
    }
}

// ---- memory polynomial ----------------------------------------------------

/** unit-power Gaussian samples with the spectrum of the band (the same ones every time) */
function gaussianRecord(b: PsdBand): ndarray {
    const N = 8192, bins = b.signal.length, total = psdTotal(b), rng = new RNG(31), X = ndarray._raw(dt.cf64, [N]);
    for (let i = 0; i < N; i++) {
        // bin i of the transform lies at i Fs / N, wrapping to negative frequencies
        const u = (((i / N) * bins + bins / 2) % bins + bins) % bins, k = Math.floor(u), frac = u - k;
        const s = Math.sqrt(Math.max(0, total[k]! * (1 - frac) + total[(k + 1) % bins]! * frac));
        X.data[2 * i] = s * rng.normal(); X.data[2 * i + 1] = s * rng.normal();
    }
    const x = ifft(X);
    let p = 0;
    for (let i = 0; i < 2 * N; i++) p += x.data[i]! ** 2;
    const k = p > 0 ? Math.sqrt(N / p) : 0;
    for (let i = 0; i < 2 * N; i++) x.data[i] = x.data[i]! * k;
    return x;
}

/** coefficients[m][k] = [re, im] multiplies x[n-m] |x[n-m]|^(2k) */
export type MemoryCoefficients = Array<Array<[number, number]>>;

/** y[n] = sum over m, k of c[m][k] x[n-m] |x[n-m]|^(2k): a nonlinearity with memory, streaming */
export class MemoryPolynomial extends Stage {
    static override accepts: Domain[] = ["baseband"];
    static override params: ParamSpec[] = [{ name: "enabled", level: "basic" as const, label: "Enabled", type: "bool", default: true }];
    private tail = new Float64Array(0);
    constructor(public coefficients: MemoryCoefficients = [[[1, 0], [-0.1, 0.05]], [[0.1, -0.03], [-0.02, 0]]], readonly label = "Memory polynomial") { super(); }
    reset() { this.tail = new Float64Array(0); }
    process1(f: Frame): Frame {
        if (!this.params.enabled) return f;
        const M = this.coefficients.length, hl = M - 1, n = f.data.size;
        if (this.tail.length !== 2 * hl) this.tail = new Float64Array(2 * hl);
        const u = new Float64Array(2 * (hl + n));
        u.set(this.tail); u.set(f.data.astype("cf64").data as Float64Array, 2 * hl);
        const y = ndarray._raw(dt.cf32, [n]);
        for (let i = 0; i < n; i++) {
            let re = 0, im = 0;
            for (let m = 0; m < M; m++) {
                const j = 2 * (i + hl - m), [r, q] = this.term(m, u[j]!, u[j + 1]!);
                re += r; im += q;
            }
            y.data[2 * i] = re; y.data[2 * i + 1] = im;
        }
        this.tail = u.slice(2 * n);
        return { data: y, meta: f.meta };
    }
    /** what the sample `m` places back contributes: x times the polynomial in |x|^2 */
    private term(m: number, xr: number, xi: number): [number, number] {
        const p = xr * xr + xi * xi;
        let q = 1, re = 0, im = 0;
        for (const [cr, ci] of this.coefficients[m]!) { re += q * (cr * xr - ci * xi); im += q * (cr * xi + ci * xr); q *= p; }
        return [re, im];
    }

    /**
     * The polynomial applied to a record of the signal (Gaussian samples with the band's spectrum when it is not one
     * known carrier) and split per delay into a linear response A(f) and the rest. The split is exact for Gaussian
     * signals (Bussgang).
     */
    override psd1(b: PsdBand): PsdBand {
        const p = psdPower(b);
        if (!this.params.enabled || !(p > 0)) return b;
        const known = singleCarrier(b) ? b.reference : undefined;
        const clean = known ?? gaussianRecord(b), drive = known ? b.shaped ?? known : clean;
        const N = clean.size, M = this.coefficients.length, a = Math.sqrt(p);
        const y = ndarray._raw(dt.cf64, [N]), Ar = new Float64Array(M), Ai = new Float64Array(M);
        for (let m = 0; m < M; m++) {
            let cr = 0, ci = 0;
            for (let n = 0; n < N; n++) {
                const j = (n - m + N) % N, [re, im] = this.term(m, a * drive.data[2 * j]!, a * drive.data[2 * j + 1]!);
                y.data[2 * n] = y.data[2 * n]! + re; y.data[2 * n + 1] = y.data[2 * n + 1]! + im;
                const rr = a * clean.data[2 * j]!, ri = a * clean.data[2 * j + 1]!;
                cr += re * rr + im * ri; ci += im * rr - re * ri;
            }
            Ar[m] = cr / (N * p); Ai[m] = ci / (N * p);
        }
        const rest = y.copy();
        let out = 0;
        for (let n = 0; n < N; n++) {
            out += y.data[2 * n]! ** 2 + y.data[2 * n + 1]! ** 2;
            for (let m = 0; m < M; m++) {
                const j = 2 * ((n - m + N) % N), rr = a * clean.data[j]!, ri = a * clean.data[j + 1]!;
                rest.data[2 * n] = rest.data[2 * n]! - (Ar[m]! * rr - Ai[m]! * ri);
                rest.data[2 * n + 1] = rest.data[2 * n + 1]! - (Ar[m]! * ri + Ai[m]! * rr);
            }
        }
        const bins = b.signal.length, H = firPower(Ar, Ai, bins);
        const shape = welch(rest, { fs: b.meta.Fs, nperseg: Math.min(bins, N) }).psd;
        const replaced = known !== undefined && b.shaped !== undefined;
        const level = replaced ? p / psdPower(b, "signal") : 1;
        const result: PsdBand = {
            ...b,
            signal: b.signal.map((v, k) => v * H[k]! * level),
            distortion: b.distortion.map((v, k) => (replaced ? 0 : v * H[k]!) + shape[k]!),
            noise: b.noise.map((v, k) => v * H[k]!),
        };
        if (known && out > 0) {
            const k = Math.sqrt(N / out);
            for (let i = 0; i < 2 * N; i++) y.data[i] = y.data[i]! * k;
            result.shaped = y;
        }
        return result;
    }
    describe(): Description {
        return {
            name: this.label,
            summary: "A nonlinearity that also depends on past samples (bias and thermal memory, filtering around the device). A memoryless linearizer cannot undo it; one with memory can.",
            equations: ["y[n] = sum_m sum_k c_mk x[n-m] |x[n-m]|^(2k)"],
            references: ["Ding et al. (2004) A robust digital baseband predistorter constructed using memory polynomials, IEEE Trans. Comm. 52"],
        };
    }
}

/**
 * Least-squares fit of a memory polynomial mapping `from` to `to` (cf64 or cf32 records of equal length). Fitting from
 * an amplifier's output (divided by its linear gain) back to its input gives the predistorter by indirect learning.
 */
export function fitMemoryPolynomial(from: ndarray, to: ndarray, memory = 2, orders = 3): MemoryCoefficients {
    const N = memory * orders, A = new Float64Array(2 * N * N), b = new Float64Array(2 * N), row = new Float64Array(2 * N);
    for (let n = memory - 1; n < Math.min(from.size, to.size); n++) {
        for (let m = 0; m < memory; m++) {
            const xr = from.data[2 * (n - m)]!, xi = from.data[2 * (n - m) + 1]!, p = xr * xr + xi * xi;
            let q = 1;
            for (let k = 0; k < orders; k++) { row[2 * (m * orders + k)] = q * xr; row[2 * (m * orders + k) + 1] = q * xi; q *= p; }
        }
        for (let i = 0; i < N; i++) {
            const ir = row[2 * i]!, ii = -row[2 * i + 1]!;                   // conjugated
            b[2 * i] = b[2 * i]! + ir * to.data[2 * n]! - ii * to.data[2 * n + 1]!;
            b[2 * i + 1] = b[2 * i + 1]! + ir * to.data[2 * n + 1]! + ii * to.data[2 * n]!;
            for (let j = 0; j < N; j++) {
                A[2 * (i * N + j)] = A[2 * (i * N + j)]! + ir * row[2 * j]! - ii * row[2 * j + 1]!;
                A[2 * (i * N + j) + 1] = A[2 * (i * N + j) + 1]! + ir * row[2 * j + 1]! + ii * row[2 * j]!;
            }
        }
    }
    // Gaussian elimination with partial pivoting on the (Hermitian) normal equations
    const at = (i: number, j: number) => 2 * (i * N + j);
    for (let c = 0; c < N; c++) {
        let p = c;
        for (let r = c + 1; r < N; r++) if (Math.hypot(A[at(r, c)]!, A[at(r, c) + 1]!) > Math.hypot(A[at(p, c)]!, A[at(p, c) + 1]!)) p = r;
        if (p !== c) {
            for (let j = 0; j < N; j++) for (let k = 0; k < 2; k++) { const t = A[at(c, j) + k]!; A[at(c, j) + k] = A[at(p, j) + k]!; A[at(p, j) + k] = t; }
            for (let k = 0; k < 2; k++) { const t = b[2 * c + k]!; b[2 * c + k] = b[2 * p + k]!; b[2 * p + k] = t; }
        }
        const dr = A[at(c, c)]!, di = A[at(c, c) + 1]!, d = dr * dr + di * di;
        if (!(d > 0)) throw new Error("fitMemoryPolynomial: the record does not excite every term");
        for (let r = c + 1; r < N; r++) {
            const fr = (A[at(r, c)]! * dr + A[at(r, c) + 1]! * di) / d, fi = (A[at(r, c) + 1]! * dr - A[at(r, c)]! * di) / d;
            for (let j = c; j < N; j++) {
                const vr = A[at(c, j)]!, vi = A[at(c, j) + 1]!;
                A[at(r, j)] = A[at(r, j)]! - (fr * vr - fi * vi); A[at(r, j) + 1] = A[at(r, j) + 1]! - (fr * vi + fi * vr);
            }
            b[2 * r] = b[2 * r]! - (fr * b[2 * c]! - fi * b[2 * c + 1]!);
            b[2 * r + 1] = b[2 * r + 1]! - (fr * b[2 * c + 1]! + fi * b[2 * c]!);
        }
    }
    const x = new Float64Array(2 * N);
    for (let r = N - 1; r >= 0; r--) {
        let sr = b[2 * r]!, si = b[2 * r + 1]!;
        for (let j = r + 1; j < N; j++) {
            sr -= A[at(r, j)]! * x[2 * j]! - A[at(r, j) + 1]! * x[2 * j + 1]!;
            si -= A[at(r, j)]! * x[2 * j + 1]! + A[at(r, j) + 1]! * x[2 * j]!;
        }
        const dr = A[at(r, r)]!, di = A[at(r, r) + 1]!, d = dr * dr + di * di;
        x[2 * r] = (sr * dr + si * di) / d; x[2 * r + 1] = (si * dr - sr * di) / d;
    }
    return Array.from({ length: memory }, (_, m) => Array.from({ length: orders }, (_, k) => [x[2 * (m * orders + k)]!, x[2 * (m * orders + k) + 1]!] as [number, number]));
}
