// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, ParamSpec, PsdBand, firPower, psdPower, scalePsd, withMeta, bandKey } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import { dbmToW } from "../core/util";

/**
 * Crest factor reduction: iterated clip and filter. Each round pulls the peaks that exceed `peakDbm` back to the limit,
 * keeping the phase, and filters what the clipping spread outside the channel (the filter is centered on the band).
 * The signal's peaks come down and its average power falls a little; the filter keeps the regrowth out of the
 * neighbours' channels, at the price of some of it staying in the channel (error in the constellation).
 */
export class CrestFactorReduction extends Stage {
    static override params: ParamSpec[] = [
        { name: "peakDbm", level: "advanced" as const, label: "Peak power limit", type: "number", default: 0, unit: "dBm" },
        { name: "iterations", level: "advanced" as const, label: "Clip and filter rounds", type: "int", default: 2, min: 1, max: 8 },
        { name: "bandwidthHz", level: "basic" as const, label: "Channel bandwidth kept", type: "number", default: 1e6, unit: "Hz", min: 1 },
        { name: "taps", level: "advanced" as const, label: "Filter taps", type: "int", default: 63, min: 7, max: 1023 },
    ];
    private filters = new Map<string, dsp.FIR[]>();
    protected override onParam() { this.filters?.clear(); }
    reset() { this.filters.clear(); }

    /** the channel filter: flat inside the bandwidth, falling over a quarter of it outside */
    private response(fs: number) {
        const half = this.num("bandwidthHz") / 2, edge = 0.25 * half;
        return (fn: number) => {
            const f = Math.abs(fn) * fs;
            return f <= half ? 1 : f >= half + edge ? 0 : 0.5 * (1 + Math.cos(Math.PI * (f - half) / edge));
        };
    }
    private taps(fs: number): Float64Array {
        const h = dsp.firFromResponse(this.num("taps"), this.response(fs)), t = new Float64Array(this.num("taps"));
        for (let i = 0; i < t.length; i++) t[i] = h.data[2 * i]!;
        return t;
    }
    private delay(fs: number) { return this.num("iterations") * (this.num("taps") - 1) / 2 / fs; }

    process1(f: Frame): Frame {
        const key = bandKey(f.meta), fs = f.meta.Fs, limit = Math.sqrt(dbmToW(this.num("peakDbm")));
        let list = this.filters.get(key);
        if (!list) { const taps = this.taps(fs); this.filters.set(key, list = Array.from({ length: this.num("iterations") }, () => new dsp.FIR(taps))); }
        let x = f.data.astype("cf32");
        for (const fir of list) {
            const y = ndarray._raw(dt.cf32, [...x.shape]);
            for (let i = 0; i < x.size; i++) {
                const re = x.data[2 * i]!, im = x.data[2 * i + 1]!, m = Math.hypot(re, im), k = m > limit ? limit / m : 1;
                y.data[2 * i] = re * k; y.data[2 * i + 1] = im * k;
            }
            x = fir.process(y).astype("cf32");
        }
        return { data: x, meta: withMeta(f.meta, { delay: f.meta.delay + this.delay(fs) }) };
    }

    override psd1(b: PsdBand): PsdBand {
        const fs = b.meta.Fs, n = b.signal.length, p = psdPower(b), limit2 = dbmToW(this.num("peakDbm"));
        // a complex Gaussian signal of this power: |x|^2 is exponential with mean p, so the clipper keeps a part a of the
        // signal, and the power left over is the clipped power less a^2 p
        const u = limit2 / p, e = Math.exp(-u);
        const gain = p > 0 ? 1 - e + 0.5 * Math.sqrt(Math.PI * u) * erfc(Math.sqrt(u)) : 1;
        const rest = p > 0 ? Math.max(0, p * (1 - e) - gain * gain * p) : 0;
        const taps = this.taps(fs), response = firPower(taps, null, n);
        const power = Float64Array.from(response, v => v ** this.num("iterations"));
        let out = scalePsd(b, gain * gain);
        out = { ...out, distortion: out.distortion.map((v, k) => v + rest / fs) };
        out = scalePsd(out, power, withMeta(b.meta, { delay: b.meta.delay + this.delay(fs), tags: { ...b.meta.tags, approx: "clip and filter rounds are taken as one clip of a Gaussian signal, then the filter's response" } }));
        return out;
    }

    describe(): Description {
        return {
            name: "Crest factor reduction",
            summary: "Clips the peaks of the signal to a power limit and filters the regrowth, over a few rounds. The peak-to-average ratio falls, and the channel keeps some error.",
            equations: ["x -> x min(1, L / |x|)", "regrowth outside the channel is filtered after each clip"],
            references: ["Iterated clipping and filtering (Armstrong, 2002)"],
        };
    }
}

/** the error function and its complement, for the clipper's gain (Abramowitz and Stegun 7.1.26) */
function erf(x: number): number {
    const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
}
const erfc = (x: number) => 1 - erf(x);
