// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Measuring instruments that sit in the signal path and leave the signal as it is. Each keeps a reading, which is what a
 * real instrument would show: with its own limits (a sensor's floor and accuracy, a counter's timebase and resolution),
 * so a class sees the difference between what the signal is and what an instrument says it is.
 */
import { Stage, Description, Frame, ParamSpec, PsdBand, bandKey } from "@rsl/block";
import * as dsp from "@rsl/dsp";

export type Reading = [label: string, text: string, key: string];

/** mean of |x|^2 over a frame, W */
function meanPower(f: Frame): number {
    const d = f.data.data, n = f.data.size;
    let s = 0;
    for (let i = 0; i < d.length; i++) s += d[i]! * d[i]!;
    return n ? s / n : 0;
}

/**
 * Power meter: the power of everything that passes, averaged over `averageMs`, as a sensor reads it: it cannot read below
 * its floor (the floor's noise adds to the signal), and it is out by its accuracy, by a fixed amount for this unit.
 */
export class PowerMeter extends Stage {
    static override params: ParamSpec[] = [
        { name: "floorDbm", level: "advanced" as const, label: "Lowest power it can read", type: "number", default: -60, unit: "dBm" },
        { name: "accuracyDb", level: "advanced" as const, label: "Accuracy (this unit is out by up to this much)", type: "number", default: 0.2, unit: "dB", min: 0 },
        { name: "averageMs", level: "advanced" as const, label: "Averaging time", type: "number", default: 100, unit: "ms", min: 0.001 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int", default: 0, min: 0 },
    ];
    /** the latest power of each band, W, and the running average of their sum */
    private bands = new Map<string, number>();
    private average: number | null = null;
    private simulated = 0;
    reset() { this.bands.clear(); this.average = null; this.simulated = 0; }
    /** this unit's error, dB, from the seed (the same every time) */
    private errorDb(): number { return (new dsp.RNG(this.num("seed") || 1).uniform() * 2 - 1) * this.num("accuracyDb"); }
    process1(f: Frame): Frame {
        this.bands.set(bandKey(f.meta), meanPower(f));
        let total = 0;
        for (const w of this.bands.values()) total += w;
        const dt = f.data.size / f.meta.Fs, a = 1 - Math.exp(-dt / (this.num("averageMs") * 1e-3));
        this.average = this.average === null ? total : this.average + a * (total - this.average);
        this.simulated += dt;
        return f;
    }
    override psd1(b: PsdBand): PsdBand { return b; }
    /** what the meter shows, dBm, or null before it has seen anything */
    get dbm(): number | null {
        if (this.average === null) return null;
        const floor = 10 ** (this.num("floorDbm") / 10 - 3);
        return 10 * Math.log10(this.average + floor) + 30 + this.errorDb();
    }
    get belowFloor(): boolean { return this.average !== null && this.average < 10 ** (this.num("floorDbm") / 10 - 3) / 2; }
    readings(): Reading[] {
        const v = this.dbm;
        return [["Meter reading", v === null ? "-" : `${v.toFixed(2)} dBm${this.belowFloor ? " (at its floor)" : ""}`, "meterDbm"]];
    }
    describe(): Description {
        return { name: "Power meter", summary: "Reads the power passing through it. A real sensor has a floor below which it reads only its own noise, and an error that is not zero; neither shows in the signal itself.",
            equations: ["P_shown = <|x|^2> + P_floor, within the accuracy"] };
    }
}

/**
 * Frequency counter: the mean frequency of the strongest band passing, to the resolution of its gate time, on its own
 * timebase, which is out by `timebasePpm`.
 */
export class FrequencyCounter extends Stage {
    static override params: ParamSpec[] = [
        { name: "gateS", level: "advanced" as const, label: "Gate time (resolution is about 1 / gate time)", type: "number", default: 1, unit: "s", min: 1e-6 },
        { name: "timebasePpm", level: "expert" as const, label: "Timebase error", type: "number", default: 0, unit: "ppm" },
    ];
    private latest: { fc: number; offsetHz: number; power: number } | null = null;
    reset() { this.latest = null; }
    process1(f: Frame): Frame {
        if (!f.data.dtype.complex) return f;           // (a real-valued signal has no single frequency to count here)
        const d = f.data.data, n = f.data.size, power = meanPower(f);
        // the mean frequency is the angle of the lag-one correlation: it follows a lone carrier exactly, and a modulated one by its centre
        let re = 0, im = 0;
        for (let i = 1; i < n; i++) {
            const ar = d[2 * i]!, ai = d[2 * i + 1]!, br = d[2 * i - 2]!, bi = d[2 * i - 1]!;
            re += ar * br + ai * bi; im += ai * br - ar * bi;
        }
        const offsetHz = Math.atan2(im, re) / (2 * Math.PI) * f.meta.Fs;
        if (!this.latest || power >= this.latest.power || this.latest.fc === f.meta.fc) this.latest = { fc: f.meta.fc, offsetHz, power };
        return f;
    }
    override psd1(b: PsdBand): PsdBand { return b; }
    /** what the counter shows, Hz */
    get hz(): number | null {
        if (!this.latest) return null;
        const f = (this.latest.fc + this.latest.offsetHz) * (1 + this.num("timebasePpm") * 1e-6), step = 1 / this.num("gateS");
        return Math.round(f / step) * step;
    }
    readings(): Reading[] {
        const v = this.hz;
        return [["Counted frequency", v === null ? "-" : `${(v / 1e6).toFixed(Math.max(0, Math.min(9, Math.ceil(Math.log10(this.num("gateS"))) + 6 + 1)))} MHz`, "counted"]];
    }
    describe(): Description {
        return { name: "Frequency counter", summary: "Counts the frequency of the signal on its own timebase. A counter's reading is only as good as its timebase and its gate time: a reading is never better than the reference it counts against.",
            equations: ["f_shown = round(f (1 + e) / (1/T_gate)) / T_gate"] };
    }
}
