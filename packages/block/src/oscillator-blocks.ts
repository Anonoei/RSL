// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Oscillators as parts of their own: a local oscillator, a clock generator and a PLL. They take no part in the signal
 * graph. Wired to the oscillator input of a converter, mixer or data converter, one replaces that unit's built-in
 * oscillator; the units ask it for an `OscillatorSpec` at the frequency they use it at.
 */
import { Block, Description, ParamSpec } from "./block";
import { NoiseSource } from "./noise";
import { OscillatorSpec, OscillatorError, oscillatorParams, oscillatorSpec } from "./oscillator";
import { PhaseNoiseMask, lockedMask } from "./phasenoise";

/** whatever can drive the oscillator input of a unit, or the reference input of a PLL */
export interface OscillatorSource {
    /** the frequency it runs at, Hz */
    readonly frequencyHz: number;
    /** the oscillator as it is now, for a unit that needs it at `forHz` (noise and spurs scale with the ratio) */
    spec(forHz: number): OscillatorSpec;
}

/** the same oscillator seen at another frequency: noise and spurs scale as 20 log10 of the ratio, the error does not */
export function scaledSpec(spec: OscillatorSpec, forHz: number): OscillatorSpec {
    if (forHz === spec.frequencyHz || !(spec.frequencyHz > 0) || !(forHz > 0)) return spec;
    const db = 20 * Math.log10(forHz / spec.frequencyHz);
    return {
        ...spec, frequencyHz: forHz,
        mask: spec.mask && spec.mask.map(([f, l]) => [f, l + db] as [number, number]),
        spurs: spec.spurs.map(s => ({ ...s, dbc: s.dbc + db })),
    };
}

const TYPES = { phaseNoise: false, types: ["pll", "dro", "ocxo"] };

abstract class OscillatorBlock extends Block implements OscillatorSource {
    static override minIn = 0;
    static override maxIn = 0;
    /** tells apart the oscillators of different kinds that were given the same seed */
    protected abstract readonly kind: number;
    private src = new NoiseSource();
    private seed: number | null = null;

    get frequencyHz(): number { return this.num("frequencyHz"); }
    // (also runs from the base constructor, before the fields exist)
    protected override onParam(name: string) { if (name === "seed") this.seed = null; }
    reset() { this.src?.reset(); this.seed = null; }
    process(): never { throw new Error(`${this.constructor.name} is an oscillator: it has no signal, wire it to an oscillator input`); }

    /** the oscillator its own settings make */
    protected own(): OscillatorSpec {
        if (this.seed === null) {
            const set = this.num("seed");
            this.seed = set ? (set ^ (this.kind << 16)) >>> 0 : this.src.get(0).nextU32();
        }
        return oscillatorSpec(this.params, this.frequencyHz, { seed: this.seed });
    }
    spec(forHz: number): OscillatorSpec { return scaledSpec(this.own(), forHz); }
    /** how far off it is, `elapsedS` seconds into a run: the error and the drift so far */
    oscillatorError(elapsedS = 0): OscillatorError {
        const s = this.spec(this.frequencyHz), ppm = s.ppm + s.driftPpmPerS * elapsedS;
        return { ppm, hz: s.frequencyHz * ppm * 1e-6 };
    }
}

const SEED: ParamSpec = { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int", default: 0, min: 0 };

/** a synthesizer for the oscillator input of a mixer or converter, or the reference of a PLL */
export class LocalOscillator extends OscillatorBlock {
    static override params: ParamSpec[] = [
        { name: "frequencyHz", level: "basic" as const, label: "Frequency", type: "number", default: 12.8e9, unit: "Hz", min: 1 },
        ...oscillatorParams(TYPES), SEED,
    ];
    protected readonly kind = 0x4c4f;
    describe(): Description {
        return { name: "Local oscillator", equations: ["df = f e 1e-6", "S_phi(f) = 2 L(f)  [rad^2/Hz]"],
            summary: "A synthesizer. Wired to a converter or mixer, it replaces that unit's LO, including its frequency, error, drift, phase noise and spurs. It can drive one such unit. Wired to a PLL, it is the PLL's reference. Its flaws are off until set." };
    }
}

/** a clock for the oscillator input of ADCs and DACs, or the reference of a PLL */
export class ClockGenerator extends OscillatorBlock {
    static override params: ParamSpec[] = [
        { name: "frequencyHz", level: "basic" as const, label: "Clock frequency", type: "number", default: 1e9, unit: "Hz", min: 1 },
        ...oscillatorParams(TYPES), SEED,
    ];
    protected readonly kind = 0x434c;
    describe(): Description {
        return { name: "Clock generator", equations: ["dt = ppm 1e-6 t", "L(f) scales with 20 log10(Fs / f_clock)"],
            summary: "A sample clock. Several ADCs and DACs can run from one clock and then see the same timing error. Each takes the clock's error, drift, phase noise and spurs, scaled to its own sample rate, and keeps its own nominal rate." };
    }
}

/** below any floor: the mask of an oscillator that has no noise of its own to show */
const QUIET: PhaseNoiseMask = [[1, -250], [10e6, -250]];

/**
 * A phase-locked loop. It takes a reference oscillator and puts out `frequencyHz`, a multiple of the reference's
 * frequency. Inside the loop bandwidth its output carries the reference's error and noise, multiplied up; outside, its
 * own oscillator's. Without a reference it is unlocked and runs on its own oscillator.
 */
export class Pll extends OscillatorBlock {
    static override params: ParamSpec[] = [
        { name: "frequencyHz", level: "basic" as const, label: "Output frequency", type: "number", default: 1e9, unit: "Hz", min: 1 },
        { name: "loopBwHz", level: "advanced" as const, label: "Loop bandwidth", type: "number", default: 100e3, unit: "Hz", min: 0.1 },
        ...oscillatorParams({ phaseNoise: false, types: ["pll", "dro"] }), SEED,
    ];
    protected readonly kind = 0x504c;
    /** the reference, wired by the graph */
    oscillatorInput: OscillatorSource | null = null;
    private busy = false;

    private reference(): OscillatorSource | null {
        const r = this.oscillatorInput;
        return r && r.frequencyHz > 0 && !this.busy ? r : null;
    }
    status(): { locked: boolean; text: string } {
        return this.reference() ? { locked: true, text: "locked to its reference" } : { locked: false, text: "no reference: free-running" };
    }
    override spec(forHz: number): OscillatorSpec {
        const own = this.own(), ref = this.reference();
        if (!ref) return scaledSpec(own, forHz);
        this.busy = true;          // a loop of references would never end: the inner one is left unlocked
        let r: OscillatorSpec;
        try { r = ref.spec(ref.frequencyHz); } finally { this.busy = false; }
        const mask = own.mask || r.mask
            ? lockedMask(own.mask ?? QUIET, r.mask ?? QUIET, this.frequencyHz, this.num("loopBwHz"), ref.frequencyHz) : null;
        return scaledSpec({ frequencyHz: this.frequencyHz, ppm: r.ppm, driftPpmPerS: r.driftPpmPerS, mask, spurs: own.spurs, seed: own.seed }, forHz);
    }
    describe(): Description {
        return { name: "PLL", equations: ["f_out = N f_ref", "inside the loop: L = max(L_own, L_ref + 20 log10 N)"],
            summary: "Multiplies a reference oscillator up to its output frequency. Inside its loop bandwidth the reference's error and noise show; outside, its own oscillator's. Without a reference it is unlocked and free-runs." };
    }
}
