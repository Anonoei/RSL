// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Power and reference on the coaxial cable: a DC supply, a bias-T that puts its voltage (and the 10 MHz, and a 22 kHz
 * tone) on the cable that carries a signal, and a DC block that takes them off again. What rides on the cable travels
 * with the signal as `meta.tags.coax`, so that a unit at the far end finds on its input what the cable carries: no more,
 * and no less.
 */
import { Block, Stage, Description, ParamSpec } from "./block";
import { Frame, withMeta } from "./meta";
import { PsdBand, scalePsd } from "./psd";
import { StationLike, StationState } from "./reference";

/** what a cable carries besides its signal */
export interface Coax {
    /** the voltage on the center conductor, V (negative: the wrong way round) */
    dcV: number;
    /** the most current the supply gives, A */
    maxA: number;
    /** whether a 22 kHz tone is on the cable */
    tone22k: boolean;
    /** the 10 MHz reference on the cable, as it reaches the far end */
    ref?: { state: StationState; ppm: number; levelDbm?: number };
}

/** whatever puts a voltage on a wire */
export interface DcSource { dc(): { volts: number; maxA: number } }

export class DcSupply extends Block implements DcSource {
    static override minIn = 0;
    static override maxIn = 0;
    static override params: ParamSpec[] = [
        { name: "volts", level: "basic" as const, label: "Output voltage", type: "number", default: 18, unit: "V", min: -60, max: 60 },
        { name: "maxA", level: "advanced" as const, label: "Current limit", type: "number", default: 0.5, unit: "A", min: 0, max: 20 },
        { name: "on", level: "basic" as const, label: "Output on", type: "bool", default: true },
    ];
    process(): never { throw new Error("DcSupply is a supply: wire it to a bias-T"); }
    dc() { return this.params.on ? { volts: this.num("volts"), maxA: this.num("maxA") } : { volts: 0, maxA: 0 }; }
    describe(): Description {
        return { name: "DC supply", summary: "A voltage source with a current limit. Through a bias-T it powers the unit at the far end of a coax: too low and the unit does not run, too high or the wrong way round and it is damaged.", equations: ["V, I <= I_max"] };
    }
}

/** puts the supply's voltage, and optionally the 10 MHz and a 22 kHz tone, on the cable that carries the signal */
export class BiasT extends Stage {
    static override params: ParamSpec[] = [
        { name: "tone22k", level: "advanced" as const, label: "22 kHz tone on", type: "bool", default: false },
        { name: "lossDb", level: "basic" as const, label: "RF insertion loss", type: "number", default: 0.3, unit: "dB", min: 0 },
    ];
    /** the supply wired to the DC input */
    dcInput: DcSource | null = null;
    /** the reference wired to the 10 MHz input */
    station?: StationLike;
    private coax(): Coax {
        const dc = this.dcInput?.dc() ?? { volts: 0, maxA: 0 };
        const ref = this.station?.status();
        return { dcV: dc.volts, maxA: dc.maxA, tone22k: !!this.params.tone22k, ...(ref && ref.state !== "none" ? { ref } : {}) };
    }
    private tags(tags: Record<string, unknown>) { return { ...tags, coax: this.coax() }; }
    process1(f: Frame): Frame {
        const g = 10 ** (-this.num("lossDb") / 20);
        return { data: f.data.mul(g).astype(f.data.dtype), meta: withMeta(f.meta, { tags: this.tags(f.meta.tags) }) };
    }
    override psd1(b: PsdBand): PsdBand {
        const g = 10 ** (-this.num("lossDb") / 10);
        return scalePsd(b, g, withMeta(b.meta, { tags: this.tags(b.meta.tags) }));
    }
    describe(): Description {
        return { name: "Bias-T", summary: "Puts DC (and, if wired, the 10 MHz and a 22 kHz tone) on the cable that carries the signal, without upsetting the signal. Whatever sits at the far end gets its power and its reference from the cable.", equations: ["cable = signal + V_dc + 10 MHz"] };
    }
}

/** takes what a cable carries off again: the far side of a bias-T */
export class DcBlock extends Stage {
    static override params: ParamSpec[] = [{ name: "lossDb", level: "basic" as const, label: "RF insertion loss", type: "number", default: 0.2, unit: "dB", min: 0 }];
    private strip(tags: Record<string, unknown>) { const { coax: _coax, ...rest } = tags; return rest; }
    process1(f: Frame): Frame {
        const g = 10 ** (-this.num("lossDb") / 20);
        return { data: f.data.mul(g).astype(f.data.dtype), meta: withMeta(f.meta, { tags: this.strip(f.meta.tags) }) };
    }
    override psd1(b: PsdBand): PsdBand {
        const g = 10 ** (-this.num("lossDb") / 10);
        return scalePsd(b, g, withMeta(b.meta, { tags: this.strip(b.meta.tags) }));
    }
    describe(): Description { return { name: "DC block", summary: "Passes the signal and stops the DC, the 10 MHz and the tone on the cable: put it ahead of equipment that must not see them.", equations: [] }; }
}
