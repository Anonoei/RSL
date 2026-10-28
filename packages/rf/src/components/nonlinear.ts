// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";

/** AM/AM and AM/PM: input envelope amplitude (sqrt W) to [output amplitude, added phase in rad] */
export type AmModel = (a: number) => [number, number];

/**
 * Power gain that a small, independent noise sees when it rides on a signal of envelope amplitude `a`:
 * (A'^2 + (A phi')^2 + (A/a)^2) / 2, from the radial and tangential halves of the noise. It equals the small-signal
 * gain when the curve is linear and falls in compression (a hard limiter passes only the tangential half).
 */
export function noiseGain(model: AmModel, a: number): number {
    const h = Math.max(a * 1e-5, 1e-12), r = Math.max(a, h);
    const [lo, plo] = model(r - h), [hi, phi] = model(r + h), [mid] = model(r);
    const radial = (hi - lo) / (2 * h), twist = mid * (phi - plo) / (2 * h);
    return (radial * radial + twist * twist + (mid / r) ** 2) / 2;
}

/**
 * Running average of `noiseGain` over a stream: the operating noise gain of an amplifier. Every 4th sample is used, the
 * average settles over about 8192 samples, and the result does not depend on how the stream was cut into chunks.
 */
export class OperatingGain {
    private value = 0;
    private count = 0;
    private phase = 0;
    update(x: ndarray, model: AmModel): number {
        for (let i = 0; i < x.size; i++) {
            if (this.phase++ & 3) continue;
            if (this.count < 2048) this.count++;
            this.value += (noiseGain(model, Math.hypot(x.data[2 * i]!, x.data[2 * i + 1]!)) - this.value) / this.count;
        }
        return this.count ? this.value : noiseGain(model, 0);
    }
}

export const linearModel = (gain: number): AmModel => (a) => [gain * a, 0];

/** Rapp solid-state PA model: smooth limiter with no AM/PM. gain is the linear voltage gain, asat the output saturation amplitude */
export function rappModel(gain: number, asat: number, p: number): AmModel {
    return (a) => [gain * a / (1 + (gain * a / asat) ** (2 * p)) ** (1 / (2 * p)), 0];
}

export interface SalehParams { alphaA: number; betaA: number; alphaP: number; betaP: number }
/** coefficients fitted by Saleh (1981) to a travelling-wave-tube amplifier */
export const SALEH_TWT: SalehParams = { alphaA: 2.1587, betaA: 1.1517, alphaP: 4.0033, betaP: 9.1040 };

/**
 * Saleh TWTA model. `ainSat` is the input amplitude at which the output peaks, `aoutSat` the peak output amplitude.
 * A(r) = aA r / (1 + bA r^2), Phi(r) = aP r^2 / (1 + bP r^2) with r the input normalized so the peak is at r = 1/sqrt(bA).
 */
export function salehModel(ainSat: number, aoutSat: number, c: SalehParams = SALEH_TWT): AmModel {
    const peak = c.alphaA / (2 * Math.sqrt(c.betaA));
    return (a) => {
        const r = (a / ainSat) / Math.sqrt(c.betaA);
        return [aoutSat * (c.alphaA * r / (1 + c.betaA * r * r)) / peak, c.alphaP * r * r / (1 + c.betaP * r * r)];
    };
}

/**
 * Third-order model y = G x (1 + c |x|^2) set by the output 1 dB compression point (input power in watts at
 * P1dB). Beyond the turn-over the output is held at its peak.
 */
export function cubicModel(gain: number, p1dbInW: number): AmModel {
    const c = (10 ** (-1 / 20) - 1) / p1dbInW, aPeak = Math.sqrt(-1 / (3 * c));
    return (a) => { const x = Math.min(a, aPeak); return [gain * x * (1 + c * x * x), 0]; };
}

/**
 * Applies a memoryless AM/AM-AM/PM model to a band with oversampling, so the spectral regrowth that a nonlinearity
 * creates is not folded back into the window. Streaming and length preserving (the filters add a fixed latency of
 * `latency` samples at the band rate).
 */
export class NonlinearCore {
    private h: Float64Array | null = null;          // the decimation filter; the interpolation filter is os times it
    private hUp: Float64Array | null = null;
    private upHist = new Float64Array(0);           // newest input samples (interleaved), enough for the longest phase
    private downHist = new Float64Array(0);         // newest oversampled samples
    readonly latency: number;
    constructor(readonly os: number) {
        this.latency = os > 1 ? 16 : 0;
        if (os > 1) {
            const h = dsp.firwin(16 * os + 1, 1 / os, { window: ["kaiser", 8] });
            this.h = Float64Array.from(h.data as any);
            this.hUp = Float64Array.from(h.mul(os).data as any);
            this.reset();
        }
    }
    reset() {
        if (!this.h) return;
        this.upHist = new Float64Array(2 * 16);
        this.downHist = new Float64Array(2 * (this.h.length - 1));
    }

    /** taps of the interpolation and decimation filters (null without oversampling) */
    get filters() { return this.h && this.hUp ? { up: this.hUp, down: this.h } : null; }

    /**
     * Raises the rate by `os`. This is the filter applied to the input with zeros inserted, visiting only the taps that
     * fall on a sample (polyphase form).
     */
    private interpolate(x: ndarray): ndarray {
        const os = this.os, n = x.size, h = this.hUp!, L = h.length, past = this.upHist.length / 2;
        const u = new Float64Array(2 * (past + n));
        u.set(this.upHist);
        for (let i = 0; i < 2 * n; i++) u[2 * past + i] = x.data[i]!;
        const z = ndarray._raw(dt.cf64, [n * os]), out = z.data;
        for (let i = 0, m = 0; i < n; i++) {
            for (let p = 0; p < os; p++, m++) {
                let re = 0, im = 0;
                for (let k = p, j = 2 * (past + i); k < L; k += os, j -= 2) { re += h[k]! * u[j]!; im += h[k]! * u[j + 1]!; }
                out[2 * m] = re; out[2 * m + 1] = im;
            }
        }
        this.upHist = u.slice(2 * n);
        return z;
    }

    /** Filters and keeps every `os`-th sample, computing only those. */
    private decimate(z: ndarray): ndarray {
        const os = this.os, n = z.size / os, h = this.h!, L = h.length, past = L - 1;
        const w = new Float64Array(2 * (past + z.size));
        w.set(this.downHist);
        w.set(z.data as Float64Array, 2 * past);
        const y = ndarray._raw(dt.cf64, [n]), out = y.data;
        for (let i = 0; i < n; i++) {
            let re = 0, im = 0;
            for (let k = 0, j = 2 * (past + i * os); k < L; k++, j -= 2) { re += h[k]! * w[j]!; im += h[k]! * w[j + 1]!; }
            out[2 * i] = re; out[2 * i + 1] = im;
        }
        this.downHist = w.slice(2 * z.size);
        return y;
    }

    /** `sign` is -1 for spectrally inverted bands, whose samples hold the conjugate envelope (so the phase shift flips) */
    process(x: ndarray, model: AmModel, sign: 1 | -1): ndarray {
        const apply = (z: ndarray) => {
            for (let i = 0; i < z.size; i++) {
                const re = z.data[2 * i]!, im = z.data[2 * i + 1]!, a = Math.sqrt(re * re + im * im);
                if (a === 0) continue;
                const [m, ph] = model(a), k = m / a;
                if (ph === 0) { z.data[2 * i] = k * re; z.data[2 * i + 1] = k * im; continue; }       // no AM/PM
                const c = Math.cos(sign * ph), s = Math.sin(sign * ph);
                z.data[2 * i] = k * (re * c - im * s); z.data[2 * i + 1] = k * (re * s + im * c);
            }
        };
        if (this.os === 1) { const y = x.astype("cf64"); apply(y); return y; }
        const hi = this.interpolate(x);
        apply(hi);
        return this.decimate(hi);
    }
}
