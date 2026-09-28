// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray } from "@rsl/ndarray";
import { fft, FFTPlan } from "@rsl/fft";
import { window as makeWindow } from "./window";

export interface WelchOpts {
    /** sample rate in Hz (default 1) */
    fs?: number;
    nperseg?: number;
    noverlap?: number;
    /** window name (default hann, periodic) */
    window?: string;
    /** subtract each segment's mean */
    detrend?: boolean;
}

/** windows and FFT plans already made: plots ask for the same ones over and over */
const windows = new Map<string, Float64Array>();
const plans = new Map<number, FFTPlan>();
function cachedWindow(name: string, n: number): Float64Array {
    const key = `${name}|${n}`;
    let w = windows.get(key);
    if (!w) {
        if (windows.size >= 64) windows.clear();
        windows.set(key, w = makeWindow(name, n, { sym: false }).data as Float64Array);
    }
    return w;
}

/** Two-sided Welch power spectral density, centered (freq ascending from -fs/2). Units: |x|^2 per Hz. */
export function welch(x: ndarray, opts: WelchOpts = {}): { freq: Float64Array; psd: Float64Array } {
    const fs = opts.fs ?? 1, N = x.size;
    const nperseg = Math.min(opts.nperseg ?? 256, N);
    const noverlap = opts.noverlap ?? Math.floor(nperseg / 2);
    const step = nperseg - noverlap;
    if (nperseg < 1 || step < 1) throw new Error("welch: invalid segment parameters");
    const w = cachedWindow(opts.window ?? "hann", nperseg);
    let wss = 0;
    for (let i = 0; i < nperseg; i++) wss += w[i]! * w[i]!;
    const nseg = Math.floor((N - nperseg) / step) + 1;
    const cplx = x.dtype.complex;
    const seg = new ndarray(nperseg, { dtype: "cf64" });
    // a power-of-two segment is transformed in place
    let plan: FFTPlan | undefined;
    if ((nperseg & (nperseg - 1)) === 0) {
        plan = plans.get(nperseg);
        if (!plan) plans.set(nperseg, plan = new FFTPlan(nperseg));
    }
    const acc = new Float64Array(nperseg);
    for (let s = 0; s < nseg; s++) {
        const o = s * step;
        let mr = 0, mi = 0;
        if (opts.detrend) {
            for (let i = 0; i < nperseg; i++) { mr += cplx ? x.data[2 * (o + i)]! : x.data[o + i]!; mi += cplx ? x.data[2 * (o + i) + 1]! : 0; }
            mr /= nperseg; mi /= nperseg;
        }
        for (let i = 0; i < nperseg; i++) {
            seg.data[2 * i] = ((cplx ? x.data[2 * (o + i)]! : x.data[o + i]!) - mr) * w[i]!;
            seg.data[2 * i + 1] = ((cplx ? x.data[2 * (o + i) + 1]! : 0) - mi) * w[i]!;
        }
        let X = seg;
        if (plan) plan.forward(seg.data as Float64Array);
        else X = fft(seg);
        for (let k = 0; k < nperseg; k++) acc[k] = acc[k]! + X.data[2 * k]! ** 2 + X.data[2 * k + 1]! ** 2;
    }
    const scale = 1 / (fs * wss * nseg);
    const psd = new Float64Array(nperseg), freq = new Float64Array(nperseg);
    const half = Math.floor(nperseg / 2);
    for (let k = 0; k < nperseg; k++) {
        const src = (k + (nperseg - half)) % nperseg;           // fftshift
        psd[k] = acc[src]! * scale;
        freq[k] = ((src < Math.floor((nperseg - 1) / 2) + 1 ? src : src - nperseg) * fs) / nperseg;
    }
    return { freq, psd };
}

/** Short-time power spectra: rows are time frames (centered frequency order), values |X|^2 / (fs*sum(w^2)). */
export function spectrogram(x: ndarray, opts: { fs?: number; nfft?: number; hop?: number; window?: string } = {}) {
    const nfft = opts.nfft ?? 256, hop = opts.hop ?? nfft >> 1, fs = opts.fs ?? 1;
    const frames = Math.max(0, Math.floor((x.size - nfft) / hop) + 1);
    const rows: Float64Array[] = [];
    for (let f = 0; f < frames; f++) {
        const seg = x.slice(f * hop, f * hop + nfft);
        rows.push(welch(seg, { fs, nperseg: nfft, noverlap: 0, window: opts.window ?? "hann" }).psd);
    }
    const freq = welch(new ndarray(nfft, { dtype: "cf32" }), { fs, nperseg: nfft }).freq;
    return { freq, time: Array.from({ length: frames }, (_, f) => (f * hop + nfft / 2) / fs), power: rows };
}
