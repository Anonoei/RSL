// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Domain, ParamSpec, PsdBand, scalePsd, shiftPsd, addNoise, firPower, withMeta } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import { Output } from "./util";

/**
 * What a link does to a modulated signal, in one block and in symbol-based units: an echo, a sample-clock offset,
 * carrier frequency and phase offsets, periodic dropouts and white noise at a set Es/N0. Use the @rsl/rf blocks instead
 * for a physical chain.
 */
export class Impairments extends Stage {
    static override accepts: Domain[] = ["baseband"];
    static override params: ParamSpec[] = [
        { name: "noise", level: "basic" as const, label: "Add noise", type: "bool", default: true },
        { name: "esn0Db", level: "basic" as const, label: "Es/N0", type: "number", default: 20, unit: "dB", min: -10, max: 80 },
        // "signal": Es/N0 of what arrives, whatever its level; "level": of a signal at `refDbm`, so a weaker one is noisier
        { name: "noiseRef", level: "advanced" as const, label: "Es/N0 refers to", type: "enum", default: "signal", options: ["signal", "level"] },
        { name: "refDbm", level: "advanced" as const, label: "Reference level", type: "number", default: 30, unit: "dBm" },
        { name: "freqOffset", level: "basic" as const, label: "Carrier offset / symbol rate", type: "number", default: 0, min: -0.5, max: 0.5, step: 0.001 },
        { name: "phaseDeg", level: "basic" as const, label: "Carrier phase", type: "number", default: 0, unit: "deg", min: -180, max: 180 },
        { name: "clockPpm", level: "advanced" as const, label: "Sample clock offset", type: "number", default: 0, unit: "ppm", min: -5000, max: 5000 },
        { name: "echoDb", level: "advanced" as const, label: "Echo level (-60 = off)", type: "number", default: -60, unit: "dB", min: -60, max: 0 },
        { name: "echoSymbols", level: "advanced" as const, label: "Echo delay", type: "number", default: 1, unit: "symbols", min: 0, max: 16 },
        { name: "echoPhaseDeg", level: "advanced" as const, label: "Echo phase", type: "number", default: 90, unit: "deg", min: -180, max: 180 },
        { name: "burstSymbols", level: "advanced" as const, label: "Dropout length (0 = off)", type: "int", default: 0, unit: "symbols", min: 0, max: 100000 },
        { name: "burstPeriod", level: "advanced" as const, label: "Dropout every", type: "int", default: 4000, unit: "symbols", min: 100, max: 10000000 },
        { name: "seed", level: "expert" as const, label: "Seed", type: "int", default: 7, min: 0 },
    ];
    private rng = new dsp.RNG(7);
    private seeded = -1;
    private echo: dsp.FIR | null = null;
    private echoKey = "";
    private clock: dsp.FarrowResampler | null = null;
    private nco = new dsp.NCO();
    private out = new Output();
    reset() { this.seeded = -1; this.echo = null; this.echoKey = ""; this.clock = null; this.nco.reset(); this.out.reset(); }

    process1(f: Frame) {
        const m = f.meta, sps = m.sps ?? 1, rate = m.symbolRate ?? m.Fs;
        if (this.seeded !== this.num("seed")) { this.seeded = this.num("seed"); this.rng.seed(this.seeded); }
        let x = f.data.astype("cf64");
        const echoDb = this.num("echoDb"), delay = Math.round(this.num("echoSymbols") * sps), ep = this.num("echoPhaseDeg") * Math.PI / 180;
        const key = echoDb > -60 ? `${echoDb}|${delay}|${ep}` : "";
        if (key !== this.echoKey) {
            this.echoKey = key; this.echo = null;
            if (key) {
                const h = ndarray._raw(dt.cf64, [delay + 1]), a = 10 ** (echoDb / 20);
                h.data[0] = 1; h.data[2 * delay] = h.data[2 * delay]! + a * Math.cos(ep); h.data[2 * delay + 1] = a * Math.sin(ep);
                this.echo = new dsp.FIR(h);
            }
        }
        if (this.echo) x = this.echo.process(x);
        const ppm = this.num("clockPpm");
        if (ppm !== 0 || this.clock) {
            this.clock ??= new dsp.FarrowResampler(1);
            this.clock.step = 1 + ppm * 1e-6;
            x = this.clock.process(x);
        }
        // with no frequency offset the carrier phase is exactly the one set, whatever offset ran before
        if (!this.num("freqOffset")) this.nco.reset();
        const n = x.size, y = this.nco.mix(x, this.num("freqOffset") * rate, m.Fs).astype("cf64").data;
        const ph = this.num("phaseDeg") * Math.PI / 180, c = Math.cos(ph), s = Math.sin(ph);
        const burst = this.num("burstSymbols") * sps, period = this.num("burstPeriod") * sps;
        const P = this.params.noiseRef === "level" ? 10 ** ((this.num("refDbm") - 30) / 10)
            : (m.tags.nominalPowerW as number | undefined) ?? 1;
        const sigma = this.params.noise ? Math.sqrt(P * (m.Fs / rate) / 10 ** (this.num("esn0Db") / 10) / 2) : 0;
        for (let i = 0; i < n; i++) {
            let re = y[2 * i]! * c - y[2 * i + 1]! * s, im = y[2 * i]! * s + y[2 * i + 1]! * c;
            // dropouts sit at the end of each period
            if (burst > 0 && (this.out.pos + i) % period >= period - burst) { re = 0; im = 0; }
            if (sigma > 0) { re += sigma * this.rng.normal(); im += sigma * this.rng.normal(); }
            y[2 * i] = re; y[2 * i + 1] = im;
        }
        return this.out.complex(y, m, "baseband", m.Fs);
    }
    /** the same impairments on the spectrum: the echo's response, the carrier offset and the noise; dropouts as a loss of average power */
    override psd1(b: PsdBand): PsdBand {
        const m = b.meta, sps = m.sps ?? 1, rate = m.symbolRate ?? m.Fs, bins = b.signal.length;
        let x = b;
        const echoDb = this.num("echoDb");
        if (echoDb > -60) {
            const delay = Math.round(this.num("echoSymbols") * sps), ep = this.num("echoPhaseDeg") * Math.PI / 180, a = 10 ** (echoDb / 20);
            const re = new Float64Array(delay + 1), im = new Float64Array(delay + 1);
            re[0] = 1; re[delay] = re[delay]! + a * Math.cos(ep); im[delay] = a * Math.sin(ep);
            x = scalePsd(x, firPower(re, im, bins));
        }
        if (this.num("freqOffset")) x = shiftPsd(x, this.num("freqOffset") * rate);
        const burst = this.num("burstSymbols"), period = this.num("burstPeriod");
        if (burst > 0) x = scalePsd(x, 1 - Math.min(1, burst / period), withMeta(x.meta, { tags: { ...x.meta.tags, approx: "dropouts are shown as a loss of average power" } }));
        const P = this.params.noiseRef === "level" ? 10 ** ((this.num("refDbm") - 30) / 10) : (m.tags.nominalPowerW as number | undefined) ?? 1;
        // both rails together carry P (Fs / Rs) / (Es/N0) across the window of width Fs
        return this.params.noise ? addNoise(x, P / rate / 10 ** (this.num("esn0Db") / 10)) : x;
    }
    describe(): Description {
        return {
            name: "Channel impairments",
            summary: "Echo, clock offset, carrier offset, dropouts and white noise, so each receiver stage has something to correct.",
            equations: ["y(t) = [x(t) + g x(t - tau)] exp(j(2 pi df t + phi)) + n(t)", "noise power in Fs = P (Fs / Rs) / (Es/N0), P: the signal's level or the reference level"],
        };
    }
}
