// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Domain, ParamSpec } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { LinkFormat } from "./link";
import { Fifo, Output } from "./util";

/** bits to constellation symbols */
export class SymbolMapper extends Stage {
    static override accepts: Domain[] = ["bits"];
    static override params: ParamSpec[] = [{ name: "differential", level: "advanced" as const, label: "Differential phase (PSK)", type: "bool", default: false }];
    private fifo = new Fifo(1);
    private out = new Output();
    private version = -1;
    private index = 0;                         // symbol position in the frame
    private re = 1; private im = 0;            // previous symbol, for differential coding
    constructor(readonly link: LinkFormat, params: Record<string, number | boolean | string> = {}) { super(params); }
    reset() { this.fifo.clear(); this.out.reset(); this.version = -1; this.index = 0; }
    process1(f: Frame) {
        const L = this.link, c = L.constellation, k = c.bitsPerSymbol;
        if (this.version !== L.version) { this.fifo.clear(); this.version = L.version; this.index = 0; }
        this.fifo.push(f.data.data);
        const n = Math.floor(this.fifo.size / k);
        const syms = dsp.map(this.fifo.take(n * k), c).data;
        const diff = this.params.differential && c.name.endsWith("psk");
        const p0r = c.points[0]!, p0i = c.points[1]!;
        for (let i = 0; i < n; i++) {
            if (diff && this.index >= L.syncSymbols) {
                // s[n] = s[n-1] m[n] conj(p0): the data is the phase step
                const mr = syms[2 * i]! * p0r + syms[2 * i + 1]! * p0i, mi = syms[2 * i + 1]! * p0r - syms[2 * i]! * p0i;
                const r = this.re * mr - this.im * mi, q = this.re * mi + this.im * mr;
                syms[2 * i] = r; syms[2 * i + 1] = q;
            }
            this.re = syms[2 * i]!; this.im = syms[2 * i + 1]!;
            this.index = (this.index + 1) % L.frameSymbols;
        }
        const rate = f.meta.Fs / k;
        return this.out.complex(syms, f.meta, "symbols", rate, { symbolRate: rate, sps: 1,
            carriers: [{ offset: 0, symbolRate: rate, modulation: c.name }] });
    }
    describe(): Description {
        return {
            name: "Symbol mapper",
            summary: "Groups bits and picks a Gray-labeled constellation point for each group, so that neighboring points differ in one bit. Denser constellations carry more bits per symbol and need more Es/N0.",
            equations: ["symbol rate = bit rate / log2(M)", "E|a|^2 = 1"],
        };
    }
}

export const SHAPES = ["rrc", "rc", "gaussian", "rect", "impulse"];
export const SHAPE_PARAMS: ParamSpec[] = [
    { name: "shape", level: "basic" as const, label: "Pulse shape", type: "enum", default: "rrc", options: SHAPES },
    { name: "beta", level: "basic" as const, label: "Roll-off (rrc, rc)", type: "number", default: 0.35, min: 0, max: 1, step: 0.05 },
    { name: "bt", level: "advanced" as const, label: "BT (gaussian)", type: "number", default: 0.5, min: 0.1, max: 2, step: 0.05 },
    { name: "span", level: "advanced" as const, label: "Filter span", type: "int", default: 12, unit: "symbols", min: 2, max: 64 },
];

/** FIR taps of a pulse shape at `sps` samples per symbol */
export function pulseTaps(shape: string, sps: number, opts: { beta?: number; bt?: number; span?: number } = {}): Float64Array {
    const n = (opts.span ?? 12) * sps + 1, beta = opts.beta ?? 0.35;
    if (shape === "rect") return new Float64Array(sps).fill(1);
    if (shape === "impulse") return Float64Array.of(1);
    if (shape === "gaussian") {
        // the frequency-shaping Gaussian convolved with a one-symbol rectangle (the GMSK pulse)
        const g = dsp.gaussian(n, { sps, bt: opts.bt ?? 0.5 }).data, out = new Float64Array(n + sps - 1);
        for (let i = 0; i < n; i++) for (let j = 0; j < sps; j++) out[i + j] = out[i + j]! + g[i]!;
        return out;
    }
    const h = shape === "rc" ? dsp.rc(n, { sps, beta }) : dsp.rrc(n, { sps, beta });
    return Float64Array.from(h.data as Float32Array);
}
export const energy = (h: Float64Array) => h.reduce((a, v) => a + v * v, 0);

/** symbols to a waveform at `sps` samples per symbol, with exact average power */
export class PulseShaper extends Stage {
    static override accepts: Domain[] = ["symbols"];
    static override params: ParamSpec[] = [
        ...SHAPE_PARAMS,
        { name: "sps", level: "advanced" as const, label: "Samples per symbol", type: "int", default: 8, min: 2, max: 64 },
        { name: "powerDbm", level: "basic" as const, label: "Output power", type: "number", default: 30, unit: "dBm" },
        { name: "fc", level: "basic" as const, label: "Center frequency", type: "number", default: 0, unit: "Hz", min: 0 },
    ];
    private fir: dsp.FIR | null = null;
    private built = "";
    private out = new Output();
    reset() { this.built = ""; this.fir = null; this.out.reset(); }
    /** the current filter taps */
    taps() { return pulseTaps(String(this.params.shape), this.num("sps"), { beta: this.num("beta"), bt: this.num("bt"), span: this.num("span") }); }
    process1(f: Frame) {
        const sps = this.num("sps"), key = ["shape", "beta", "bt", "span", "sps"].map(k => this.params[k]).join("|");
        if (key !== this.built) { this.built = key; this.fir = new dsp.FIR(this.taps()); }
        const power = 10 ** ((this.num("powerDbm") - 30) / 10);
        // zero-stuffed unit-power symbols through h have mean power sum(h^2) / sps
        const gain = Math.sqrt(power * sps / energy(this.fir!.taps));
        const y = this.fir!.process(dsp.upsample(f.data, sps)).mul(gain);
        const rate = f.meta.Fs, carriers = (f.meta.carriers ?? []).map(c => ({ ...c }));
        // linear phase: the filter holds the signal back by half its length
        const delay = f.meta.delay + (this.fir!.taps.length - 1) / 2 / (rate * sps);
        return this.out.complex(y.data, f.meta, "baseband", rate * sps, { sps, symbolRate: rate, fc: this.num("fc"), carriers, delay,
            tags: { ...f.meta.tags, nominalPowerW: power } });
    }
    describe(): Description {
        return {
            name: "Pulse shaping",
            summary: "Turns each symbol into a smooth pulse. Rectangular pulses waste spectrum; a root-raised cosine occupies (1 + beta) x symbol rate and, with the same filter in the receiver, gives no intersymbol interference at the sampling instants. A lower beta is narrower but peakier. Raised cosine or Gaussian pulses at both ends do leave interference. Impulses are for looking at filter responses: the timing loop cannot receive them.",
            equations: ["s(t) = sum_k a_k h(t - kT)", "occupied bandwidth (rrc) = (1 + beta) / T"],
        };
    }
}