// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray } from "@rsl/ndarray";
import { welch, spectrogram } from "@rsl/dsp";
import type { Frame, Meta } from "./meta";
import { bandKey } from "./scene";

const FLOOR = 1e-40;
const dB = (x: number) => 10 * Math.log10(Math.max(x, FLOOR));

/** Ring buffer and analyses for one band. All views return plain typed arrays. */
export class BandProbe {
    private buf: Float64Array;
    private cap: number;
    private filled = 0;
    private head = 0;           // next write index (in samples)
    private endPos = 0;         // absolute index one past the newest sample
    meta?: Meta;

    constructor(capacity = 1 << 16) {
        this.cap = capacity;
        this.buf = new Float64Array(2 * capacity);
    }

    clear() { this.filled = 0; this.head = 0; this.endPos = 0; delete this.meta; }
    get count() { return this.filled; }

    push(frame: Frame): void {
        const x = frame.data, cplx = x.dtype.complex;
        const start = Math.max(0, x.size - this.cap);
        for (let i = start; i < x.size; i++) {
            this.buf[2 * this.head] = cplx ? x.data[2 * i]! : x.data[i]!;
            this.buf[2 * this.head + 1] = cplx ? x.data[2 * i + 1]! : 0;
            this.head = (this.head + 1) % this.cap;
        }
        this.filled = Math.min(this.cap, this.filled + x.size - start);
        this.endPos = frame.meta.pos + x.size;
        this.meta = frame.meta;
    }

    /** ring index of sample k of the stored ones (0 is the oldest) */
    private at(k: number): number { return (this.head - this.filled + k + this.cap) % this.cap; }

    /** index (0 is the oldest stored sample) of the first one at symbol phase `offset` */
    private firstSymbol(offset: number, sps: number): number {
        return (((offset - (this.endPos - this.filled)) % sps) + sps) % sps;
    }

    private need(): Meta {
        if (!this.meta) throw new Error("Probe has no data yet; run the graph first");
        return this.meta;
    }

    /** the newest n samples (oldest first) as a cf64 array */
    latest(n: number = this.filled): ndarray {
        n = Math.min(n, this.filled);
        const out = new ndarray(n, { dtype: "cf64" });
        // the ring holds them in at most two runs
        const first = (this.head - n + this.cap) % this.cap, run = Math.min(n, this.cap - first), data = out.data as Float64Array;
        data.set(this.buf.subarray(2 * first, 2 * (first + run)));
        if (n > run) data.set(this.buf.subarray(0, 2 * (n - run)), 2 * run);
        return out;
    }

    /** I/Q/magnitude against time (s) */
    time(n: number = 2048) {
        const m = this.need(), x = this.latest(n), N = x.size;
        const t = new Float64Array(N), i = new Float64Array(N), q = new Float64Array(N), mag = new Float64Array(N);
        for (let k = 0; k < N; k++) {
            t[k] = (this.endPos - N + k) / m.Fs;
            i[k] = x.data[2 * k]!; q[k] = x.data[2 * k + 1]!; mag[k] = Math.hypot(i[k]!, q[k]!);
        }
        return { t, i, q, mag };
    }

    /**
     * Over-the-air style waveform y(t) = Re{x(t) exp(j 2 pi fd t)}. The true carrier (GHz) cannot be
     * sampled, so a display carrier `fd` (default Fs/4) stands in for it; amplitude/phase structure is exact.
     */
    passband(n: number = 1024, displayCarrier?: number) {
        const m = this.need(), fd = displayCarrier ?? m.Fs / 4, { t, i, q } = this.time(n);
        const y = new Float64Array(t.length);
        for (let k = 0; k < t.length; k++) {
            const a = 2 * Math.PI * fd * t[k]!;
            y[k] = i[k]! * Math.cos(a) - q[k]! * Math.sin(a);
        }
        return { t, y, displayCarrier: fd };
    }

    /** absolute RF frequency (Hz) of centered baseband bins, ascending */
    private absAxis(freq: Float64Array, m: Meta): { f: Float64Array; flip: boolean } {
        const f = new Float64Array(freq.length);
        for (let k = 0; k < f.length; k++) f[k] = m.inverted ? m.fc - freq[k]! : m.fc + freq[k]!;
        return { f: m.inverted ? f.reverse() : f, flip: m.inverted };
    }

    /** Welch PSD on the absolute RF axis, in dBm/Hz */
    psd(opts: { nfft?: number; segments?: number } = {}) {
        const m = this.need(), nfft = opts.nfft ?? 1024, segs = opts.segments ?? 8;
        const x = this.latest(nfft * Math.max(1, Math.floor((segs + 1) / 2)));
        const r = welch(x, { fs: m.Fs, nperseg: Math.min(nfft, x.size) });
        const { f, flip } = this.absAxis(r.freq, m);
        const p = new Float64Array(r.psd.length);
        for (let k = 0; k < p.length; k++) p[k] = dB(r.psd[k]!) + 30;
        return { freq: f, dbmPerHz: flip ? p.reverse() : p, rbw: m.Fs / r.freq.length };
    }

    /** rows of dBm/Hz over time */
    spectrogram(opts: { nfft?: number; hop?: number; frames?: number } = {}) {
        const m = this.need(), nfft = opts.nfft ?? 256, hop = opts.hop ?? nfft >> 1;
        const x = this.latest(nfft + hop * ((opts.frames ?? 64) - 1));
        const r = spectrogram(x, { fs: m.Fs, nfft, hop });
        const { f, flip } = this.absAxis(r.freq, m);
        const rows = r.power.map(row => {
            const p = Float64Array.from(row, v => dB(v) + 30);
            return flip ? p.reverse() : p;
        });
        return { freq: f, time: r.time, dbmPerHz: rows };
    }

    /**
     * Symbol-rate samples for a constellation plot. Needs `meta.sps`; `offset` selects the sampling
     * phase within a symbol (use the matched-filter group delay).
     */
    constellation(opts: { offset?: number; count?: number } = {}) {
        const m = this.need();
        if (!m.sps) throw new Error("constellation needs meta.sps (probe a modulated signal)");
        const sps = m.sps, first = this.firstSymbol(opts.offset ?? 0, sps);
        const total = Math.max(0, Math.ceil((this.filled - first) / sps)), n = Math.min(opts.count ?? total, total);
        const i = new Float64Array(n), q = new Float64Array(n);
        for (let k = 0; k < n; k++) {
            const j = this.at(first + (total - n + k) * sps);
            i[k] = this.buf[2 * j]!; q[k] = this.buf[2 * j + 1]!;
        }
        return { i, q };
    }

    /** eye diagram traces: each row spans `spans` symbols, starting at a symbol boundary */
    eye(opts: { spans?: number; offset?: number; traces?: number } = {}) {
        const m = this.need();
        if (!m.sps) throw new Error("eye needs meta.sps");
        const sps = m.sps, spans = opts.spans ?? 2, len = sps * spans, first = this.firstSymbol(opts.offset ?? 0, sps);
        const total = Math.max(0, Math.floor((this.filled - len - first) / sps) + 1), n = Math.min(opts.traces ?? 200, total);
        const traces: { i: Float64Array; q: Float64Array }[] = [];
        for (let t = total - n; t < total; t++) {
            const i = new Float64Array(len), q = new Float64Array(len), s = first + t * sps;
            for (let k = 0; k < len; k++) { const j = this.at(s + k); i[k] = this.buf[2 * j]!; q[k] = this.buf[2 * j + 1]!; }
            traces.push({ i, q });
        }
        return { traces, samplesPerTrace: len, sps };
    }

    /** CCDF of instantaneous power: P(power > average + x dB) */
    ccdf(points = 200) {
        const x = this.latest(), N = x.size;
        const p = new Float64Array(N);
        let avg = 0;
        for (let k = 0; k < N; k++) { p[k] = x.data[2 * k]! ** 2 + x.data[2 * k + 1]! ** 2; avg += p[k]!; }
        avg /= N || 1;
        p.sort();
        const peak = dB(p[N - 1]! / avg), db = new Float64Array(points), prob = new Float64Array(points);
        let j = 0;
        for (let k = 0; k < points; k++) {
            db[k] = (peak * k) / (points - 1);
            const thr = avg * 10 ** (db[k]! / 10);
            while (j < N && p[j]! <= thr) j++;
            prob[k] = (N - j) / N;
        }
        return { db, prob };
    }

    /** average and peak power over the newest n samples */
    power(n?: number) {
        const x = this.latest(n), N = x.size;
        let sum = 0, peak = 0;
        for (let k = 0; k < N; k++) {
            const p = x.data[2 * k]! ** 2 + x.data[2 * k + 1]! ** 2;
            sum += p; if (p > peak) peak = p;
        }
        const avg = sum / (N || 1);
        return { watts: avg, dbm: dB(avg) + 30, peakDbm: dB(peak) + 30, paprDb: dB(peak / (avg || 1)) };
    }
}

type BandSel = number | string | undefined;

/**
 * Taps a point in a graph. A point can carry several bands (e.g. the products of a mixer), each kept
 * in its own ring buffer. Views take an optional band selector: an index in order of appearance
 * or a label such as "diff". The default is the first band.
 */
export class Probe {
    private rings = new Map<string, BandProbe>();
    constructor(private capacity = 1 << 16) {}

    clear() { this.rings.clear(); }

    push(x: Frame | Frame[]): void {
        for (const f of Array.isArray(x) ? x : [x]) {
            const key = bandKey(f.meta) + "|" + (f.meta.label ?? "");
            let r = this.rings.get(key);
            if (!r) { r = new BandProbe(this.capacity); this.rings.set(key, r); }
            r.push(f);
        }
    }

    /** the bands seen so far, in order of appearance */
    get bands(): { index: number; label: string | undefined; fc: number; Fs: number; inverted: boolean; meta: Meta }[] {
        return [...this.rings.values()].map((r, index) => {
            const m = r.meta!;
            return { index, label: m.label, fc: m.fc, Fs: m.Fs, inverted: m.inverted, meta: m };
        });
    }

    private ring(band?: BandSel): BandProbe {
        const all = [...this.rings.values()];
        if (all.length === 0) return new BandProbe(1);     // empty: methods report "no data yet"
        if (band === undefined) return all[0]!;
        if (typeof band === "number") {
            const r = all[band];
            if (!r) throw new Error(`Probe: no band with index ${band}`);
            return r;
        }
        const r = all.find(x => x.meta?.label === band);
        if (!r) throw new Error(`Probe: no band labelled '${band}' (have: ${all.map(x => x.meta?.label ?? "-").join(", ")})`);
        return r;
    }

    get meta(): Meta | undefined { return this.ring().meta; }
    get count(): number { return this.ring().count; }

    latest(n?: number, band?: BandSel) { return this.ring(band).latest(n); }
    time(n?: number, band?: BandSel) { return this.ring(band).time(n); }
    passband(n?: number, displayCarrier?: number, band?: BandSel) { return this.ring(band).passband(n, displayCarrier); }
    psd(opts: { nfft?: number; segments?: number; band?: BandSel } = {}) { return this.ring(opts.band).psd(opts); }
    spectrogram(opts: { nfft?: number; hop?: number; frames?: number; band?: BandSel } = {}) { return this.ring(opts.band).spectrogram(opts); }
    constellation(opts: { offset?: number; count?: number; band?: BandSel } = {}) { return this.ring(opts.band).constellation(opts); }
    eye(opts: { spans?: number; offset?: number; traces?: number; band?: BandSel } = {}) { return this.ring(opts.band).eye(opts); }
    ccdf(points?: number, band?: BandSel) { return this.ring(band).ccdf(points); }
    power(n?: number, band?: BandSel) { return this.ring(band).power(n); }

    /**
     * Whole-scene spectrum: one PSD segment per band on the absolute RF axis (dBm/Hz), ordered by frequency.
     * Frequencies between segments carry no simulated signal.
     */
    spectrum(opts: { nfft?: number; segments?: number } = {}) {
        const out = [...this.rings.values()].filter(r => r.meta).map(r => {
            const s = r.psd(opts), m = r.meta!;
            return { label: m.label, fc: m.fc, inverted: m.inverted, freq: s.freq, dbmPerHz: s.dbmPerHz, rbw: s.rbw,
                     powerDbm: r.power().dbm };
        });
        return out.sort((a, b) => a.freq[0]! - b.freq[0]!);
    }

    /** AM/AM and AM/PM scatter between an input probe and an output probe (sample aligned, equal rates) */
    static amam(input: Probe, output: Probe, n = 4096, lag = 0) {
        // `lag` is the output's latency in samples (e.g. from an oversampling filter): output[k] answers input[k - lag]
        const all = output.latest(n), a0 = input.latest(n);
        const a = a0.slice(0, Math.max(0, a0.size - lag)), b = all.slice(Math.min(lag, all.size)), N = Math.min(a.size, b.size);
        const pin = new Float64Array(N), pout = new Float64Array(N), dphi = new Float64Array(N);
        for (let k = 0; k < N; k++) {
            const ar = a.data[2 * k]!, ai = a.data[2 * k + 1]!, br = b.data[2 * k]!, bi = b.data[2 * k + 1]!;
            pin[k] = dB(ar * ar + ai * ai) + 30; pout[k] = dB(br * br + bi * bi) + 30;
            dphi[k] = Math.atan2(bi * ar - br * ai, br * ar + bi * ai) * 180 / Math.PI;
        }
        return { pinDbm: pin, poutDbm: pout, phaseDeg: dphi };
    }
}
