// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, dt } from "@rsl/ndarray";
import { fft } from "@rsl/fft";

/** Feedback automatic gain control driving the output amplitude toward `reference` */
export class AGC {
    gain = 1;
    constructor(public reference = 1, public rate = 1e-3, public maxGain = 1e6) {}
    reset() { this.gain = 1; }
    process(x: ndarray): ndarray {
        const c = x.dtype.ncomp, out = ndarray._raw(x.dtype.float ? x.dtype : dt.f64, [...x.shape]);
        for (let i = 0; i < x.size; i++) {
            const a = x.data[i * c]!, b = c === 2 ? x.data[i * c + 1]! : 0;
            const ya = a * this.gain, yb = b * this.gain;
            out.data[i * c] = ya;
            if (c === 2) out.data[i * c + 1] = yb;
            // multiplicative update: converges at a rate independent of the input level
            this.gain *= Math.exp(Math.max(-0.5, Math.min(0.5, this.rate * (this.reference - Math.hypot(ya, yb)) / this.reference)));
            this.gain = Math.min(this.maxGain, this.gain);
        }
        return out;
    }
}

/** Second-order PI loop gains from a normalized loop bandwidth (cycles/sample) and damping factor */
export function loopGains(bw: number, damping = Math.SQRT1_2) {
    const theta = bw / (damping + 1 / (4 * damping)), d = 1 + 2 * damping * theta + theta * theta;
    return { alpha: 4 * damping * theta / d, beta: 4 * theta * theta / d };
}

const clip = (v: number) => Math.max(-1, Math.min(1, v));

/**
 * Costas carrier-recovery loop for BPSK (order 2) or QPSK (order 4) at one sample per symbol.
 * Locks with a 360/order degree phase ambiguity.
 */
export class Costas {
    phase = 0;         // rad
    freq = 0;          // rad/sample
    private alpha: number; private beta: number;
    constructor(readonly order: 2 | 4 = 4, loopBw = 0.02, damping = Math.SQRT1_2) {
        ({ alpha: this.alpha, beta: this.beta } = loopGains(loopBw, damping));
    }
    reset() { this.phase = 0; this.freq = 0; }
    process(x: ndarray): ndarray {
        const out = ndarray._raw(x.dtype.complex ? x.dtype : dt.cf32, [...x.shape]);
        for (let i = 0; i < x.size; i++) {
            const xr = x.data[2 * i]!, xi = x.data[2 * i + 1]!;
            const c = Math.cos(this.phase), s = Math.sin(this.phase);
            const yr = xr * c + xi * s, yi = xi * c - xr * s;             // x * exp(-j phase)
            out.data[2 * i] = yr; out.data[2 * i + 1] = yi;
            const err = this.order === 2 ? clip(yr * yi) : clip(Math.sign(yr) * yi - Math.sign(yi) * yr);
            this.freq += this.beta * err;
            this.phase += this.freq + this.alpha * err;
            this.phase -= 2 * Math.PI * Math.round(this.phase / (2 * Math.PI));
        }
        return out;
    }
}

/**
 * Symbol timing recovery with cubic interpolation. Input at roughly `sps` samples/symbol, output one sample per symbol.
 *  - "mm": Mueller & Muller, decision directed (per-rail slicer). Needs the carrier phase to be roughly right.
 *  - "gardner": non-decision-directed, insensitive to carrier phase/frequency offset; needs >= 2 samples/symbol.
 */
export class ClockRecoveryMM {
    mu = 0.5;
    omega: number;
    private omegaMid: number;
    private buf = new Float64Array(0);
    private off = 0; private nin = 0; private ii = 0;
    private lastR = 0; private lastI = 0;
    private gainMu: number; private gainOmega: number; private limit: number;
    private gardner: boolean;
    /** per output symbol of the last call: sampling instant error against the nominal grid (samples), samples/symbol, detector output */
    trace = { offset: new Float64Array(0), omega: new Float64Array(0), error: new Float64Array(0) };
    private nout = 0;

    constructor(sps: number, opts: { detector?: "mm" | "gardner"; gainMu?: number; gainOmega?: number; omegaRelLimit?: number } = {}) {
        this.omega = this.omegaMid = sps;
        this.gardner = opts.detector === "gardner";
        this.gainMu = this.gainOmega = 0;
        this.setGain(opts.gainMu ?? (this.gardner ? 0.05 : 0.175), opts.gainOmega);
        this.limit = opts.omegaRelLimit ?? 0.005;
    }
    /** change the loop gains while running; the loop keeps its timing */
    setGain(gainMu: number, gainOmega = 0.25 * gainMu * gainMu) { this.gainMu = gainMu; this.gainOmega = gainOmega; }
    reset() { this.buf = new Float64Array(0); this.off = 0; this.nin = 0; this.ii = 0; this.mu = 0.5; this.omega = this.omegaMid; this.lastR = this.lastI = 0; this.nout = 0; }

    /** cubic Lagrange interpolation at absolute position p, component k (0 = I, 1 = Q) */
    private interp(p: number, k: number): number {
        const i = Math.floor(p), mu = p - i;
        const at = (j: number) => j < 0 ? 0 : this.buf[2 * (j - this.off) + k]!;
        const w0 = -mu * (mu - 1) * (mu - 2) / 6, w1 = (mu + 1) * (mu - 1) * (mu - 2) / 2,
              w2 = -(mu + 1) * mu * (mu - 2) / 2, w3 = (mu + 1) * mu * (mu - 1) / 6;
        return w0 * at(i - 1) + w1 * at(i) + w2 * at(i + 1) + w3 * at(i + 2);
    }

    process(x: ndarray): ndarray {
        if (!x.dtype.complex) throw new Error("ClockRecoveryMM expects complex input");
        const merged = new Float64Array(this.buf.length + x.data.length);
        merged.set(this.buf); merged.set(x.data as any, this.buf.length);
        this.buf = merged; this.nin += x.size;
        const outs: number[] = [], offset: number[] = [], omega: number[] = [], error: number[] = [];
        const back = this.gardner ? Math.ceil(this.omegaMid * (1 + this.limit) / 2) + 2 : 1;
        while (this.ii + 2 < this.nin) {
            const p = this.ii + this.mu;
            const r = this.interp(p, 0), q = this.interp(p, 1);
            outs.push(r, q);
            let err: number;
            if (this.gardner) {
                const pm = p - this.omega / 2, mr = this.interp(pm, 0), mi = this.interp(pm, 1);
                err = (r - this.lastR) * mr + (q - this.lastI) * mi;
                err = -err;                                   // positive error = sampling early
            } else {
                err = Math.sign(this.lastR) * r - Math.sign(r) * this.lastR + Math.sign(this.lastI) * q - Math.sign(q) * this.lastI;
            }
            const e = clip(err);
            offset.push(p - 0.5 - this.nout++ * this.omegaMid); omega.push(this.omega); error.push(e);
            this.lastR = r; this.lastI = q;
            this.omega += this.gainOmega * e;
            this.omega = Math.min(this.omegaMid * (1 + this.limit), Math.max(this.omegaMid * (1 - this.limit), this.omega));
            this.mu += this.omega + this.gainMu * e;
            const step = Math.floor(this.mu);
            this.ii += step; this.mu -= step;
        }
        const keep = Math.min(this.nin, Math.max(this.off, this.ii - back));
        this.buf = this.buf.slice(2 * (keep - this.off)); this.off = keep;
        const out = ndarray._raw(x.dtype, [outs.length / 2]);
        out.data.set(outs);
        this.trace = { offset: Float64Array.from(offset), omega: Float64Array.from(omega), error: Float64Array.from(error) };
        return out;
    }
}

/**
 * Feed-forward carrier frequency estimate, cycles/sample: raising an M-fold symmetric PSK/QAM signal to the M-th power
 * leaves a spectral line at M times the frequency offset. The range is +/- 1/(2M) cycles/sample.
 */
export function frequencyEstimate(x: ndarray, order: number): number {
    let N = 1;
    while (N * 2 <= x.size) N *= 2;
    if (N < 16) return 0;
    const p = ndarray._raw(dt.cf64, [4 * N]);           // zero padding refines the peak
    for (let i = 0; i < N; i++) {
        const re = x.data[2 * i]!, im = x.data[2 * i + 1]!;
        const m = re * re + im * im, a = order * Math.atan2(im, re);
        p.data[2 * i] = m * Math.cos(a); p.data[2 * i + 1] = m * Math.sin(a);
    }
    const X = fft(p), n = X.size, mag = (k: number) => Math.hypot(X.data[2 * ((k + n) % n)]!, X.data[2 * ((k + n) % n) + 1]!);
    let best = 0;
    for (let k = 1; k < n; k++) if (mag(k) > mag(best)) best = k;
    const l = mag(best - 1), c = mag(best), r = mag(best + 1), den = l - 2 * c + r;
    const k = best + (den ? 0.5 * (l - r) / den : 0);
    return (k < n / 2 ? k : k - n) / n / order;
}

/**
 * Decision-directed carrier phase and frequency loop at one sample per symbol, for any constellation. `points` are the
 * ideal symbols [i0, q0, i1, q1, ...]; the input must already be scaled to them.
 */
export class DecisionLoop {
    phase = 0;         // rad
    freq = 0;          // rad/symbol
    /** per output symbol of the last call: loop phase (rad), frequency (rad/symbol) and phase error (rad) */
    trace = { phase: new Float64Array(0), freq: new Float64Array(0), error: new Float64Array(0) };
    private alpha = 0; private beta = 0;
    constructor(public points: Float64Array, loopBw = 0.02, damping = Math.SQRT1_2) { this.setBandwidth(loopBw, damping); }
    setBandwidth(loopBw: number, damping = Math.SQRT1_2) { ({ alpha: this.alpha, beta: this.beta } = loopGains(loopBw, damping)); }
    reset() { this.phase = 0; this.freq = 0; }
    process(x: ndarray): ndarray {
        const n = x.size, out = ndarray._raw(x.dtype.complex ? x.dtype : dt.cf32, [...x.shape]), P = this.points;
        const trace = { phase: new Float64Array(n), freq: new Float64Array(n), error: new Float64Array(n) };
        for (let i = 0; i < n; i++) {
            const xr = x.data[2 * i]!, xi = x.data[2 * i + 1]!, c = Math.cos(this.phase), s = Math.sin(this.phase);
            const yr = xr * c + xi * s, yi = xi * c - xr * s;
            out.data[2 * i] = yr; out.data[2 * i + 1] = yi;
            let dr = 0, di = 0, bd = Infinity;
            for (let p = 0; p < P.length; p += 2) {
                const d = (yr - P[p]!) ** 2 + (yi - P[p + 1]!) ** 2;
                if (d < bd) { bd = d; dr = P[p]!; di = P[p + 1]!; }
            }
            const err = Math.max(-1, Math.min(1, (yi * dr - yr * di) / Math.max(dr * dr + di * di, 1e-12)));
            this.freq += this.beta * err;
            this.phase += this.freq + this.alpha * err;
            this.phase -= 2 * Math.PI * Math.round(this.phase / (2 * Math.PI));
            trace.phase[i] = this.phase; trace.freq[i] = this.freq; trace.error[i] = err;
        }
        this.trace = trace;
        return out;
    }
}

export type EqualizerMode = "cma" | "dd";

/**
 * Adaptive FIR equalizer, updated once per output symbol. `perSymbol` input samples make one symbol (1: symbol spaced,
 * 2: half-symbol spaced).
 *  - "cma": constant modulus, blind: needs neither the carrier phase nor the data
 *  - "dd":  decision-directed LMS: more accurate, but needs the carrier locked and the eye already open
 *
 * With `feedbackLength` > 0 it is a decision-feedback equalizer: the feed-forward taps (which also see the symbols to
 * come) are followed by feedback taps that subtract the echo of the symbols already decided, y = w^T x - b^T d. That
 * cancels trailing echoes without amplifying the noise a linear filter would need to invert a deep spectral null, but a
 * wrong decision feeds back and can cause a burst of errors.
 */
export class Equalizer {
    /** complex taps, interleaved; starts as a single center spike */
    readonly taps: Float64Array;
    private line: Float64Array;
    private phase = 0;
    /** squared error per output symbol of the last call */
    trace = { error: new Float64Array(0) };
    private radius: number;
    /** complex feedback taps, interleaved, and the last decisions, newest first */
    readonly feedback: Float64Array;
    private decided: Float64Array;

    constructor(public points: Float64Array, readonly length = 11, public mu = 0.002, public mode: EqualizerMode = "cma", readonly perSymbol: 1 | 2 = 1, readonly feedbackLength = 0) {
        this.taps = new Float64Array(2 * length);
        this.line = new Float64Array(2 * length);
        this.feedback = new Float64Array(2 * feedbackLength);
        this.decided = new Float64Array(2 * feedbackLength);
        let p2 = 0, p4 = 0;
        for (let i = 0; i < points.length; i += 2) { const p = points[i]! ** 2 + points[i + 1]! ** 2; p2 += p; p4 += p * p; }
        this.radius = p4 / p2;
        this.reset();
    }
    reset() { this.taps.fill(0); this.taps[2 * (this.length >> 1)] = 1; this.line.fill(0); this.feedback.fill(0); this.decided.fill(0); this.phase = 0; }

    /**
     * What the feed-forward taps do to each frequency: `frequency` in cycles per symbol (to half the tap rate), gain in
     * dB, and group delay in symbols counted from the center tap. Decision feedback is not linear and is not part of it.
     */
    response(n = 129) {
        const w = this.taps, L = this.length, T = this.perSymbol;
        const frequency = new Float64Array(n), gainDb = new Float64Array(n), delaySymbols = new Float64Array(n);
        for (let i = 0; i < n; i++) {
            const f = (i / (n - 1) - 0.5) * T;
            let hr = 0, hi = 0, kr = 0, ki = 0;                          // H and the sum weighted by tap number
            for (let k = 0; k < L; k++) {
                const a = -2 * Math.PI * f * k / T, c = Math.cos(a), s = Math.sin(a);
                const r = w[2 * k]! * c - w[2 * k + 1]! * s, m = w[2 * k]! * s + w[2 * k + 1]! * c;
                hr += r; hi += m; kr += k * r; ki += k * m;
            }
            const power = hr * hr + hi * hi;
            frequency[i] = f;
            gainDb[i] = 10 * Math.log10(Math.max(power, 1e-12));
            delaySymbols[i] = power > 1e-12 ? ((kr * hr + ki * hi) / power - (L >> 1)) / T : 0;
        }
        return { frequency, gainDb, delaySymbols };
    }

    process(x: ndarray): ndarray {
        const L = this.length, line = this.line, w = this.taps, outs: number[] = [], errors: number[] = [];
        for (let n = 0; n < x.size; n++) {
            line.copyWithin(2, 0, 2 * (L - 1));                          // newest first
            line[0] = x.data[2 * n]!; line[1] = x.data[2 * n + 1]!;
            if (++this.phase < this.perSymbol) continue;
            this.phase = 0;
            let yr = 0, yi = 0, energy = 1e-9;
            for (let k = 0; k < L; k++) {
                const xr = line[2 * k]!, xi = line[2 * k + 1]!;
                yr += w[2 * k]! * xr - w[2 * k + 1]! * xi; yi += w[2 * k]! * xi + w[2 * k + 1]! * xr;
                energy += xr * xr + xi * xi;
            }
            const B = this.feedbackLength, b = this.feedback, past = this.decided;
            let pastEnergy = 0;
            for (let k = 0; k < B; k++) {                                // minus the echo of what was decided before
                const dr = past[2 * k]!, di = past[2 * k + 1]!;
                yr -= b[2 * k]! * dr - b[2 * k + 1]! * di; yi -= b[2 * k]! * di + b[2 * k + 1]! * dr;
                pastEnergy += dr * dr + di * di;
            }
            outs.push(yr, yi);
            let er: number, ei: number, dr = 0, di = 0;
            if (this.mode === "dd" || B > 0) {
                let best = Infinity;
                for (let p = 0; p < this.points.length; p += 2) {
                    const d = (yr - this.points[p]!) ** 2 + (yi - this.points[p + 1]!) ** 2;
                    if (d < best) { best = d; dr = this.points[p]!; di = this.points[p + 1]!; }
                }
            }
            if (this.mode === "cma") { const g = yr * yr + yi * yi - this.radius; er = g * yr; ei = g * yi; }
            else { er = yr - dr; ei = yi - di; }
            errors.push(er * er + ei * ei);
            // an outlier must not throw the filter off: the update is limited to an error of a few symbol amplitudes
            const size = Math.hypot(er, ei);
            if (size > 1) { er /= size; ei /= size; }
            const step = this.mu * (L + B) / (energy + pastEnergy);
            for (let k = 0; k < L; k++) {                                 // w <- w - step e x*
                const xr = line[2 * k]!, xi = line[2 * k + 1]!;
                w[2 * k] = w[2 * k]! - step * (er * xr + ei * xi);
                w[2 * k + 1] = w[2 * k + 1]! - step * (ei * xr - er * xi);
            }
            if (B > 0) {
                for (let k = 0; k < B; k++) {                             // b <- b + step e d*
                    const pr = past[2 * k]!, pi = past[2 * k + 1]!;
                    b[2 * k] = b[2 * k]! + step * (er * pr + ei * pi);
                    b[2 * k + 1] = b[2 * k + 1]! + step * (ei * pr - er * pi);
                }
                past.copyWithin(2, 0, 2 * (B - 1));
                past[0] = dr; past[1] = di;
            }
        }
        const out = ndarray._raw(x.dtype, [outs.length / 2]);
        out.data.set(outs);
        this.trace = { error: Float64Array.from(errors) };
        return out;
    }
}
