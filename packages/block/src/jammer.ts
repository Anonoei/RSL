// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, dt } from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";
import { Source, Stage, Description, ParamSpec } from "./block";
import { Frame, makeMeta, withMeta } from "./meta";
import { PsdBand, PsdScene, emptyBand, combinePsd } from "./psd";
import { bandKey } from "./scene";
import { newSourceId } from "./blocks";

const dbmToWatts = (dbm: number) => 10 ** ((dbm - 30) / 10);

/**
 * An interfering signal for any link, not only a satellite's: a noise jammer (band-limited Gaussian noise), a swept
 * carrier (a tone that sweeps back and forth across a span) or a pulsed carrier (a tone switched on and off). Sum it with
 * a wanted signal, ahead of the receiver it disturbs. `powerDbm` is the power while the jammer is on.
 */
export class Jammer extends Source {
    static override params: ParamSpec[] = [
        { name: "kind", level: "basic" as const, label: "Kind", type: "enum", default: "noise", options: ["noise", "swept", "pulsed"] },
        { name: "Fs", level: "expert" as const, label: "Sample rate", type: "number", default: 1e6, unit: "Hz", min: 1 },
        { name: "fc", level: "basic" as const, label: "Center frequency", type: "number", default: 0, unit: "Hz", min: 0 },
        { name: "offset", level: "basic" as const, label: "Offset from the center frequency", type: "number", default: 0, unit: "Hz" },
        { name: "powerDbm", level: "basic" as const, label: "Power while on", type: "number", default: -30, unit: "dBm" },
        { name: "bandwidthHz", level: "basic" as const, label: "Noise bandwidth", type: "number", default: 100e3, unit: "Hz", min: 1 },
        { name: "spanHz", level: "advanced" as const, label: "Sweep span", type: "number", default: 200e3, unit: "Hz", min: 1 },
        { name: "sweepRateHz", level: "advanced" as const, label: "Sweeps per second", type: "number", default: 50, unit: "Hz", min: 0.001 },
        { name: "pulseRateHz", level: "advanced" as const, label: "Pulses per second", type: "number", default: 100, unit: "Hz", min: 0.001 },
        { name: "duty", level: "basic" as const, label: "Duty (share of each pulse it is on)", type: "number", default: 0.25, min: 0.001, max: 1, step: 0.01 },
        { name: "seed", level: "expert" as const, label: "Seed", type: "int", default: 1, min: 0 },
    ];
    private id = newSourceId();
    private n = 0;
    private phase = 0;
    private rng = new dsp.RNG(1);
    private seeded = -1;
    private fir: dsp.FIR | null = null;
    private built = "";
    private nco = new dsp.NCO();
    reset() { this.n = 0; this.phase = 0; this.seeded = -1; this.fir = null; this.built = ""; this.nco.reset(); }

    generate(n: number): Frame {
        const Fs = this.num("Fs"), P = dbmToWatts(this.num("powerDbm")), kind = String(this.params.kind), out = ndarray._raw(dt.cf32, [n]);
        if (this.seeded !== this.num("seed")) { this.seeded = this.num("seed"); this.rng.seed(this.seeded); }
        if (kind === "noise") {
            const taps = dsp.firwin(255, Math.min(0.999, this.num("bandwidthHz") / Fs)), key = `${this.num("bandwidthHz")}|${Fs}`;
            if (key !== this.built) { this.built = key; this.fir = new dsp.FIR(taps); }
            let e = 0; for (let i = 0; i < taps.size; i++) e += taps.data[i]! ** 2;
            const white = ndarray._raw(dt.cf64, [n]);
            for (let i = 0; i < 2 * n; i++) white.data[i] = this.rng.normal() / Math.SQRT2;
            const shaped = this.fir!.process(white).mul(Math.sqrt(P / e));
            const moved = this.nco.mix(shaped, this.num("offset"), Fs);
            out.data.set(moved.astype("cf32").data as Float32Array);
        } else {
            const span = this.num("spanHz"), sweep = this.num("sweepRateHz"), pulse = this.num("pulseRateHz"), duty = this.num("duty"), a = Math.sqrt(P);
            for (let i = 0; i < n; i++) {
                const t = (this.n + i) / Fs;
                let f = this.num("offset"), on = 1;
                if (kind === "swept") { const u = (t * sweep) % 1; f += span * (u < 0.5 ? 4 * u - 1 : 3 - 4 * u) / 2; }     // a triangle across the span
                else on = ((t * pulse) % 1) < duty ? 1 : 0;
                this.phase += 2 * Math.PI * f / Fs;
                if (this.phase > 1e6) this.phase %= 2 * Math.PI;
                out.data[2 * i] = on * a * Math.cos(this.phase); out.data[2 * i + 1] = on * a * Math.sin(this.phase);
            }
        }
        const meta = makeMeta({ Fs, fc: this.num("fc"), pos: this.n });
        this.n += n;
        return { data: out, meta };
    }

    /** on the spectrum path: the average spectrum. A swept carrier is flat across its span, a pulsed one is its average power at the tone */
    override psd(_in: PsdScene[], bins: number): PsdScene {
        const Fs = this.num("Fs"), P = dbmToWatts(this.num("powerDbm")), kind = String(this.params.kind), b = emptyBand(makeMeta({ Fs, fc: this.num("fc") }), bins);
        const at = (hz: number) => (hz / Fs + 0.5) * bins;
        const spread = (center: number, width: number, power: number) => {       // `power` W spread evenly over the width
            const lo = at(center - width / 2), hi = at(center + width / 2), perBin = power * bins / Fs / Math.max(hi - lo, 1e-9);
            for (let k = 0; k < bins; k++) { const share = Math.max(0, Math.min(k + 1, hi) - Math.max(k, lo)); b.signal[k] = b.signal[k]! + perBin * share; }
        };
        if (kind === "noise") spread(this.num("offset"), this.num("bandwidthHz"), P);
        else if (kind === "swept") { spread(this.num("offset"), this.num("spanHz"), P); b.meta = withMeta(b.meta, { tags: { approx: "a swept carrier is shown as its average spectrum" } }); }
        else { spread(this.num("offset"), Fs / bins, P * this.num("duty")); b.meta = withMeta(b.meta, { tags: { approx: "a pulsed carrier is shown as its average power at the tone" } }); }
        b.sources = [this.id];
        return [b];
    }
    describe(): Description {
        return {
            name: "Jammer",
            summary: "An interfering signal: band-limited noise, a swept carrier or a pulsed carrier. Sum it with the wanted signal ahead of a receiver to see what interference does: noise raises the floor, a swept or pulsed carrier hits for part of the time.",
            equations: ["noise: x = h * w, P = E|x|^2", "swept: f(t) = f0 + (span/2) tri(t R)", "pulsed: x = a e^(j 2 pi f t) on for a share `duty` of each period"],
        };
    }
}

/**
 * Interference added to whatever passes: the same jammer as `Jammer`, generated at the sample rate and center frequency
 * of the signal it joins, so that it can sit anywhere in a chain (ahead of a receiver) without a source of its own.
 */
export class Interference extends Stage {
    static override params: ParamSpec[] = Jammer.params.filter(p => p.name !== "Fs" && p.name !== "fc");
    private jammers = new Map<string, Jammer>();
    reset() { this.jammers.clear(); }
    protected override onParam() { this.jammers?.clear(); }
    private jammerFor(Fs: number, fc: number, key: string): Jammer {
        let j = this.jammers.get(key);
        if (!j) {
            j = new Jammer({ ...(this.params as Record<string, number | boolean | string>), Fs, fc });
            this.jammers.set(key, j);
        }
        return j;
    }
    process1(f: Frame): Frame {
        const n = f.data.size, j = this.jammerFor(f.meta.Fs, f.meta.fc, bandKey(f.meta)).generate(n);
        const x = f.data.astype("cf32"), y = ndarray._raw(dt.cf32, [n]);
        for (let i = 0; i < 2 * n; i++) y.data[i] = x.data[i]! + j.data.data[i]!;
        return { data: y, meta: f.meta };
    }
    override psd1(b: PsdBand): PsdBand {
        const j = new Jammer({ ...(this.params as Record<string, number | boolean | string>), Fs: b.meta.Fs, fc: b.meta.fc }).psd([], b.signal.length)[0]!;
        j.meta = withMeta(b.meta, { tags: { ...b.meta.tags, ...j.meta.tags } });
        return combinePsd([b, j])[0]!;
    }
    describe(): Description {
        return {
            name: "Interference",
            summary: "Adds a jammer to the signal passing through: band-limited noise, a swept carrier or a pulsed carrier, at the signal's own sample rate and center frequency. Put it ahead of a receiver to see what interference does.",
            equations: ["y = x + j(t)", "noise: band-limited Gaussian; swept: tone sweeping its span; pulsed: tone on for a share of each period"],
        };
    }
}
