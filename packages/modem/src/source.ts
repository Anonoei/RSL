// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Source, Description, Frame, makeMeta, ParamSpec } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";

export const PATTERNS = ["prbs", "random", "text", "zeros", "ones", "alternating", "mostly zeros"];

/** Generates the data to be sent: test patterns, including the awkward ones that real traffic contains */
export class BitSource extends Source {
    static override params: ParamSpec[] = [
        { name: "pattern", level: "basic" as const, label: "Data", type: "enum", default: "prbs", options: PATTERNS },
        { name: "bitRate", level: "basic" as const, label: "Bit rate", type: "number", default: 1e6, unit: "bit/s", min: 1 },
        { name: "seed", level: "expert" as const, label: "Seed", type: "int", default: 1, min: 0 },
    ];
    private pos = 0;
    private rng = new dsp.RNG(1);
    private seeded = -1;
    private prbsPeriod: Uint8Array | null = null;
    private readonly textBits: Uint8Array;
    constructor(params: Record<string, number | boolean | string> = {}, readonly text = "RSL says hello.    ") {
        super(params);
        this.textBits = dsp.coding.unpackBytes(new TextEncoder().encode(text));
    }
    reset() { this.pos = 0; this.seeded = -1; }
    private bit(i: number): number {
        switch (this.params.pattern) {
            case "prbs": return (this.prbsPeriod ??= dsp.scram.prbs(15, 32767))[i % 32767]!;
            case "text": return this.textBits[i % this.textBits.length]!;
            case "zeros": return 0;
            case "ones": return 1;
            case "alternating": return i & 1;
            case "mostly zeros": return this.rng.uniform() < 0.02 ? 1 : 0;
            default: return this.rng.nextU32() >>> 31;
        }
    }
    generate(n: number): Frame {
        if (this.seeded !== this.num("seed")) { this.seeded = this.num("seed"); this.rng.seed(this.seeded); }
        const data = ndarray._raw(dt.ui8, [n]);
        for (let i = 0; i < n; i++) data.data[i] = this.bit(this.pos + i);
        const meta = makeMeta({ Fs: this.num("bitRate"), pos: this.pos, domain: "bits" });
        this.pos += n;
        return { data, meta };
    }
    describe(): Description {
        return { name: "Bit source", summary: "The data to send. Idle lines and padding give long runs and short repeating patterns, which is what a scrambler is there to break up." };
    }
}
