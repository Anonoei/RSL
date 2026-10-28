// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Scene, ParamSpec, withMeta, bandKey, PsdBand, scalePsd } from "@rsl/block";
import { fromDb } from "../core/util";

/**
 * Rain attenuation at frequency `f2Hz` from the attenuation measured at `f1Hz`, on the same path
 * (ITU-R P.618 long-term frequency scaling, stated valid for 7 to 55 GHz).
 */
export function scaleRainAttenuation(a1Db: number, f1Hz: number, f2Hz: number): number {
    if (!(a1Db > 0)) return 0;
    const phi = (f: number) => { const g = f / 1e9; return g * g / (1 + 1e-4 * g * g); };
    const p1 = phi(f1Hz), p2 = phi(f2Hz), H = 1.12e-3 * Math.sqrt(p2 / p1) * (p1 * a1Db) ** 0.55;
    return a1Db * (p2 / p1) ** (1 - H);
}

/**
 * Open-loop uplink power control: raises the transmit level to offset the uplink fade estimated from a fade measured
 * on the downlink (a satellite beacon). The measurement is supplied by `measure`, in dB at `measureHz`.
 */
export class UplinkPowerControl extends Stage {
    static override params: ParamSpec[] = [
        { name: "enabled", level: "basic" as const, label: "Enabled", type: "bool", default: true },
        { name: "measureHz", level: "advanced" as const, label: "Beacon frequency", type: "number", default: 11.7e9, unit: "Hz", min: 1e9 },
        { name: "uplinkHz", level: "advanced" as const, label: "Uplink frequency", type: "number", default: 14.25e9, unit: "Hz", min: 1e9 },
        { name: "rangeDb", level: "advanced" as const, label: "Control range", type: "number", default: 10, unit: "dB", min: 0 },
        { name: "rateDbPerS", level: "advanced" as const, label: "Slew rate", type: "number", default: 1, unit: "dB/s", min: 0 },
        { name: "errorDb", level: "advanced" as const, label: "Beacon measurement error", type: "number", default: 0, unit: "dB" },
    ];
    private now = 0;
    /** the ramp of each band: every band covers the same time, so each slews on its own copy of it */
    private ramps = new Map<string, number>();
    /** where the loop stood when the chunk began */
    private start = 0;
    constructor(public measure: () => number, params: Record<string, number | boolean | string> = {}) { super(params); }
    reset() { this.now = 0; this.start = 0; this.ramps?.clear(); }
    /** the correction the loop is heading for, dB */
    targetDb(): number {
        if (!this.params.enabled) return 0;
        const seen = Math.max(0, this.measure() + this.num("errorDb"));
        return Math.min(this.num("rangeDb"), scaleRainAttenuation(seen, this.num("measureHz"), this.num("uplinkHz")));
    }
    /** the correction applied at the end of the last chunk, dB */
    get correctionDb() { return this.now; }
    override process(inputs: Scene[]): Scene { this.start = this.now; return super.process(inputs); }
    process1(f: Frame): Frame {
        const target = this.targetDb(), step = this.num("rateDbPerS") / f.meta.Fs, y = f.data.copy(), c = f.data.dtype.ncomp;
        const key = bandKey(f.meta);
        // a band seen for the first time (a retune) takes over where the loop is
        let now = this.ramps.get(key) ?? this.start;
        for (let i = 0; i < f.data.size; i++) {
            now += Math.max(-step, Math.min(step, target - now));
            const g = 10 ** (now / 20);
            for (let k = 0; k < c; k++) y.data[i * c + k] = y.data[i * c + k]! * g;
        }
        this.ramps.delete(key); this.ramps.set(key, now);
        if (this.ramps.size > 64) this.ramps.delete(this.ramps.keys().next().value!);
        this.now = now;
        return { data: y, meta: withMeta(f.meta, { noiseTemp: f.meta.noiseTemp * fromDb(now) }) };
    }
    /** the settled loop */
    override psd1(b: PsdBand): PsdBand {
        const g = fromDb(this.targetDb());
        return scalePsd(b, g, withMeta(b.meta, { noiseTemp: b.meta.noiseTemp * g }));
    }
    describe(): Description {
        return {
            name: "Uplink power control",
            summary: "Turns the transmitter up when it rains, so the satellite keeps receiving the same level. It cannot exceed its range or the amplifier's headroom, and it inherits any error in the downlink measurement.",
            equations: ["A_up = A_dn (phi_up / phi_dn)^(1 - H),  phi = f^2 / (1 + 1e-4 f^2),  H = 1.12e-3 (phi_up/phi_dn)^0.5 (phi_dn A_dn)^0.55"],
            references: ["ITU-R P.618, frequency scaling of rain attenuation"],
        };
    }
}

/**
 * Open-loop transmit power control for any link: raises the transmit level by the fade a link is expected to have at its
 * own frequency, estimated from a fade measured at another frequency on the same path (a beacon, a reference tone). The
 * measured fade is a setting here, so a class can change it as the weather would.
 */
export class PowerControl extends UplinkPowerControl {
    static override params: ParamSpec[] = [
        ...UplinkPowerControl.params.map(p => p.name === "measureHz" ? { ...p, label: "Reference frequency (where the fade is measured)" }
            : p.name === "uplinkHz" ? { ...p, label: "Controlled link frequency" } : p),
        { name: "fadeDb", level: "advanced" as const, label: "Fade measured at the reference frequency", type: "number", default: 0, unit: "dB", min: 0 },
    ];
    constructor(params: Record<string, number | boolean | string> = {}) {
        let self!: PowerControl;
        super(() => self.num("fadeDb"), params);
        self = this;
    }
}
