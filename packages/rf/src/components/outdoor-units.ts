// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * The outdoor units of a small satellite station, each as one block: a band-pass filter, a `Converter` and the
 * compression of the output stage, and leakage of the LO to the output.
 * The IF is at L band, as it is on the coax of a real station. An LNB's leak is off unless set: its LO is far above what
 * the coax carries.
 */
import { BandFilter, Description, Frame, ParamSpec, PsdScene, Scene, combine, combinePsd } from "@rsl/block";
import { Converter } from "./frequency-converter";
import { Amplifier } from "./amplifier";

const FILTER = (label: string, centerHz: number, bandwidthHz: number): ParamSpec[] => [
    { name: "inputCenterHz", level: "advanced", label: `${label} filter center`, type: "number", default: centerHz, unit: "Hz", min: 1 },
    { name: "inputBandwidthHz", level: "advanced", label: `${label} filter bandwidth`, type: "number", default: bandwidthHz, unit: "Hz", min: 1 },
];

const unitParams = (over: Record<string, number | string>, extra: ParamSpec[]): ParamSpec[] => [
    ...(Converter.params as ParamSpec[]).filter(p => p.name !== "direction" && p.name !== "wantedSide" && p.name !== "imageRejectionDb")
        .map(p => p.name in over ? { ...p, default: over[p.name]! } : p),
    ...extra,
];

const LEAK = (def: number): ParamSpec => ({ name: "loLeakDbm", level: "advanced", label: "LO leakage at output (-200 = none)", type: "number", default: def, unit: "dBm", min: -200 });

/** A converter with a filter at its input, a saturating output stage and some of its LO at the output */
abstract class OutdoorUnit extends Converter {
    private filter?: BandFilter;
    private stage?: Amplifier;

    constructor(direction: "up" | "down", params: Record<string, number | boolean | string>) {
        super(params);
        this.params.direction = direction;
        this.params.wantedSide = "above";
        this.params.imageRejectionDb = 0;      // the input filter is what rejects the image
    }
    override reset() { super.reset(); this.filter?.reset(); this.stage?.reset(); }

    private input(): BandFilter {
        const f = this.filter ??= new BandFilter({ insertionLossDb: 0, seed: this.num("seed") });
        return f.set("centerHz", this.num("inputCenterHz")).set("bandwidthHz", this.num("inputBandwidthHz")) as BandFilter;
    }
    private output(): Amplifier {
        const a = this.stage ??= new Amplifier({ model: "rapp", gainDb: 0, nfDb: 0, smoothness: 3 });
        return a.set("psatDbm", this.num("psatDbm")) as Amplifier;
    }
    /** the power of the LO at the output, W: none from a unit that is muted */
    private leakW() { return this.num("loLeakDbm") > -200 && !this.status().muted ? 10 ** ((this.num("loLeakDbm") - 30) / 10) : 0; }
    override process(inputs: Scene[]): Scene {
        const filtered = this.input().process(inputs);
        const out = this.output().process([super.process([filtered])] as Scene[]) as Frame[];
        const first = out[0], leak = this.leakW();
        return first && leak > 0 ? combine([...out, this.loTone(first, leak)]) : out;
    }
    override psd(inputs: PsdScene[], bins: number): PsdScene {
        const filtered = this.input().psd(inputs, bins);
        const out = this.output().psd([super.psd([filtered], bins)], bins);
        const first = out[0], leak = this.leakW();
        return first && leak > 0 ? combinePsd([...out, this.loToneSpectrum(first.meta, bins, leak)]) : out;
    }
}

const PSAT = (def: number): ParamSpec => ({ name: "psatDbm", level: "basic", label: "Output saturation (Psat)", type: "number", default: def, unit: "dBm" });

/** Low-noise block: RF filter, low-noise amplifier and down-conversion to an L-band IF */
export class Lnb extends OutdoorUnit {
    static override params = unitParams({ loHz: 10.75e9, gainDb: 55, nfDb: 0.8 }, [...FILTER("RF", 11.95e9, 500e6), PSAT(10), LEAK(-200)]) as typeof Converter.params;
    constructor(params: Record<string, number | boolean | string> = {}) { super("down", params); }
    override describe(): Description {
        return {
            name: "Low-noise block (LNB)",
            summary: "The receive unit at the dish. It filters the satellite band, amplifies it with little added noise and moves it down to L band for the coax.",
            equations: ["f_IF = f_RF - f_LO", "Rapp compression at the output"],
        };
    }
}

/** Block up-converter: IF filter, up-conversion from L band and the power amplifier */
export class Buc extends OutdoorUnit {
    static override params = unitParams({ loHz: 13.05e9, gainDb: 55, nfDb: 15, reference: "external", onLoss: "mute" },
        [...FILTER("IF", 1.2e9, 500e6), PSAT(36), LEAK(-20)]) as typeof Converter.params;
    constructor(params: Record<string, number | boolean | string> = {}) { super("up", params); }
    override describe(): Description {
        return {
            name: "Block up-converter (BUC)",
            summary: "The transmit unit at the dish. It moves an L-band signal from the coax up to the satellite band and amplifies it. It mutes without its 10 MHz reference.",
            equations: ["f_RF = f_IF + f_LO", "Rapp compression at the output"],
        };
    }
}
