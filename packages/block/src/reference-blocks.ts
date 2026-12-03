// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * The 10 MHz reference as parts to wire: a source (a GPS-disciplined or free-running oscillator) and a distribution
 * amplifier. A unit that needs a reference takes it from the end of a wire, so what reaches it is what the source, the
 * distribution and the levels between make it: switched off, unplugged or too weak, and the unit has no reference.
 * Like the oscillator blocks, they take no part in the signal graph.
 */
import { Block, Description, ParamSpec } from "./block";
import { OscillatorSource, scaledSpec } from "./oscillator-blocks";
import { OscillatorSpec } from "./oscillator";
import { ReferenceStation, StationLike, StationState, NO_REFERENCE } from "./reference";

/** a source of the 10 MHz: whatever has a state and a level to give to a unit's reference input */
export interface ReferenceOutput extends OscillatorSource, StationLike {}

abstract class ReferenceBlock extends Block implements ReferenceOutput {
    static override minIn = 0;
    static override maxIn = 0;
    readonly frequencyHz = 10e6;
    process(): never { throw new Error(`${this.constructor.name} carries the 10 MHz reference: wire it to a reference input`); }
    abstract status(): { state: StationState; ppm: number; levelDbm?: number };
    spec(forHz: number): OscillatorSpec {
        const s = this.status();
        return scaledSpec({ frequencyHz: this.frequencyHz, ppm: s.state === "none" ? 0 : s.ppm, driftPpmPerS: 0, mask: null, spurs: [], seed: 0 }, forHz);
    }
}

/** the station's 10 MHz source: a GPS-disciplined oscillator, or a free-running one */
export class ReferenceSource extends ReferenceBlock {
    static override params: ParamSpec[] = [
        { name: "source", level: "basic" as const, label: "Oscillator", type: "enum", default: "gpsdo", options: ["gpsdo", "ocxo"] },
        { name: "gpsAntenna", level: "advanced" as const, label: "GPS antenna connected", type: "bool", default: true },
        { name: "holdoverHours", level: "advanced" as const, label: "Time in holdover", type: "number", default: 24, unit: "h", min: 0, max: 8760 },
        { name: "outputOn", level: "basic" as const, label: "Output on", type: "bool", default: true },
        { name: "levelDbm", level: "basic" as const, label: "Output level", type: "number", default: 13, unit: "dBm", min: -40, max: 30 },
    ];
    private station = new ReferenceStation();
    private sync() { for (const k of ["source", "gpsAntenna", "holdoverHours"]) if (this.station.params[k] !== this.params[k]) this.station.set(k, this.params[k]!); }
    status() {
        if (!this.params.outputOn) return { state: "none" as StationState, ppm: 0 };
        this.sync();
        return { ...this.station.status(), levelDbm: this.num("levelDbm") };
    }
    describe(): Description {
        return { name: "10 MHz reference source", equations: ["e = 1e-6 ppm locked to GPS", "e = e_holdover + aging t   (antenna lost)"],
            summary: "The station's 10 MHz source. Disciplined by GPS, it is as accurate as GPS. If the antenna is lost, it holds its last frequency and slowly drifts. A free-running oven oscillator is less accurate. Wire the output to a distribution amplifier or to a unit's 10 MHz input." };
    }
}

/** a distribution amplifier: one 10 MHz in, as many outputs as are wired, each at the output level */
export class ReferenceDistribution extends ReferenceBlock {
    static override params: ParamSpec[] = [
        { name: "powered", level: "basic" as const, label: "Powered", type: "bool", default: true },
        { name: "gainDb", level: "basic" as const, label: "Gain from input to each output (negative: a loss)", type: "number", default: 0, unit: "dB", min: -80, max: 40 },
        { name: "maxOutDbm", level: "advanced" as const, label: "Output level limit", type: "number", default: 17, unit: "dBm" },
    ];
    /** the reference wired to its input */
    oscillatorInput: ReferenceOutput | null = null;
    status() {
        const up = this.oscillatorInput?.status() ?? NO_REFERENCE.status();
        if (!this.params.powered || up.state === "none") return { state: "none" as StationState, ppm: 0 };
        const level = (up.levelDbm ?? 13) + this.num("gainDb");
        return { ...up, levelDbm: Math.min(level, this.num("maxOutDbm")) };
    }
    describe(): Description {
        return { name: "10 MHz distribution amplifier", equations: ["P_out = P_in + G"],
            summary: "Splits the 10 MHz to several units. It puts out nothing if it is unpowered or has no input. After a long cable or other loss, the level can be too low for a unit to lock to." };
    }
}
