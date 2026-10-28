// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Ready-made amplifier units: an `Amplifier` with the settings of the kind of part, all of which can still be changed. */
import type { Description, ParamSpec } from "@rsl/block";
import { Amplifier } from "./amplifier";

const preset = (over: Record<string, Partial<ParamSpec>>) => (Amplifier.params as ParamSpec[]).map(p => over[p.name] ? { ...p, ...over[p.name] } as ParamSpec : p);

/** Low-noise amplifier: a low noise figure, high gain, and a small saturated output. */
export class Lna extends Amplifier {
    static override params = preset({ model: { default: "rapp" }, gainDb: { default: 30 }, nfDb: { default: 0.6 }, psatDbm: { default: 10 }, smoothness: { default: 3 } }) as typeof Amplifier.params;
    override describe(): Description { return { ...super.describe(), name: "Low-noise amplifier", summary: "Sets the noise of a receive chain: its noise figure counts in full, and what follows adds little. Strong signals compress it." }; }
}

/** Solid-state power amplifier: the Rapp model, tens of watts. */
export class Sspa extends Amplifier {
    static override params = preset({ model: { default: "rapp" }, gainDb: { default: 50 }, nfDb: { default: 8 }, psatDbm: { default: 43 }, smoothness: { default: 3 } }) as typeof Amplifier.params;
    override describe(): Description { return { ...super.describe(), name: "Solid-state power amplifier", summary: "Linear until near saturation, then it compresses with little phase change. Back off from saturation to keep the spectrum clean." }; }
}

/** Traveling-wave tube amplifier: the Saleh model, with phase change as it saturates. */
export class Twta extends Amplifier {
    static override params = preset({ model: { default: "saleh" }, gainDb: { default: 60 }, nfDb: { default: 25 }, psatDbm: { default: 50 }, satInDbm: { default: -10 } }) as typeof Amplifier.params;
    override describe(): Description { return { ...super.describe(), name: "Traveling-wave tube amplifier", summary: "High power with strong phase change near saturation (AM/PM), so a multi-carrier or high-order signal needs more backoff than for a solid-state amplifier." }; }
}

/** Limiter: a small loss, then a hard ceiling on the output level. */
export class Limiter extends Amplifier {
    static override params = preset({ model: { default: "rapp" }, gainDb: { default: -0.5 }, nfDb: { default: 0.5 }, psatDbm: { default: 10 }, smoothness: { default: 12 } }) as typeof Amplifier.params;
    override describe(): Description { return { ...super.describe(), name: "Limiter", summary: "Passes a signal with a small loss up to its limit level and holds the output there: it protects the receiver that follows from strong signals such as a transmitter's leakage, at the cost of distorting them." }; }
}
