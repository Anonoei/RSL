// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description } from "./block";
import type { Frame } from "./meta";
import { withMeta } from "./meta";
import { bandKey, toRf } from "./scene";
import { NoiseSource, thermalDensity } from "./noise";
import { PsdBand, scalePsd, addNoise, firPower } from "./psd";
import type { Meta } from "./meta";
import * as dsp from "@rsl/dsp";
import { ndarray } from "@rsl/ndarray";

/** designs kept per shaper: far more than the windows in use, few enough that dragging a slider cannot pile them up */
const MAX_DESIGNS = 256;

interface Design { key: string; fir: dsp.FIR | null; drop: boolean; approx?: string }

/**
 * A response symmetric about the window center gives real taps with imaginary parts that are only rounding error. Real
 * taps filter much faster, so drop those.
 */
function withoutRounding(h: ndarray): ndarray | Float64Array {
    let re = 0, im = 0;
    for (let i = 0; i < h.size; i++) { re = Math.max(re, Math.abs(h.data[2 * i]!)); im = Math.max(im, Math.abs(h.data[2 * i + 1]!)); }
    return im > 1e-12 * re ? h : Float64Array.from({ length: h.size }, (_, i) => h.data[2 * i]!);
}

/** longest filter the shaper will make to resolve a narrow feature */
const MAX_TAPS = 4095;

/** where a response is narrow: its center and width, absolute Hz */
export interface Feature { centerHz: number; widthHz: number }

/**
 * Applies a magnitude response defined in absolute RF frequency to bands. Per band it decides: drop (the whole
 * window is below `floor`), pass through untouched (flat within 0.1 dB), or shape with a linear-phase FIR
 * (complex taps, so the response need not be symmetric about the window center). Designs are cached per window.
 *
 * A FIR resolves about Fs / taps. For a narrow `feature` in or beside the window the filter is lengthened to eight taps
 * per Fs / width, up to 4095; below four the result is tagged `approx`.
 */
export class ResponseShaper {
    private designs = new Map<string, Design>();
    constructor(public taps = 255) {}
    reset() { this.designs.clear(); }

    /** returns the shaped band, or null when it falls entirely below `floor`. `version` must change when `response` does. */
    apply(f: Frame, response: (fAbs: number) => number, floor: number, version: string, phase?: (fAbs: number) => number,
            feature?: Feature): Frame | null {
        const m = f.meta, d = this.design(m, response, floor, version, phase, feature);
        if (d.drop) return null;
        if (!d.fir) return { data: f.data.mul(response(Math.abs(m.fc))), meta: m };
        return { data: d.fir.process(f.data), meta: this.delayed(m, d) };
    }

    /** the same decision and the same filter, applied to a spectrum */
    applyPsd(b: PsdBand, response: (fAbs: number) => number, floor: number, version: string, phase?: (fAbs: number) => number,
            feature?: Feature): PsdBand | null {
        const m = b.meta, d = this.design(m, response, floor, version, phase, feature);
        if (d.drop) return null;
        if (!d.fir) return scalePsd(b, response(Math.abs(m.fc)) ** 2);
        return scalePsd(b, firPower(d.fir.taps, d.fir.itaps, b.signal.length), this.delayed(m, d));
    }

    private delayed(m: Meta, d: Design): Meta {
        const out = withMeta(m, { delay: m.delay + (d.fir!.taps.length - 1) / 2 / m.Fs });
        if (d.approx) out.tags.approx = d.approx;
        return out;
    }

    private design(m: Meta, magnitude: (fAbs: number) => number, floor: number, version: string, shift?: (fAbs: number) => number,
            feature?: Feature): Design {
        // a real signal holds each frequency and its negative, so the filter must treat the two alike: real taps
        const real = m.domain === "real-if";
        const response = real ? (x: number) => magnitude(Math.abs(x)) : magnitude;
        const phase = real && shift ? (x: number) => Math.sign(x) * shift(Math.abs(x)) : shift;
        const key = `${m.domain}|${m.fc}|${m.Fs}|${m.inverted}|${this.taps}|${version}|${feature?.centerHz}|${feature?.widthHz}`;
        let d = this.designs.get(key);
        if (d) { this.designs.delete(key); this.designs.set(key, d); }        // the oldest use stays first
        else {
            // a narrow feature in or beside the window: probe its center, and resolve it
            const near = feature && Math.abs(Math.abs(feature.centerHz) - Math.abs(m.fc)) < m.Fs / 2 + feature.widthHz ? feature : undefined;
            const probes = Array.from({ length: 65 }, (_, i) => toRf(m, (i / 64 - 0.5) * m.Fs));
            if (near && Math.abs(near.centerHz - m.fc) <= m.Fs / 2) probes.push(near.centerHz);
            let lo = Infinity, hi = 0;
            for (const f of probes) {
                const r = response(f);
                lo = Math.min(lo, r); hi = Math.max(hi, r);
            }
            if (hi <= floor * 1.0001) d = { key, fir: null, drop: true };
            else if (hi - lo <= 0.0115 * hi && !phase) d = { key, fir: null, drop: false };     // flat within 0.1 dB
            else {
                const want = near ? Math.min(MAX_TAPS, Math.ceil(8 * m.Fs / near.widthHz) | 1) : 0;
                const n = Math.max(this.taps % 2 ? this.taps : this.taps + 1, want);
                // an inverted band holds the conjugate envelope, so the filter's phase changes sign with it
                const sign = m.inverted ? -1 : 1;
                const h = dsp.firFromResponse(n, (fn) => response(toRf(m, fn * m.Fs)),
                    phase ? { phase: (fn) => sign * phase(toRf(m, fn * m.Fs)) } : {});
                d = { key, fir: new dsp.FIR(real ? Float64Array.from({ length: h.size }, (_, i) => h.data[2 * i]!) : withoutRounding(h)), drop: false };
                if (near && n < 4 * m.Fs / near.widthHz) d.approx = "filter narrower than its resolution";
            }
            this.designs.set(key, d);
            if (this.designs.size > MAX_DESIGNS) this.designs.delete(this.designs.keys().next().value!);
        }
        return d;
    }
}

/**
 * Band-pass filter defined in absolute RF frequency. Each band is filtered according to where it sits in the
 * spectrum: a band outside the passband is removed from the scene, one fully inside only sees the insertion loss,
 * and one straddling an edge is shaped. Magnitude is a Butterworth band-pass in the narrowband approximation. Phase
 * is linear unless group-delay distortion is set: a parabola (delay rising toward the edges, as sharp multiplexer
 * filters do) and a sinusoidal ripple.
 */
export class BandFilter extends Stage {
    static override params = [
        { name: "kind", level: "basic" as const, label: "Response", type: "enum" as const, default: "bandpass", options: ["bandpass", "lowpass", "highpass", "bandstop"] },
        { name: "centerHz", level: "basic" as const, label: "Center frequency (the cutoff, for a low-pass or high-pass)", type: "number" as const, default: 1.2e9, unit: "Hz", min: 1 },
        { name: "bandwidthHz", level: "basic" as const, label: "3 dB bandwidth (the width of the notch, for a band-stop; not used by a low-pass or high-pass)", type: "number" as const, default: 500e6, unit: "Hz", min: 1 },
        { name: "order", level: "advanced" as const, label: "Order", type: "int" as const, default: 4, min: 1, max: 12 },
        { name: "insertionLossDb", level: "basic" as const, label: "Insertion loss", type: "number" as const, default: 1, unit: "dB", min: 0 },
        { name: "stopbandDb", level: "advanced" as const, label: "Max stopband attenuation", type: "number" as const, default: 80, unit: "dB", min: 1 },
        { name: "taps", level: "advanced" as const, label: "FIR taps", type: "int" as const, default: 255, min: 3, max: 4095 },
        { name: "edgeDelayNs", level: "advanced" as const, label: "Group delay at the band edge (re center)", type: "number" as const, default: 0, unit: "ns", min: 0 },
        { name: "rippleNs", level: "advanced" as const, label: "Group-delay ripple (peak)", type: "number" as const, default: 0, unit: "ns", min: 0 },
        { name: "rippleCycles", level: "advanced" as const, label: "Ripple cycles across the passband", type: "number" as const, default: 3, min: 0.5, max: 50 },
        { name: "physTempK", level: "advanced" as const, label: "Physical temperature (0 = ideal, noiseless loss)", type: "number" as const, default: 290, unit: "K", min: 0 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];

    private shaper = new ResponseShaper();
    private src = new NoiseSource();
    reset() { this.shaper.reset(); this.src.reset(); }

    /** magnitude (linear) at absolute frequency f */
    response(f: number): number {
        const n = this.num("order"), f0 = this.num("centerHz"), af = Math.abs(f);
        let m: number;
        switch (this.params.kind) {
            case "lowpass": m = 1 / Math.sqrt(1 + (af / f0) ** (2 * n)); break;
            case "highpass": m = af === 0 ? 0 : 1 / Math.sqrt(1 + (f0 / af) ** (2 * n)); break;
            case "bandstop": { const d = Math.abs(f - f0); m = d === 0 ? 0 : 1 / Math.sqrt(1 + (this.num("bandwidthHz") / 2 / d) ** (2 * n)); break; }
            default: m = 1 / Math.sqrt(1 + (Math.abs(f - f0) / (this.num("bandwidthHz") / 2)) ** (2 * n));
        }
        return Math.max(m, 10 ** (-this.num("stopbandDb") / 20));
    }

    /** group delay (s) at absolute frequency f, relative to the linear-phase delay */
    groupDelay(f: number): number {
        const half = this.num("bandwidthHz") / 2, x = Math.max(-1.5, Math.min(1.5, (f - this.num("centerHz")) / half));
        return 1e-9 * (this.num("edgeDelayNs") * x * x + this.num("rippleNs") * Math.sin(Math.PI * this.num("rippleCycles") * x));
    }
    /** phase (rad) belonging to `groupDelay`: -2 pi integral of the delay from the center frequency */
    private phaseResponse(): ((f: number) => number) | undefined {
        const edge = this.num("edgeDelayNs") * 1e-9, ripple = this.num("rippleNs") * 1e-9;
        if ((!edge && !ripple) || this.params.kind !== "bandpass") return undefined;
        const half = this.num("bandwidthHz") / 2, k = Math.PI * this.num("rippleCycles"), f0 = this.num("centerHz");
        return (f) => {
            const u = (f - f0) / half, x = Math.max(-1.5, Math.min(1.5, u));
            // beyond +/-1.5 half-bandwidths the delay stays at its value there
            const beyond = (u - x) * (edge * x * x + ripple * Math.sin(k * x));
            return -2 * Math.PI * half * (edge * x ** 3 / 3 + ripple * (1 - Math.cos(k * x)) / k + beyond);
        };
    }
    private feature(): Feature {
        const lowOrHigh = this.params.kind === "lowpass" || this.params.kind === "highpass";
        return { centerHz: this.num("centerHz"), widthHz: lowOrHigh ? this.num("centerHz") / 2 : this.num("bandwidthHz") };
    }
    private version() { return ["kind", "centerHz", "bandwidthHz", "order", "stopbandDb", "edgeDelayNs", "rippleNs", "rippleCycles"].map(k => this.params[k]).join("|"); }

    process1(f: Frame): Frame | null {
        this.shaper.taps = this.num("taps");
        const out = this.shaper.apply(f, (x) => this.response(x), 10 ** (-this.num("stopbandDb") / 20), this.version(), this.phaseResponse(), this.feature());
        if (!out) return null;
        const L = 10 ** (this.num("insertionLossDb") / 10), Tp = this.num("physTempK");
        const real = !out.data.dtype.complex, type = real ? "f32" : "cf32";
        let data = out.data.mul(1 / Math.sqrt(L)).astype(type);
        // a lossy filter is a passive at temperature Tp: output noise = in/L + k Tp B (1 - 1/L)
        if (Tp > 0 && L > 1) {
            const rng = this.src.get(this.num("seed"), bandKey(f.meta));
            const noise = dsp.noise(data.size, thermalDensity(f.meta, Tp * (1 - 1 / L)) * f.meta.Fs, rng, real ? "f64" : "cf64");
            data = data.add(noise.reshape(...data.shape)).astype(type);
        }
        return { data, meta: withMeta(out.meta, { noiseTemp: f.meta.noiseTemp / L + Tp * (1 - 1 / L) }) };
    }

    override psd1(b: PsdBand): PsdBand | null {
        this.shaper.taps = this.num("taps");
        const out = this.shaper.applyPsd(b, (x) => this.response(x), 10 ** (-this.num("stopbandDb") / 20), this.version(), this.phaseResponse(), this.feature());
        if (!out) return null;
        const L = 10 ** (this.num("insertionLossDb") / 10), Tp = this.num("physTempK"), added = Tp > 0 ? Tp * (1 - 1 / L) : 0;
        const meta = withMeta(out.meta, { noiseTemp: b.meta.noiseTemp / L + Tp * (1 - 1 / L) });
        return addNoise(scalePsd(out, 1 / L, meta), thermalDensity(b.meta, added));
    }

    describe(): Description {
        return {
            name: "RF filter",
            summary: "Selects part of the spectrum by absolute frequency (a band-pass, low-pass, high-pass, or a band-stop that rejects a band such as a transmitter's), so mixer products outside the passband disappear from the scene.",
            equations: ["band-pass: |H(f)| = 1 / sqrt(1 + (|f - f0| / (BW/2))^(2n))", "low-pass: 1 / sqrt(1 + (f / fc)^(2n))", "high-pass: 1 / sqrt(1 + (fc / f)^(2n))", "band-stop: 1 / sqrt(1 + ((BW/2) / |f - f0|)^(2n))"],
            references: ["Butterworth responses, narrowband approximation for the band-pass and band-stop"],
        };
    }
}
