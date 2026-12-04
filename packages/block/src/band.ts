// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * A stretch of spectrum with signals in it. Every sample is a function of its position in the stream alone, so the
 * output does not depend on how the stream is cut.
 */
import { ndarray, dt } from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";
import { Source, Description, ParamSpec, checkParam } from "./block";
import { Frame, makeMeta, withMeta } from "./meta";
import { PsdBand, PsdScene, emptyBand } from "./psd";
import { newSourceId } from "./blocks";

export type SignalKind = "modulated" | "am" | "fm" | "tone";

export interface BandSignal {
    kind: SignalKind;
    /** center, from the band's center frequency, Hz */
    offsetHz: number;
    /** occupied width, Hz (a tone has none) */
    widthHz: number;
    /** power while on */
    powerDbm: number;
    /** roll-off of a modulated signal */
    beta?: number;
    /** share of each period it is on; 1 is always */
    duty?: number;
    periodS?: number;
    /** how far its frequency wanders either way, over `driftPeriodS` */
    driftHz?: number;
    driftPeriodS?: number;
}

/** what each field of a signal takes, so that a page can build an editor for a list of them */
export const BAND_SIGNAL_PARAMS: ParamSpec[] = [
    { name: "kind", level: "basic", label: "Kind", type: "enum", default: "modulated", options: ["modulated", "am", "fm", "tone"] },
    { name: "offsetHz", level: "basic", label: "Offset from the center frequency", type: "number", default: 0, unit: "Hz" },
    { name: "widthHz", level: "basic", label: "Occupied width", type: "number", default: 100e3, unit: "Hz", min: 1 },
    { name: "powerDbm", level: "basic", label: "Power while on", type: "number", default: -30, unit: "dBm" },
    { name: "beta", level: "advanced", label: "Roll-off (modulated)", type: "number", default: 0.35, min: 0, max: 1, step: 0.05 },
    { name: "duty", level: "advanced", label: "Share of the time it is on", type: "number", default: 1, min: 0.001, max: 1, step: 0.01 },
    { name: "periodS", level: "advanced", label: "On-off period", type: "number", default: 0.01, unit: "s", min: 1e-6 },
    { name: "driftHz", level: "expert", label: "Frequency wander", type: "number", default: 0, unit: "Hz", min: 0 },
    { name: "driftPeriodS", level: "expert", label: "Wander period", type: "number", default: 1, unit: "s", min: 1e-6 },
];

const spec = (name: string) => BAND_SIGNAL_PARAMS.find(p => p.name === name)!;

/** every field of a signal, with the defaults filled in; throws on one it does not take */
export function fullSignal(s: Partial<BandSignal>): Required<BandSignal> {
    const out = Object.fromEntries(BAND_SIGNAL_PARAMS.map(p => [p.name, p.default])) as Record<string, number | string>;
    for (const [name, value] of Object.entries(s)) {
        if (!spec(name)) throw new Error(`signal: unknown field '${name}'`);
        checkParam(spec(name), value as number | string);
        out[name] = value as number | string;
    }
    return out as unknown as Required<BandSignal>;
}

/** AM depth, and the message's tones as shares of half the width */
const AM_DEPTH = 0.8, AM_TONES = [0.23, 0.57, 0.96];
/** FM: the message's tones as shares of the width, and the peak deviation, so that Carson's rule gives the width */
const FM_TONES = [0.05, 0.09, 0.15], FM_DEVIATION = 0.35;
/** power of the AM envelope 1 + d m(t) */
const AM_POWER = 1 + AM_DEPTH ** 2 / 6;

/** symbols either side that a pulse reaches, and table points per symbol */
const SPAN = 8, FINE = 256;

const pulses = new Map<number, Float64Array>();
/** the root-raised-cosine pulse of unit energy per symbol, from -SPAN to SPAN symbols */
function pulse(beta: number): Float64Array {
    let h = pulses.get(beta);
    if (h) return h;
    h = new Float64Array(2 * SPAN * FINE + 1);
    for (let i = 0; i < h.length; i++) {
        const t = i / FINE - SPAN;
        if (beta === 0) h[i] = t ? Math.sin(Math.PI * t) / (Math.PI * t) : 1;
        else if (Math.abs(t) < 1e-9) h[i] = 1 + beta * (4 / Math.PI - 1);
        else if (Math.abs(Math.abs(t) - 1 / (4 * beta)) < 1e-9)
            h[i] = beta / Math.SQRT2 * ((1 + 2 / Math.PI) * Math.sin(Math.PI / (4 * beta)) + (1 - 2 / Math.PI) * Math.cos(Math.PI / (4 * beta)));
        else h[i] = (Math.sin(Math.PI * t * (1 - beta)) + 4 * beta * t * Math.cos(Math.PI * t * (1 + beta))) / (Math.PI * t * (1 - (4 * beta * t) ** 2));
    }
    pulses.set(beta, h);
    return h;
}

/** two random bits for symbol k, the same however it is reached */
function symbol(seed: number, k: number): number {
    let x = Math.imul((k ^ Math.imul(seed, 0x9e3779b1)) | 0, 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return (x ^ (x >>> 16)) >>> 30;
}

/** adds one signal's samples from `pos` on to `out` (interleaved I, Q) */
function addSignal(out: Float32Array, s: Required<BandSignal>, seed: number, pos: number, Fs: number) {
    const a = Math.sqrt(10 ** ((s.powerDbm - 30) / 10)), n = out.length / 2, w = 2 * Math.PI;
    const rate = s.widthHz / (1 + s.beta), h = s.kind === "modulated" ? pulse(s.beta) : null;
    for (let i = 0; i < n; i++) {
        const t = (pos + i) / Fs;
        if (s.duty < 1 && (t / s.periodS) % 1 >= s.duty) continue;
        let phase = w * s.offsetHz * t + (s.driftHz ? s.driftHz * s.driftPeriodS * (1 - Math.cos(w * t / s.driftPeriodS)) : 0);
        let re = 1, im = 0;
        if (h) {
            const u = t * rate, first = Math.floor(u) - SPAN + 1;
            re = 0;
            for (let k = first; k < first + 2 * SPAN; k++) {
                const g = h[Math.round((u - k + SPAN) * FINE)]! * Math.SQRT1_2, b = symbol(seed, k);
                re += b & 1 ? -g : g; im += b & 2 ? -g : g;
            }
        } else if (s.kind === "am") {
            let m = 0;
            for (let k = 0; k < 3; k++) m += Math.cos(w * AM_TONES[k]! * s.widthHz / 2 * t + seed * (k + 1));
            re = (1 + AM_DEPTH * m / 3) / Math.sqrt(AM_POWER);
        } else if (s.kind === "fm") {
            for (let k = 0; k < 3; k++) phase += FM_DEVIATION / (3 * FM_TONES[k]!) * Math.sin(w * FM_TONES[k]! * s.widthHz * t + seed * (k + 1));
        }
        const c = Math.cos(phase), d = Math.sin(phase);
        out[2 * i] = out[2 * i]! + a * (re * c - im * d);
        out[2 * i + 1] = out[2 * i + 1]! + a * (re * d + im * c);
    }
}

/** adds one signal's average spectrum to a band */
function addSpectrum(b: PsdBand, s: Required<BandSignal>) {
    const bins = b.signal.length, Fs = b.meta.Fs, power = 10 ** ((s.powerDbm - 30) / 10) * s.duty, perBin = Fs / bins;
    const add = (hz: number, watts: number) => {
        const x = hz / perBin + bins / 2, k = Math.floor(x), frac = x - k;
        for (const [i, share] of [[k, 1 - frac], [k + 1, frac]] as const) if (i >= 0 && i < bins) b.signal[i] = b.signal[i]! + watts * share / perBin;
    };
    if (s.kind === "tone") add(s.offsetHz, power);
    else if (s.kind === "am") {
        add(s.offsetHz, power / AM_POWER);
        for (const f of AM_TONES) for (const side of [-1, 1]) add(s.offsetHz + side * f * s.widthHz / 2, power * (AM_DEPTH / 3) ** 2 / 4 / AM_POWER);
    } else {
        // modulated: a raised cosine; FM: taken as flat across its width
        const steps = Math.max(64, Math.ceil(8 * s.widthHz / perBin)), rate = s.widthHz / (1 + s.beta);
        const shape = (f: number) => {
            if (s.kind === "fm" || !s.beta) return 1;
            const x = (Math.abs(f) / rate - (1 - s.beta) / 2) / s.beta;
            return x <= 0 ? 1 : Math.cos(Math.PI / 2 * Math.min(x, 1)) ** 2;
        };
        const at = Array.from({ length: steps }, (_, i) => ((i + 0.5) / steps - 0.5) * s.widthHz), values = at.map(shape);
        const sum = values.reduce((x, v) => x + v, 0);
        at.forEach((f, i) => add(s.offsetHz + f, power * values[i]! / sum));
    }
}

/** `count` signals that do not overlap, in the middle 90 % of a band `Fs` wide */
export function randomSignals(o: { count: number; seed: number; Fs: number; widthHz: number; powerDbm: number }): BandSignal[] {
    const r = new dsp.RNG(o.seed), out: BandSignal[] = [], half = 0.45 * o.Fs, kinds: SignalKind[] = ["modulated", "am", "fm", "tone"];
    for (let tries = 0; tries < 40 * o.count && out.length < o.count; tries++) {
        const kind = kinds[r.int(0, 4)]!, widthHz = o.widthHz * (0.4 + 1.2 * r.uniform()), room = half - widthHz / 2;
        const offsetHz = (2 * r.uniform() - 1) * room, powerDbm = o.powerDbm + 10 * r.uniform() - 5;
        const bursts = r.uniform() < 0.15, duty = 0.2 + 0.5 * r.uniform();
        if (room <= 0 || out.some(x => Math.abs(x.offsetHz - offsetHz) < (x.widthHz + widthHz) * 0.6)) continue;
        out.push({ kind, offsetHz, widthHz, powerDbm, ...(bursts ? { duty } : {}) });
    }
    return out;
}

/**
 * Many signals sharing one band: a random mix drawn from a seed (none if `count` is 0), and any listed ones, given to
 * the constructor.
 */
export class Band extends Source {
    static override params: ParamSpec[] = [
        { name: "Fs", level: "basic" as const, label: "Sample rate (width of the band)", type: "number", default: 1e6, unit: "Hz", min: 1 },
        { name: "fc", level: "basic" as const, label: "Center frequency", type: "number", default: 0, unit: "Hz", min: 0 },
        { name: "count", level: "basic" as const, label: "Random signals", type: "int", default: 8, min: 0, max: 40 },
        { name: "widthHz", level: "advanced" as const, label: "Typical width of a random signal", type: "number", default: 25e3, unit: "Hz", min: 1 },
        { name: "powerDbm", level: "basic" as const, label: "Typical power of a random signal", type: "number", default: -30, unit: "dBm" },
        { name: "seed", level: "basic" as const, label: "Seed", type: "int", default: 1, min: 0 },
    ];
    private id = newSourceId();
    private pos = 0;
    private listed: BandSignal[];
    private built: Required<BandSignal>[] | null = null;
    constructor(params: Record<string, number | boolean | string> = {}, signals: Partial<BandSignal>[] = []) {
        super(params);
        this.listed = signals.map(fullSignal);
        this.built = null;
    }
    reset() { this.pos = 0; }
    /** carry on from sample `pos` of the stream */
    seek(pos: number) { this.pos = pos; }
    protected override onParam() { this.built = null; }

    /** everything in the band: the random mix, then the listed signals */
    signals(): Required<BandSignal>[] {
        return this.built ??= [...randomSignals({ count: this.num("count"), seed: this.num("seed"), Fs: this.num("Fs"),
            widthHz: this.num("widthHz"), powerDbm: this.num("powerDbm") }), ...this.listed].map(fullSignal);
    }

    private meta() {
        return makeMeta({ Fs: this.num("Fs"), fc: this.num("fc"), pos: this.pos,
            carriers: this.signals().map(s => ({ offset: s.offsetHz, modulation: s.kind })) });
    }

    generate(n: number): Frame {
        const data = ndarray._raw(dt.cf32, [n]), meta = this.meta();
        this.signals().forEach((s, i) => addSignal(data.data as Float32Array, s, this.num("seed") * 64 + i, this.pos, meta.Fs));
        this.pos += n;
        return { data, meta };
    }

    override psd(_in: PsdScene[], bins: number): PsdScene {
        const b = emptyBand(this.meta(), bins), list = this.signals();
        for (const s of list) addSpectrum(b, s);
        if (list.some(s => s.duty < 1 || s.driftHz > 0 || s.kind === "fm"))
            b.meta = withMeta(b.meta, { tags: { approx: "bursts and wander are averaged, and FM is shown flat across its width" } });
        b.sources = [this.id];
        return [b];
    }

    describe(): Description {
        return {
            name: "Band",
            summary: "A band with several signals in it: root-raised-cosine QPSK, AM, FM and plain tones, steady, bursting or wandering. Some are drawn at random from a seed, and others can be listed one by one.",
            equations: ["x = sum of the signals, each at its offset and power", "FM width by Carson's rule: 2 (deviation + highest tone)"],
        };
    }
}
