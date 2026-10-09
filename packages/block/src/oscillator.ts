// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * The oscillator that every local oscillator and sample clock is made from: a frequency error that may drift, phase
 * noise that follows a mask, and spurs. Whoever uses it decides what its phase does to the signal.
 */
import type { ParamSpec, Params } from "./block";
import type { UnitReference } from "./reference";
import { PsdBand, mapPsd, psdToAcf, acfToPsd } from "./psd";
import { PhaseNoise, PhaseNoiseMask, PLL_PHASE_NOISE, DRO_PHASE_NOISE, OCXO_10MHZ, lockedMask, phaseNoiseDensity } from "./phasenoise";

/** errors smaller than this (ppm) are left out of the samples: 1.4 Hz at 14 GHz */
export const NEGLIGIBLE_PPM = 1e-4;

/** a discrete line either side of the carrier, such as a reference spur: its offset and level */
export interface OscSpur { offsetHz: number; dbc: number }

export interface OscillatorSpec {
    frequencyHz: number;
    /** static frequency error, as a fraction of the frequency */
    ppm: number;
    /** how fast the error grows from the start, ppm per second */
    driftPpmPerS: number;
    mask: PhaseNoiseMask | null;
    spurs: OscSpur[];
    seed: number;
}

const noiseKey = (s: OscillatorSpec) => `${s.seed}|${s.mask?.join(";") ?? ""}`;

/** one oscillator as seen at one sample rate: its phase, read in order from time 0 */
export class Oscillator {
    /** made when first heard: a spectrum asks only for the density */
    private source: PhaseNoise | null | undefined;
    /** the phase of each spur, cycles */
    private cycles: number[] = [];
    /** the accumulated error phase, rad, and what drift has added to the error so far, ppm */
    private phase = 0;
    private aged = 0;
    constructor(private spec: OscillatorSpec, readonly fs: number) { this.reset(); }

    reset() {
        this.source = undefined;
        this.cycles = []; this.phase = 0; this.aged = 0;
    }
    /** change the settings, keeping the phase reached; the noise starts anew only if its mask or seed changed */
    retune(spec: OscillatorSpec) {
        if (noiseKey(spec) !== noiseKey(this.spec)) this.source = undefined;
        this.spec = spec;
    }
    /** the next n samples of phase noise and spurs, rad */
    noise(n: number): Float64Array {
        if (this.source === undefined) this.source = this.spec.mask ? new PhaseNoise(this.spec.mask, this.spec.seed, this.fs) : null;
        const out = this.source ? this.source.generate(n) : new Float64Array(n);
        this.spec.spurs.forEach((s, k) => {
            // a small phase modulation of peak b has two lines of (b / 2)^2 of the carrier's power
            const peak = 2 * 10 ** (s.dbc / 20), step = s.offsetHz / this.fs;
            let c = this.cycles[k] ?? 0;
            for (let i = 0; i < n; i++) {
                out[i] = out[i]! + peak * Math.sin(2 * Math.PI * c);
                c += step; c -= Math.floor(c);
            }
            this.cycles[k] = c;
        });
        return out;
    }
    /** the next n samples of the phase that the frequency error and drift have built up, rad */
    error(n: number): Float64Array {
        const out = new Float64Array(n), { frequencyHz, ppm, driftPpmPerS } = this.spec;
        const turn = 2 * Math.PI * frequencyHz * 1e-6 / this.fs, grow = driftPpmPerS / this.fs;
        for (let i = 0; i < n; i++) {
            out[i] = this.phase;
            this.phase += turn * (ppm + this.aged + grow / 2);
            this.aged += grow;
        }
        return out;
    }
    /** how far drift has moved the error since the start, ppm */
    get driftedPpm() { return this.aged; }
    /** the static frequency error, Hz */
    errorHz(): number { return this.spec.frequencyHz * this.spec.ppm * 1e-6; }
    /** the two-sided density of the noise and spurs, rad^2/Hz, on `bins` across the sample rate (0 Hz at bins / 2) */
    density(bins: number): Float64Array {
        const out = this.spec.mask ? phaseNoiseDensity(this.spec.mask, this.fs, bins) : new Float64Array(bins), df = this.fs / bins;
        for (const s of this.spec.spurs) {
            if (s.offsetHz >= this.fs / 2) continue;
            const each = 10 ** (s.dbc / 10) / df;
            for (const f of [s.offsetHz, -s.offsetHz]) {
                const k = (Math.round(f / df) + bins / 2 + bins) % bins;
                out[k] = out[k]! + each;
            }
        }
        return out;
    }
}

/** an oscillator's frequency error at this moment: of the frequency, and in Hz */
export interface OscillatorError { ppm: number; hz: number }

/** the error now: what the settings in force say, plus the drift that the running oscillator has built up */
export function errorNow(spec: OscillatorSpec, running?: { driftedPpm: number }): OscillatorError {
    const ppm = spec.ppm + (running?.driftedPpm ?? 0);
    return { ppm, hz: spec.frequencyHz * ppm * 1e-6 };
}

/** the settings every unit with an oscillator has */
export function oscillatorParams(o: { phaseNoise: boolean; types?: string[] }): ParamSpec[] {
    return [
        { name: "ppm", level: "advanced" as const, label: "Oscillator frequency error", type: "number", default: 0, unit: "ppm" },
        { name: "driftPpmPerS", level: "advanced" as const, label: "Oscillator drift", type: "number", default: 0, unit: "ppm/s" },
        { name: "phaseNoise", level: "advanced" as const, label: "Model phase noise", type: "bool", default: o.phaseNoise },
        { name: "loType", level: "advanced" as const, label: "Oscillator", type: "enum", default: "pll", options: o.types ?? ["pll", "dro"] },
        { name: "spurHz", level: "advanced" as const, label: "Spur offset (0 = none)", type: "number", default: 0, unit: "Hz", min: 0 },
        { name: "spurDbc", level: "advanced" as const, label: "Spur level", type: "number", default: -60, unit: "dBc", max: 0 },
    ];
}

export interface OscillatorOptions {
    /** the unit's reference state, if it has a reference input */
    ref?: UnitReference;
    seed: number;
    refLoopHz?: number;
    /** how much noisier (positive) the external reference is than a good oven oscillator, dB */
    refNoiseDb?: number;
    /** the mask a "pll" oscillator has, if not the usual one */
    pll?: PhaseNoiseMask;
}

/** the oscillator that a unit's settings and its reference make */
export function oscillatorSpec(params: Params, frequencyHz: number, o: OscillatorOptions): OscillatorSpec {
    const n = (name: string) => Number(params[name] ?? 0), ref = o.ref;
    const locked = !!ref && ref.state !== "internal" && ref.state !== "no-reference" && ref.state !== "muted";
    let mask: PhaseNoiseMask | null = null;
    if (params.phaseNoise) {
        mask = params.loType === "dro" ? DRO_PHASE_NOISE : params.loType === "ocxo" ? OCXO_10MHZ : o.pll ?? PLL_PHASE_NOISE;
        if (locked) {
            const reference = OCXO_10MHZ.map(([f, l]) => [f, l + (o.refNoiseDb ?? 0)] as [number, number]);
            mask = lockedMask(mask, reference, frequencyHz, o.refLoopHz ?? 100);
        }
    }
    return {
        frequencyHz, ppm: n("ppm") + (ref && Math.abs(ref.ppm) >= NEGLIGIBLE_PPM ? ref.ppm : 0), driftPpmPerS: n("driftPpmPerS"),
        mask, spurs: n("spurHz") > 0 ? [{ offsetHz: n("spurHz"), dbc: n("spurDbc") }] : [], seed: o.seed,
    };
}

/**
 * A band multiplied by exp(j phi), with phi Gaussian, independent of it and of the given two-sided density: its
 * correlation is R_x exp(R_phi(tau) - R_phi(0)).
 */
export function phaseNoisePsd(b: PsdBand, density: Float64Array): PsdBand {
    const fs = b.meta.Fs, rp = psdToAcf(density, fs), r0 = rp.data[0]!, bins = density.length;
    return mapPsd(b, a => {
        const r = psdToAcf(a, fs);
        for (let i = 0; i < bins; i++) {
            const g = Math.exp(rp.data[2 * i]! - r0);
            r.data[2 * i] = r.data[2 * i]! * g; r.data[2 * i + 1] = r.data[2 * i + 1]! * g;
        }
        return acfToPsd(r, fs);
    });
}
