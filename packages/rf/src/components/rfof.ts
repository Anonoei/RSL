// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, withMeta, bandKey, PsdBand, addNoise, Domain } from "@rsl/block";
import { nonlinearPsd, operatingNoiseGain } from "./nonlinear-psd";
import { K_B, T0, fromDb, NoiseSource, withNoise } from "../core/util";
import { cubicModel, NonlinearCore, OperatingGain } from "./nonlinear";
import * as dsp from "@rsl/dsp";

const Q = 1.602176634e-19;

/**
 * RF-over-fiber link (directly modulated laser, fiber, photodiode), matched RF source and load.
 *   RF gain       G = (s_l r_d eta)^2,  eta = 10^(-(fiber loss + connector loss)/10)  (optical loss counts twice in RF)
 *   added output noise  N = kT0 (matched load) + RIN * I_dc^2 R + 2 q I_dc R,  I_dc = r_d eta P_opt
 *   noise figure  F = 1 + N / (kT0 G)   (noise already present at the input is amplified by G, less in compression)
 * The compression point is set by `oip1dBm`. This is a first-order model of the link; it does not include laser chirp,
 * fiber dispersion or relaxation oscillation.
 */
export class Rfof extends Stage {
    static override accepts: Domain[] = ["baseband"];
    static override params = [
        { name: "laserPowerMw", level: "expert" as const, label: "Laser optical power", type: "number" as const, default: 10, unit: "mW", min: 0.01 },
        { name: "slopeEfficiency", level: "expert" as const, label: "Laser slope efficiency", type: "number" as const, default: 0.2, unit: "W/A", min: 0.001 },
        { name: "responsivity", level: "expert" as const, label: "Photodiode responsivity", type: "number" as const, default: 0.8, unit: "A/W", min: 0.01 },
        { name: "fiberKm", level: "advanced" as const, label: "Fiber length", type: "number" as const, default: 2, unit: "km", min: 0 },
        { name: "fiberLossDbKm", level: "expert" as const, label: "Fiber loss", type: "number" as const, default: 0.35, unit: "dB/km", min: 0 },
        { name: "connectorLossDb", level: "expert" as const, label: "Connector/splice loss (optical)", type: "number" as const, default: 1, unit: "dB", min: 0 },
        { name: "rinDbHz", level: "expert" as const, label: "Laser RIN", type: "number" as const, default: -150, unit: "dB/Hz" },
        { name: "oip1dBm", level: "expert" as const, label: "Output P1dB", type: "number" as const, default: 0, unit: "dBm" },
        { name: "impedance", level: "expert" as const, label: "Impedance", type: "number" as const, default: 50, unit: "ohm", min: 1 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private src = new NoiseSource();
    private gains = new Map<string, OperatingGain>();
    reset() { this.src.reset(); this.gains.clear(); }
    // (also runs from the base constructor, before the fields exist)
    protected override onParam() { this.gains?.clear(); }

    /** the compression curve (amplitude in, amplitude out) */
    private curve() {
        const G = fromDb(this.gainDb()), p1 = 10 ** ((this.num("oip1dBm") - 30) / 10);
        return cubicModel(Math.sqrt(G), p1 / G * 10 ** (1 / 10));
    }

    private optical() {
        const loss = fromDb(-(this.num("fiberKm") * this.num("fiberLossDbKm") + this.num("connectorLossDb")));
        return loss;
    }
    /** RF power gain, dB */
    gainDb(): number { return 20 * Math.log10(this.num("slopeEfficiency") * this.num("responsivity") * this.optical()); }
    /** noise the link adds at its output, W/Hz */
    addedNoiseDensity(): number {
        const R = this.num("impedance"), idc = this.num("responsivity") * this.optical() * this.num("laserPowerMw") * 1e-3;
        return K_B * T0 + fromDb(this.num("rinDbHz")) * idc * idc * R + 2 * Q * idc * R;
    }
    /** noise figure, dB */
    noiseFigureDb(): number { return 10 * Math.log10(1 + this.addedNoiseDensity() / (K_B * T0 * fromDb(this.gainDb()))); }

    process1(f: Frame): Frame {
        const model = this.curve(), key = bandKey(f.meta);
        const x = f.data.dtype.complex ? f.data : f.data.astype("cf32");
        let tracker = this.gains.get(key);
        if (!tracker) { tracker = new OperatingGain(); this.gains.set(key, tracker); }
        const gain = tracker.update(x, model);
        const y = x.copy();
        for (let i = 0; i < y.size; i++) {
            const re = x.data[2 * i]!, im = x.data[2 * i + 1]!, a = Math.hypot(re, im);
            if (a === 0) continue;
            const k = model(a)[0] / a;
            y.data[2 * i] = re * k; y.data[2 * i + 1] = im * k;
        }
        const added = this.addedNoiseDensity();
        const data = withNoise(y.astype("cf32"), added * f.meta.Fs, this.src.get(this.num("seed"), key));
        return { data, meta: withMeta(f.meta, { noiseTemp: gain * f.meta.noiseTemp + added / K_B }) };
    }
    override psd1(b: PsdBand): PsdBand {
        const model = this.curve(), added = this.addedNoiseDensity(), gain = operatingNoiseGain(b, model);
        const out = nonlinearPsd(b, model, new NonlinearCore(1));
        return addNoise({ ...out, meta: withMeta(b.meta, { noiseTemp: gain * b.meta.noiseTemp + added / K_B }) }, added);
    }
    describe(): Description {
        return {
            name: "RF over fiber",
            summary: "Laser, fiber and photodiode as a matched RF link: loss (optical loss counts twice), RIN/shot/thermal noise, compression.",
            equations: ["G = (s_l r_d eta)^2", "N = kT0 + RIN I_dc^2 R + 2 q I_dc R  (added)", "NF = 1 + N / (kT0 G)"],
        };
    }
}
void dsp;
