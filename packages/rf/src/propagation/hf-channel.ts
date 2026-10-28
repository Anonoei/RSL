// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Watterson HF channel (ITU-R F.1487). Sources: docs/REFERENCES.md, "HF skywave". */
import { Stage, Description, Frame, Meta, withMeta, bandKey, PsdBand, scalePsd, shiftPsd, firPower, Domain } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import { NoiseSource, fromDb } from "../core/util";
import { DelayLine, delayTaps, DELAY_BULK } from "../core/delay";

export interface HfCondition { delayMs: number; dopplerSpreadHz: number }

/** representative two-path conditions of ITU-R F.1487 Annex 3: differential delay and frequency spread (2 sigma) */
export const HF_CONDITIONS: Record<string, HfCondition> = Object.fromEntries(([
    ["low-quiet", 0.5, 0.5], ["low-moderate", 2, 1.5], ["low-disturbed", 6, 10],
    ["mid-quiet", 0.5, 0.1], ["mid-moderate", 1, 0.5], ["mid-disturbed", 2, 1], ["mid-disturbed-nvis", 7, 1],
    ["high-quiet", 1, 0.5], ["high-moderate", 3, 10], ["high-disturbed", 7, 30],
] as const).map(([name, delayMs, dopplerSpreadHz]) => [name, { delayMs, dopplerSpreadHz }]));

/** tap-gain samples per standard deviation of the Doppler spectrum */
const OVERSAMPLE = 64;

/**
 * A complex Gaussian process of unit mean power whose spectrum is Gaussian with standard deviation sigma: white noise
 * through a Gaussian filter at OVERSAMPLE sigma, linearly interpolated to the signal rate.
 */
class Fading {
    private readonly taps: Float64Array;
    private readonly noise: Float64Array;       // ring of past inputs, interleaved
    private at = 0;
    private a: [number, number];
    private b: [number, number];
    private index = 0;                           // tap sample that `a` holds
    constructor(private readonly sigmaHz: number, private readonly rng: dsp.RNG) {
        // |H(f)|^2 = exp(-f^2 / (2 s^2))  <=>  h(t) = exp(-(2 pi s t)^2)
        const half = Math.ceil(4 * OVERSAMPLE / (2 * Math.SQRT2 * Math.PI));
        this.taps = new Float64Array(2 * half + 1);
        let e = 0;
        for (let i = 0; i < this.taps.length; i++) {
            this.taps[i] = Math.exp(-((2 * Math.PI * (i - half) / OVERSAMPLE) ** 2));
            e += this.taps[i]! ** 2;
        }
        for (let i = 0; i < this.taps.length; i++) this.taps[i] = this.taps[i]! / Math.sqrt(e);
        this.noise = new Float64Array(2 * this.taps.length);
        for (let i = 0; i < this.taps.length; i++) this.push();
        this.a = this.output();
        this.push();
        this.b = this.output();
    }
    private push() {
        this.noise[2 * this.at] = Math.SQRT1_2 * this.rng.normal();
        this.noise[2 * this.at + 1] = Math.SQRT1_2 * this.rng.normal();
        this.at = (this.at + 1) % this.taps.length;
    }
    private output(): [number, number] {
        let re = 0, im = 0;
        const n = this.taps.length;
        for (let i = 0; i < n; i++) {
            const j = (this.at + i) % n;
            re += this.taps[i]! * this.noise[2 * j]!; im += this.taps[i]! * this.noise[2 * j + 1]!;
        }
        return [re, im];
    }
    /** gain at time t (seconds, non-decreasing between calls) */
    value(t: number): [number, number] {
        if (this.sigmaHz === 0) return this.a;
        const x = t * this.sigmaHz * OVERSAMPLE, i = Math.floor(x), mu = x - i;
        while (this.index < i) { this.a = this.b; this.push(); this.b = this.output(); this.index++; }
        return [this.a[0] + mu * (this.b[0] - this.a[0]), this.a[1] + mu * (this.b[1] - this.a[1])];
    }
}

interface Path { line: DelayLine; fading: Fading | null }

/**
 * Two (or one) independently Rayleigh-fading paths of equal mean power, separated by a multipath delay, each with a
 * Gaussian Doppler spectrum: the Watterson model. Total mean gain is 0 dB (minus `lossDb`). Validated by ITU-R for
 * channels up to about 12 kHz wide. Presets are the F.1487 conditions; "none" is one steady path of unit gain.
 * A Doppler spread of 0 freezes the gains at one random draw. The stream is delayed by DELAY_BULK samples. The
 * analytic spectrum shows the average over fades.
 */
export class HfChannel extends Stage {
    static override accepts: Domain[] = ["baseband"];
    static override params = [
        { name: "condition", level: "basic" as const, label: "ITU-R F.1487 condition", type: "enum" as const, default: "mid-moderate", options: ["none", "custom", ...Object.keys(HF_CONDITIONS)] },
        { name: "delayMs", level: "advanced" as const, label: "Differential delay (custom)", type: "number" as const, default: 1, unit: "ms", min: 0 },
        { name: "dopplerSpreadHz", level: "advanced" as const, label: "Frequency spread, 2 sigma (custom)", type: "number" as const, default: 0.5, unit: "Hz", min: 0 },
        { name: "dopplerShiftHz", level: "advanced" as const, label: "Doppler shift", type: "number" as const, default: 0, unit: "Hz" },
        { name: "paths", level: "expert" as const, label: "Paths", type: "int" as const, default: 2, min: 1, max: 2 },
        { name: "lossDb", level: "basic" as const, label: "Mean loss", type: "number" as const, default: 0, unit: "dB", min: 0 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private src = new NoiseSource();
    private bands = new Map<string, { key: string; paths: Path[]; n: number; nco: dsp.NCO }>();
    reset() { this.src.reset(); this.bands.clear(); }

    /** delay and spread in use */
    get condition(): HfCondition {
        if (this.params.condition === "none") return { delayMs: 0, dopplerSpreadHz: 0 };
        return HF_CONDITIONS[String(this.params.condition)] ?? { delayMs: this.num("delayMs"), dopplerSpreadHz: this.num("dopplerSpreadHz") };
    }
    private delays(Fs: number): number[] {
        return this.params.condition === "none" || this.num("paths") === 1 ? [0] : [0, this.condition.delayMs * 1e-3 * Fs];
    }
    private meta(m: Meta): Meta {
        const g = fromDb(-this.num("lossDb"));
        return withMeta(m, { delay: m.delay + DELAY_BULK / m.Fs, noiseTemp: m.noiseTemp * g });
    }

    process1(f: Frame): Frame {
        const m = f.meta, c = this.condition, delays = this.delays(m.Fs), seed = this.num("seed");
        const steady = this.params.condition === "none";
        const key = `${steady}|${delays.length}|${c.dopplerSpreadHz}|${seed}`;
        let band = this.bands.get(bandKey(m));
        if (!band || band.key !== key) {
            const master = this.src.get(seed);
            const paths = delays.map(d => ({ line: new DelayLine(d), fading: steady ? null : new Fading(c.dopplerSpreadHz / 2, new dsp.RNG(master.nextU32())) }));
            band = { key, paths, n: 0, nco: new dsp.NCO() };
            this.bands.set(bandKey(m), band);
        }
        band.paths.forEach((p, i) => { p.line.delay = delays[i]!; });
        const x = f.data.dtype.complex ? f.data : f.data.astype("cf32");
        const y = ndarray._raw(dt.cf32, [x.size]), scale = Math.sqrt(fromDb(-this.num("lossDb")) / delays.length);
        const conj = m.inverted ? -1 : 1;
        for (const p of band.paths) {
            const u = p.line.process(x);
            for (let i = 0; i < x.size; i++) {
                const [gr, gi0] = p.fading ? p.fading.value((band.n + i) / m.Fs) : [1, 0], gi = conj * gi0, ur = u.data[2 * i]!, ui = u.data[2 * i + 1]!;
                y.data[2 * i] = y.data[2 * i]! + scale * (gr * ur - gi * ui);
                y.data[2 * i + 1] = y.data[2 * i + 1]! + scale * (gr * ui + gi * ur);
            }
        }
        band.n += x.size;
        const shift = this.num("dopplerShiftHz");
        const data = shift === 0 ? y : band.nco.mix(y, conj * shift, m.Fs).astype("cf32");
        return { data, meta: this.meta(m) };
    }
    override psd1(b: PsdBand): PsdBand {
        const m = b.meta, bins = b.signal.length, delays = this.delays(m.Fs);
        const gain = new Float64Array(bins), scale = fromDb(-this.num("lossDb")) / delays.length;
        for (const d of delays) firPower(delayTaps(d), null, bins).forEach((v, k) => { gain[k] = gain[k]! + scale * v; });
        // the Doppler spread is far below the bin width and is left out
        const shifted = shiftPsd(b, (m.inverted ? -1 : 1) * this.num("dopplerShiftHz"));
        return scalePsd(shifted, gain, this.meta(m));
    }
    describe(): Description {
        return {
            name: "HF fading channel",
            summary: "Ionospheric multipath with independent Rayleigh fading and Doppler spread on each path (Watterson model).",
            equations: ["y(t) = sum_i G_i(t) x(t - tau_i)", "G_i complex Gaussian, S(f) ~ exp(-f^2 / (2 sigma^2)), spread = 2 sigma"],
            references: ["ITU-R F.1487, Annex 1 and Annex 3"],
        };
    }
}
