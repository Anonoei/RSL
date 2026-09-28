// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray } from "@rsl/ndarray";
import { qfunc } from "./special";

export const toDb = (x: number) => 10 * Math.log10(x);
export const fromDb = (db: number) => 10 ** (db / 10);
/** watts to dBm */
export const wattsToDbm = (w: number) => 10 * Math.log10(w) + 30;
export const dbmToWatts = (dbm: number) => 10 ** ((dbm - 30) / 10);

/** mean power E|x|^2 */
export function power(x: ndarray): number {
    const c = x.dtype.ncomp;
    let acc = 0;
    for (let i = 0; i < x.data.length; i++) acc += x.data[i]! * x.data[i]!;
    return x.size ? acc / x.size : 0;
}
/** peak-to-average power ratio (linear) */
export function papr(x: ndarray): number {
    const p = x.mag2();
    return p.max() / (power(x) || 1);
}
/** rms error vector magnitude relative to rms reference (ratio, not percent) */
export function evm(rx: ndarray, ref: ndarray): number {
    return Math.sqrt(power(rx.sub(ref)) / power(ref));
}
/** fraction of differing bits */
export function ber(a: ArrayLike<number>, b: ArrayLike<number>): number {
    if (a.length !== b.length) throw new Error("ber: length mismatch");
    let e = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) e++;
    return a.length ? e / a.length : 0;
}

/** Theoretical BER in AWGN for Gray-coded BPSK/QPSK and square M-QAM (approx. for M>4); ebn0 in dB */
export function theoryBer(scheme: string, ebn0Db: number): number {
    const g = fromDb(ebn0Db);
    const s = scheme.toLowerCase();
    if (s === "bpsk" || s === "qpsk") return qfunc(Math.sqrt(2 * g));
    const m = /^(\d+)qam$/.exec(s);
    if (m) {
        const M = Number(m[1]), k = Math.log2(M);
        return 4 / k * (1 - 1 / Math.sqrt(M)) * qfunc(Math.sqrt(3 * k * g / (M - 1)));
    }
    const p = /^(\d+)psk$/.exec(s);
    if (p) {
        const M = Number(p[1]), k = Math.log2(M);
        return 2 / k * qfunc(Math.sqrt(2 * k * g) * Math.sin(Math.PI / M));
    }
    throw new Error(`theoryBer: unknown scheme '${scheme}'`);
}

/** statistics of a bit sequence: balance, transitions, runs and the autocorrelation of the +/-1 signal */
export function bitStats(bits: ArrayLike<number>, maxLag = 64, maxRun = 32) {
    const n = bits.length, runs = new Float64Array(maxRun), autocorrelation = new Float64Array(maxLag + 1);
    let ones = 0, transitions = 0, run = 0, longestRun = 0;
    for (let i = 0; i < n; i++) {
        ones += bits[i]!;
        run++;
        if (i === n - 1 || bits[i + 1] !== bits[i]) {
            runs[Math.min(run, maxRun) - 1]! += 1; longestRun = Math.max(longestRun, run); run = 0;
            if (i < n - 1) transitions++;
        }
    }
    for (let lag = 0; lag <= maxLag; lag++) {
        let s = 0;
        for (let i = 0; i + lag < n; i++) s += bits[i] === bits[i + lag] ? 1 : -1;
        autocorrelation[lag] = n > lag ? s / (n - lag) : 0;
    }
    return { count: n, onesRatio: n ? ones / n : 0, transitionDensity: n > 1 ? transitions / (n - 1) : 0, longestRun, runs, autocorrelation };
}
