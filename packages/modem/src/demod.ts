// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Domain, ParamSpec } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import { LinkFormat } from "./link";
import { Fifo, Output, Trace } from "./util";

/** consecutive missed sync words before the receiver goes back to searching */
const MAX_MISSES = 3;

/**
 * Finds frames by correlating with the sync word, resolves the constellation's phase ambiguity and sets the amplitude,
 * and passes on the payload symbols of one frame at a time.
 */
export class FrameSync extends Stage {
    static override accepts: Domain[] = ["symbols"];
    static override params: ParamSpec[] = [
        { name: "enabled", level: "basic" as const, label: "Search for the sync word", type: "bool", default: true },
        { name: "threshold", level: "advanced" as const, label: "Detection threshold", type: "number", default: 0.65, min: 0.1, max: 0.99, step: 0.01 },
        { name: "phase", level: "advanced" as const, label: "Phase correction", type: "enum", default: "ambiguity", options: ["ambiguity", "exact", "off"] },
        { name: "scale", level: "advanced" as const, label: "Set amplitude from sync word", type: "bool", default: true },
    ];
    private fifo = new Fifo(2);
    private out = new Output();
    private version = -1;
    private ref: Float64Array = new Float64Array(0);
    private refEnergy = 0;
    private lockedNow = false;
    private misses = 0;
    /** correction taken from the last sync word that was found, reused while it is missing */
    private angle = 0; private gain = 1;
    readonly trace = new Trace();
    /** totals since the last reset */
    stats = { frames: 0, losses: 0, rotationDeg: 0, metric: 0 };
    constructor(readonly link: LinkFormat, params: Record<string, number | boolean | string> = {}) { super(params); }
    reset() { this.fifo.clear(); this.out.reset(); this.version = -1; this.lockedNow = false; this.misses = 0; this.angle = 0; this.gain = 1; this.trace.clear(); this.stats = { frames: 0, losses: 0, rotationDeg: 0, metric: 0 }; }
    get locked() { return this.lockedNow; }

    /** complex correlation with the sync word at item `k`, and its normalized magnitude (0 to 1) */
    private correlate(k: number) {
        const x = this.fifo.view(k, k + this.ref.length / 2), r = this.ref;
        let cr = 0, ci = 0, e = 0;
        for (let i = 0; i < r.length; i += 2) {
            cr += x[i]! * r[i]! + x[i + 1]! * r[i + 1]!;
            ci += x[i + 1]! * r[i]! - x[i]! * r[i + 1]!;
            e += x[i]! ** 2 + x[i + 1]! ** 2;
        }
        return { cr, ci, metric: Math.hypot(cr, ci) / Math.sqrt(e * this.refEnergy || 1) };
    }

    /** phase and amplitude correction from a sync correlation (cr, ci) */
    private estimate(cr: number, ci: number) {
        const step = 2 * Math.PI / dsp.symmetry(this.link.constellation);
        let angle = Math.atan2(ci, cr);
        if (this.params.phase === "ambiguity") angle = step * Math.round(angle / step);
        else if (this.params.phase === "off") angle = 0;
        this.angle = angle;
        this.gain = this.params.scale ? this.refEnergy / (Math.hypot(cr, ci) || 1) : 1;
    }

    /**
     * Append the corrected payload of the frame at the head of the queue to `out`, and its corrected last sync symbol
     * (the phase reference for differential decoding) to `tail`.
     */
    private emit(out: number[], tail: number[]) {
        const L = this.link, x = this.fifo.view(L.syncSymbols - 1, L.frameSymbols);
        const c = this.gain * Math.cos(this.angle), s = this.gain * Math.sin(this.angle);
        for (let i = 0; i < x.length; i += 2) (i ? out : tail).push(x[i]! * c + x[i + 1]! * s, x[i + 1]! * c - x[i]! * s);
        this.stats.frames++; this.stats.rotationDeg = this.angle * 180 / Math.PI;
    }

    process1(f: Frame) {
        const L = this.link;
        if (this.version !== L.version) {
            this.version = L.version; this.fifo.clear(); this.lockedNow = false;
            this.ref = L.syncReference().data as Float64Array;
            this.refEnergy = this.ref.reduce((a, v) => a + v * v, 0);
        }
        this.fifo.push(f.data.astype("cf64").data);
        const out: number[] = [], tail: number[] = [], n = L.syncSymbols, frame = L.frameSymbols, threshold = this.num("threshold");
        for (;;) {
            if (!this.params.enabled) {                         // blind framing: count symbols from the start
                if (this.fifo.size < frame) break;
                this.lockedNow = false;
                this.angle = 0; this.gain = 1;
                this.emit(out, tail);
                this.fifo.drop(frame);
            } else if (!this.lockedNow) {
                if (this.fifo.size < 2 * n) break;
                let k = 0;
                while (k + 2 * n <= this.fifo.size && this.correlate(k).metric < threshold) k++;
                if (k + 2 * n > this.fifo.size) { this.fifo.drop(k); break; }
                // the best position within one sync length of the first crossing
                let best = k, bm = 0;
                for (let j = k; j < k + n; j++) { const m = this.correlate(j).metric; if (m > bm) { bm = m; best = j; } }
                this.fifo.drop(best);
                this.lockedNow = true; this.misses = 0;
            } else {
                if (this.fifo.size < frame) break;
                const c = this.correlate(0);
                this.stats.metric = c.metric;
                this.trace.push("sync correlation", c.metric);
                const found = c.metric >= threshold;
                this.misses = found ? 0 : this.misses + 1;
                if (this.misses >= MAX_MISSES) { this.lockedNow = false; this.stats.losses++; this.fifo.drop(1); continue; }
                // a missed word says nothing about phase or level: keep the last correction (flywheel)
                if (found) this.estimate(c.cr, c.ci);
                this.emit(out, tail);
                this.fifo.drop(frame);
            }
        }
        return this.out.complex(out, f.meta, "symbols", f.meta.Fs * L.payloadSymbols / frame,
            { tags: { ...f.meta.tags, syncTail: tail } });
    }
    describe(): Description {
        return {
            name: "Frame synchronizer",
            summary: "Searches for the sync word to find where each frame starts, then rotates the frame to the right quadrant and scales it. Until it locks, nothing reaches the decoder. When a sync word is missed (a dropout), it carries on with the last correction, and gives up after three misses in a row.",
            equations: ["c[k] = sum_n y[n+k] s*[n]", "metric = |c| / sqrt(E_y E_s)", "rotation = arg c, rounded to the constellation symmetry"],
        };
    }
}

/** Symbols to soft bit decisions */
export class Demapper extends Stage {
    static override accepts: Domain[] = ["symbols"];
    static override params: ParamSpec[] = [{ name: "hard", level: "advanced" as const, label: "Hard decisions only", type: "bool", default: false }];
    private out = new Output();
    private version = -1;
    private index = 0;                  // payload symbol within the frame
    private pr = 1; private pi = 0;     // previous symbol, for differential decoding
    private noise = 0;                  // running mean squared distance to the decisions
    private count = 0;
    /** differential decoding must match the mapper */
    constructor(readonly link: LinkFormat, params: Record<string, number | boolean | string> = {}, public differential = false) { super(params); }
    reset() { this.out.reset(); this.version = -1; this.index = 0; this.noise = 0; this.count = 0; }
    /** modulation error ratio of the symbols seen recently, dB */
    get merDb() { return this.count ? -10 * Math.log10(this.noise || 1e-12) : NaN; }

    process1(f: Frame) {
        const L = this.link, c = L.constellation;
        if (this.version !== L.version) { this.version = L.version; this.index = 0; }
        const x = f.data.astype("cf64").data, n = f.data.size;
        const y = ndarray._raw(dt.cf64, [n]);
        y.data.set(x);
        if (this.differential && c.name.endsWith("psk")) {
            const ref = L.syncReference().data, last = L.syncSymbols - 1, p0r = c.points[0]!, p0i = c.points[1]!;
            // the received last sync symbol of each frame starting in this chunk, as the frame synchronizer reports it
            const tail = f.meta.tags.syncTail as number[] | undefined;
            for (let i = 0, k = 0; i < n; i++) {
                if (this.index === 0) {
                    this.pr = tail?.[2 * k] ?? ref[2 * last]!; this.pi = tail?.[2 * k + 1] ?? ref[2 * last + 1]!;
                    k++;
                }
                const xr = x[2 * i]!, xi = x[2 * i + 1]!, m = Math.hypot(this.pr, this.pi) || 1;
                const dr = (xr * this.pr + xi * this.pi) / m, di = (xi * this.pr - xr * this.pi) / m;
                y.data[2 * i] = dr * p0r - di * p0i; y.data[2 * i + 1] = dr * p0i + di * p0r;
                this.pr = xr; this.pi = xi;
                this.index = (this.index + 1) % L.payloadSymbols;
            }
        }
        const hard = dsp.map(dsp.demap(y, c), c).data;
        for (let i = 0; i < n; i++) {
            const d = (y.data[2 * i]! - hard[2 * i]!) ** 2 + (y.data[2 * i + 1]! - hard[2 * i + 1]!) ** 2;
            if (this.count < 2048) this.count++;
            this.noise += (d - this.noise) / this.count;
        }
        // a fixed noise variance keeps the output independent of the chunking; Viterbi does not depend on the scale
        let llr = dsp.softDemap(y, c, 0.1);
        if (this.params.hard) llr = llr.map(v => v < 0 ? -1 : 1);
        return this.out.soft(llr, f.meta, f.meta.Fs * c.bitsPerSymbol);
    }
    describe(): Description {
        return {
            name: "Demapper",
            summary: "Turns each received point into one value per bit. The sign is the decision and the magnitude is the confidence.",
            equations: ["LLR_j = (min_{a: bit j = 1} |y - a|^2 - min_{a: bit j = 0} |y - a|^2) / N0  (max-log)", "N0 is fixed at 0.1: it only scales the values, which these decoders ignore"],
        };
    }
}

