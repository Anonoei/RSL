// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * The station frequency reference (a 10 MHz source, usually disciplined by GPS) and the equipment that locks to it.
 * Every frequency in a locked unit is as accurate as the reference; a unit that has none runs on its own oscillator,
 * or shuts its output off. All the error figures here are illustrative: see docs/REFERENCES.md, "Frequency reference".
 */
import * as dsp from "@rsl/dsp";
import { ndarray } from "@rsl/ndarray";
import { Stage, Description, ParamSpec, Params, checkParam } from "./block";
import { Frame, Domain, withMeta } from "./meta";
import { bandKey } from "./scene";
import { PsdBand, scalePsd, shiftPsd } from "./psd";
import { Oscillator, OscillatorSpec, oscillatorParams, oscillatorSpec, phaseNoisePsd, errorNow, OscillatorError, NEGLIGIBLE_PPM } from "./oscillator";
import { NoiseSource } from "./noise";
import { iqImpair, iqImpairPsd } from "./iq";

/** fractional frequency error of a GPS-locked source, ppm */
export const GPS_LOCKED_PPM = 1e-6;
/** error on entering holdover, and how fast the oscillator ages away from it, ppm and ppm per day */
export const HOLDOVER_PPM = 1e-5, HOLDOVER_PPM_PER_DAY = 5e-4;
/** a good oven oscillator that has never been disciplined, ppm */
export const OCXO_PPM = 0.05;

export type StationState = "gps-locked" | "holdover" | "free-running" | "none";

/**
 * What a unit asks of whatever gives it a 10 MHz reference: the shared station source, or the end of a wire from a
 * reference source through its distribution. `levelDbm` is the level that reaches the unit, where it is known.
 */
export interface StationLike {
    status(): { state: StationState; ppm: number; levelDbm?: number };
}
/** a reference that is not there */
export const NO_REFERENCE: StationLike = { status: () => ({ state: "none", ppm: 0 }) };

/** the source that feeds the station's 10 MHz distribution. Its settings may change while a graph runs. */
export class ReferenceStation {
    static params: ParamSpec[] = [
        { name: "source", level: "basic" as const, label: "10 MHz source", type: "enum", default: "gpsdo", options: ["gpsdo", "ocxo", "off"] },
        { name: "gpsAntenna", level: "advanced" as const, label: "GPS antenna connected", type: "bool", default: true },
        { name: "holdoverHours", level: "advanced" as const, label: "Time in holdover", type: "number", default: 24, unit: "h", min: 0, max: 8760 },
    ];
    readonly params: Params = {};
    /** counts the changes, so that blocks know when to rebuild what depends on the reference */
    version = 0;
    constructor(params: Params = {}) {
        for (const s of ReferenceStation.params) this.params[s.name] = s.default;
        for (const [k, v] of Object.entries(params)) this.set(k, v);
    }
    set(name: string, value: number | boolean | string): this {
        const spec = ReferenceStation.params.find(s => s.name === name);
        if (!spec) throw new Error(`ReferenceStation: unknown parameter '${name}'`);
        checkParam(spec, value);
        this.params[name] = value; this.version++;
        return this;
    }
    status(): { state: StationState; ppm: number } {
        const p = this.params;
        if (p.source === "off") return { state: "none", ppm: 0 };
        if (p.source === "ocxo") return { state: "free-running", ppm: OCXO_PPM };
        if (p.gpsAntenna) return { state: "gps-locked", ppm: GPS_LOCKED_PPM };
        return { state: "holdover", ppm: HOLDOVER_PPM + HOLDOVER_PPM_PER_DAY * (p.holdoverHours as number) / 24 };
    }
}

/**
 * internal: the unit does not use an external reference. locked, holdover, free-running: it follows the station source
 * in that state. no-reference: it needs one, has none and runs on its own oscillator. muted: the same, output off.
 */
export type UnitState = "internal" | "locked" | "holdover" | "free-running" | "no-reference" | "muted";
export interface UnitReference { state: UnitState; ppm: number; muted: boolean }

export interface UnitSettings {
    /** the lowest level, dBm, at which the unit can lock to a reference whose level is known */
    minLevelDbm?: number;
    /** "external": the 10 MHz input is connected; "unconnected": needed but missing; "internal": not used */
    reference: string;
    /** the unit's own oscillator error when it has to run without a reference, ppm */
    freeRunPpm: number;
    /** "free-run" or "mute" */
    onLoss: string;
}

/** the rule every unit follows. Without a `station`, a connected reference is taken to be perfect. */
export function unitReference(station: StationLike | undefined, unit: UnitSettings): UnitReference {
    if (unit.reference === "internal") return { state: "internal", ppm: 0, muted: false };
    let source = station?.status();
    // too weak to lock to: the same as none
    if (source && source.levelDbm !== undefined && unit.minLevelDbm !== undefined && source.levelDbm < unit.minLevelDbm) source = { state: "none", ppm: 0 };
    if (unit.reference === "external" && source?.state !== "none") {
        if (!source) return { state: "locked", ppm: 0, muted: false };
        return { state: source.state === "gps-locked" ? "locked" : source.state as "holdover" | "free-running", ppm: source.ppm, muted: false };
    }
    return unit.onLoss === "mute" ? { state: "muted", ppm: 0, muted: true } : { state: "no-reference", ppm: unit.freeRunPpm, muted: false };
}

const unitParams = (freeRunPpm: number, onLoss: "free-run" | "mute", oscillatorHz: number): ParamSpec[] => [
    { name: "oscillatorHz", level: "advanced" as const, label: "Synthesizer frequency", type: "number", default: oscillatorHz, unit: "Hz", min: 0 },
    { name: "reference", level: "basic" as const, label: "10 MHz reference", type: "enum", default: "external", options: ["external", "unconnected"] },
    { name: "freeRunPpm", level: "advanced" as const, label: "Error without a reference", type: "number", default: freeRunPpm, unit: "ppm", min: -100, max: 100 },
    { name: "onLoss", level: "advanced" as const, label: "Without a reference", type: "enum", default: onLoss, options: ["free-run", "mute"] },
    { name: "minLevelDbm", level: "advanced" as const, label: "Lowest 10 MHz level it locks to (a wired reference)", type: "number", default: -5, unit: "dBm" },
    ...oscillatorParams({ phaseNoise: false }),
    { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int", default: 0, min: 0 },
];
const IQ: ParamSpec[] = [
    { name: "iqGainDb", level: "advanced" as const, label: "I/Q gain imbalance", type: "number", default: 0, unit: "dB" },
    { name: "iqPhaseDeg", level: "advanced" as const, label: "I/Q phase imbalance", type: "number", default: 0, unit: "deg" },
];
const offset = (name: string, label: string): ParamSpec => ({ name, level: "advanced", label, type: "number", default: -200, unit: "dBm", min: -200 });
const wattsFrom = (dbm: number) => (dbm > -200 ? 10 ** ((dbm - 30) / 10) : 0);
const CLOCK: ParamSpec = { name: "clock", level: "advanced" as const, label: "Sample clock follows the reference", type: "bool", default: true };

/**
 * What a piece of equipment's reference and synthesizer do to the signal passing through it: the synthesizer is an
 * `Oscillator`, whose error, drift, phase noise and spurs move the carrier; its static error also stretches the symbols
 * through the sample clock; and a muted unit puts out nothing. A modulator and a demodulator have an I/Q path too.
 */
export abstract class ReferencedUnit extends Stage {
    static override accepts: Domain[] = ["baseband"];
    /** +1 where an oscillator error adds to the carrier frequency (transmit side), -1 where it subtracts */
    protected abstract readonly sense: 1 | -1;
    /** tells apart the oscillators of different kinds of unit that were given the same seed */
    protected abstract readonly kind: number;
    /** the station's reference; left unset, a connected unit is error free */
    station?: StationLike;
    /** one view of the synthesizer for each band: the same seed, so all of them see the same oscillator */
    private oscillators = new Map<string, Oscillator>();
    private clocks = new Map<string, { resampler: dsp.FarrowResampler; pos: number }>();
    private source = new NoiseSource();
    private seed: number | null = null;
    reset() { this.oscillators?.clear(); this.clocks?.clear(); this.source?.reset(); this.seed = null; }
    // (also runs from the base constructor, before the fields exist)
    protected override onParam(name: string) { if (name === "seed") this.reset(); }

    private spec(r: UnitReference): OscillatorSpec {
        if (this.seed === null) {
            const set = this.num("seed");
            this.seed = set ? (set ^ (this.kind << 16)) >>> 0 : this.source.get(0).nextU32();
        }
        return oscillatorSpec(this.params, this.num("oscillatorHz"), { ref: r, seed: this.seed });
    }

    status(): UnitReference & { offsetHz: number; clockPpm: number } {
        const r = unitReference(this.station, this.params as unknown as UnitSettings);
        const ppm = this.num("ppm") + (Math.abs(r.ppm) < NEGLIGIBLE_PPM ? 0 : r.ppm);
        return { ...r, offsetHz: this.sense * this.num("oscillatorHz") * ppm * 1e-6, clockPpm: this.params.clock ? this.sense * ppm : 0 };
    }

    /** how far off the synthesizer is now; nothing while the unit is muted */
    oscillatorError(): OscillatorError | null {
        const status = this.status();
        return status.muted ? null : errorNow(this.spec(status), this.oscillators.values().next().value);
    }

    /** the I/Q flaws of the unit, where it has an I/Q path: imbalance and a constant offset (W) */
    protected iq(): { gainDb: number; phaseDeg: number; offsetW: number } { return { gainDb: 0, phaseDeg: 0, offsetW: 0 }; }

    process1(f: Frame): Frame | null {
        const status = this.status(), { muted, clockPpm } = status, key = bandKey(f.meta);
        let data: ndarray = f.data, meta = f.meta;
        let clock = this.clocks.get(key);
        // once it has run, the resampler stays in the path, so that the samples do not jump when the error goes
        if (clockPpm !== 0 || clock) {
            if (!clock) { clock = { resampler: new dsp.FarrowResampler(1), pos: meta.pos }; this.clocks.set(key, clock); }
            // a fast transmit clock reads its symbols sooner; a fast receive clock takes its samples closer together
            clock.resampler.step = this.sense > 0 ? 1 + clockPpm * 1e-6 : 1 / (1 - clockPpm * 1e-6);
            data = clock.resampler.process(data.astype("cf64"));
            meta = withMeta(meta, { pos: clock.pos });
            clock.pos += data.size;
        }
        const { gainDb, phaseDeg, offsetW } = this.iq(), flawed = gainDb !== 0 || phaseDeg !== 0 || offsetW > 0;
        const impair = (x: ndarray) => (flawed ? iqImpair(x.astype("cf64"), gainDb, phaseDeg, [Math.sqrt(offsetW), 0]) : x);
        // a modulator's flaws happen before its up-conversion, a demodulator's after its down-conversion
        if (this.sense > 0) data = impair(data);
        const spec = this.spec(status);
        let osc = this.oscillators.get(key);
        // likewise the oscillator stays once it has run, holding the phase it reached
        if (osc || spec.ppm !== 0 || spec.driftPpmPerS !== 0 || spec.mask || spec.spurs.length) {
            if (osc) osc.retune(spec);
            else this.oscillators.set(key, osc = new Oscillator(spec, meta.Fs));
            const n = data.size, phi = osc.noise(n), error = osc.error(n), s = this.sense * (meta.inverted ? -1 : 1);
            const y = data.astype("cf64").copy();
            for (let i = 0; i < n; i++) {
                const a = s * (phi[i]! + error[i]!), c = Math.cos(a), sn = Math.sin(a), re = y.data[2 * i]!, im = y.data[2 * i + 1]!;
                y.data[2 * i] = re * c - im * sn; y.data[2 * i + 1] = re * sn + im * c;
            }
            data = y;
        }
        if (this.sense < 0) data = impair(data);
        if (muted) data = data.mul(0);
        return { data, meta };
    }
    /** the clock error is too small to show in a spectrum, and drift is left out */
    override psd1(b: PsdBand): PsdBand {
        const status = this.status(), { muted, offsetHz } = status;
        if (muted) return scalePsd(b, 0);
        const { gainDb, phaseDeg, offsetW } = this.iq(), spec = this.spec(status);
        let x = this.sense > 0 ? iqImpairPsd(b, gainDb, phaseDeg, offsetW) : b;
        if (spec.mask || spec.spurs.length) x = phaseNoisePsd(x, new Oscillator(spec, b.meta.Fs).density(b.signal.length));
        x = shiftPsd(x, b.meta.inverted ? -offsetHz : offsetHz);
        if (this.sense < 0) x = iqImpairPsd(x, gainDb, phaseDeg, offsetW);
        if (spec.driftPpmPerS !== 0) x = { ...x, meta: withMeta(x.meta, { tags: { ...x.meta.tags, approx: "oscillator drift is not shown in a spectrum" } }) };
        return x;
    }
}

const EQUATIONS = ["df = +/- f_synth e 1e-6", "e = station error when locked, own oscillator error without a reference (ppm)"];

/** the reference input of a satellite modulator: its L-band synthesizer and symbol clock */
export class ModulatorReference extends ReferencedUnit {
    static override params: ParamSpec[] = [...unitParams(2, "free-run", 1.2e9), CLOCK, ...IQ, offset("loLeakDbm", "Carrier leak (-200 = none)")];
    protected readonly sense = 1;
    protected readonly kind = 1;
    protected override iq() { return { gainDb: this.num("iqGainDb"), phaseDeg: this.num("iqPhaseDeg"), offsetW: wattsFrom(this.num("loLeakDbm")) }; }
    describe(): Description {
        return { name: "Modulator reference", equations: EQUATIONS,
            summary: "The modulator makes its carrier and symbol clock from the station's 10 MHz. Without it, its own oscillator moves the carrier and changes the symbol rate." };
    }
}

/** the reference input of a demodulator */
export class DemodulatorReference extends ReferencedUnit {
    static override params: ParamSpec[] = [...unitParams(2, "free-run", 1.2e9), CLOCK, ...IQ, offset("dcDbm", "DC offset (-200 = none)")];
    protected readonly sense = -1;
    protected readonly kind = 2;
    protected override iq() { return { gainDb: this.num("iqGainDb"), phaseDeg: this.num("iqPhaseDeg"), offsetW: wattsFrom(this.num("dcDbm")) }; }
    describe(): Description {
        return { name: "Demodulator reference", equations: EQUATIONS,
            summary: "The demodulator tunes and samples with clocks made from the station's 10 MHz. Without it, the signal appears off frequency and off rate, and the synchronizers have to find it." };
    }
}

/** the reference input of a block up-converter. Most need the 10 MHz to transmit at all. */
export class BucReference extends ReferencedUnit {
    static override params: ParamSpec[] = [...unitParams(2, "mute", 12.8e9), { ...CLOCK, default: false }];
    protected readonly sense = 1;
    protected readonly kind = 3;
    describe(): Description {
        return { name: "Up-converter reference", equations: EQUATIONS,
            summary: "A block up-converter locks its local oscillator to the 10 MHz. Without the reference it mutes, so that it cannot transmit off frequency." };
    }
}

/** the reference input of a low-noise block down-converter */
export class LnbReference extends ReferencedUnit {
    static override params: ParamSpec[] = [...unitParams(50, "free-run", 10.75e9), { ...CLOCK, default: false }];
    protected readonly sense = -1;
    protected readonly kind = 4;
    describe(): Description {
        return { name: "LNB reference", equations: EQUATIONS,
            summary: "A referenced LNB holds its local oscillator on the 10 MHz. Without it, the oscillator wanders by hundreds of kilohertz, and everything received moves with it." };
    }
}
