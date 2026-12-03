// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Domain, ParamSpec } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { LinkFormat } from "./link";
import { Fifo, Output, Trace } from "./util";

/** collects fixed-size blocks of input, and starts over when the frame format changes */
export abstract class FrameStage extends Stage {
    protected fifo = new Fifo(1);
    protected out = new Output();
    private version = -1;
    constructor(readonly link: LinkFormat, params: Record<string, number | boolean | string> = {}) { super(params); }
    reset() { this.fifo.clear(); this.out.reset(); this.version = -1; }
    /** run `fn` on every complete group of `size` items and concatenate the results */
    protected frames(data: ArrayLike<number>, size: number, fn: (x: Float64Array) => ArrayLike<number>): number[] {
        if (this.version !== this.link.version) { this.fifo.clear(); this.version = this.link.version; }
        this.fifo.push(data);
        const out: number[] = [];
        while (this.fifo.size >= size) {
            const y = fn(this.fifo.take(size));
            for (let i = 0; i < y.length; i++) out.push(y[i]!);
        }
        return out;
    }
}

export class Encoder extends FrameStage {
    static override accepts: Domain[] = ["bits"];
    process1(f: Frame) {
        const L = this.link, y = this.frames(f.data.data, L.infoBits, x => L.encode(x));
        return this.out.bits(y, f.meta, f.meta.Fs * L.channelBits / L.infoBits);
    }
    describe(): Description {
        return {
            name: "FEC encoder",
            summary: "Adds redundant bits so the receiver can repair errors. The same data rate then needs more channel bits, which takes a wider spectrum or a denser constellation.",
            equations: ["code rate r = message bits / coded bits", "convolutional K = 7: g = (171, 133) octal", "RS(n, k) corrects (n - k)/2 byte errors per codeword"],
            references: ["ETSI EN 300 421 (convolutional code and puncturing, RS(204,188))", "RS(255,223) uses the same field and roots, not the CCSDS dual basis"],
        };
    }
}

export interface LastFrame {
    llr: Float32Array; bits: Uint8Array; code: string; messageBits: number; crc: boolean; unsatisfied?: number[] | undefined;
}

export class Decoder extends FrameStage {
    static override accepts: Domain[] = ["soft", "bits"];
    static override params: ParamSpec[] = [{ name: "soft", level: "basic" as const, label: "Use soft decisions", type: "bool", default: true }];
    /** totals since the last reset */
    stats = { frames: 0, corrected: 0, failed: 0 };
    readonly trace = new Trace();
    /** the newest frame as it came in and went out, for the views of how it was decoded */
    last: LastFrame | null = null;
    override reset() { super.reset(); this.stats = { frames: 0, corrected: 0, failed: 0 }; this.trace.clear(); this.last = null; }
    process1(f: Frame) {
        const L = this.link, hard = f.meta.domain === "bits";
        const llr = hard ? dsp.coding.toSoft(f.data.data)
            : this.params.soft ? f.data.data : Float32Array.from(f.data.data, v => v < 0 ? -1 : v > 0 ? 1 : 0);
        const y = this.frames(llr, L.channelBits, x => {
            const r = L.decode(x);
            this.stats.frames++; this.stats.corrected += r.corrected; this.stats.failed += r.failed ? 1 : 0;
            this.trace.push("corrected", r.corrected);
            if (r.iterations !== undefined) this.trace.push("iterations", r.iterations);
            this.last = { llr: Float32Array.from(x), bits: r.bits, code: L.code, messageBits: L.messageBits, crc: L.messageBits > L.infoBits, unsatisfied: r.unsatisfied };
            return r.bits;
        });
        return this.out.bits(y, f.meta, f.meta.Fs * L.infoBits / L.channelBits);
    }
    describe(): Description {
        return {
            name: "FEC decoder",
            summary: "Finds the most likely message. Soft decisions (how sure the demodulator was) are worth about 2 dB over hard 0/1 decisions in a Viterbi decoder. Beyond its capability a decoder produces bursts of errors.",
            equations: ["LLR = log P(0) / P(1)", "Viterbi: maximize sum of LLR agreeing with the path"],
        };
    }
}

class InterleaveStage extends FrameStage {
    static override params: ParamSpec[] = [{ name: "enabled", level: "basic" as const, label: "Enabled", type: "bool", default: true }];
    protected run(f: Frame, forward: boolean): Frame | null {
        const L = this.link, perm = L.permutation, C = dsp.coding;
        const y = this.frames(f.data.data, L.channelBits, x => {
            if (!this.params.enabled) return x;
            const v = Float32Array.from(x);
            return forward ? C.interleave(v, perm) : C.deinterleave(v, perm);
        });
        return f.meta.domain === "soft" ? this.out.soft(y, f.meta, f.meta.Fs) : this.out.bits(y, f.meta, f.meta.Fs);
    }
    process1(f: Frame) { return this.run(f, true); }
    describe(): Description {
        return {
            name: "Interleaver",
            summary: "Reorders the coded bits of each frame, so that a burst of channel errors is spread into isolated errors the code can handle. Set the depth in the link format.",
            equations: ["write by rows (depth rows), read by columns"],
        };
    }
}
export class Interleaver extends InterleaveStage { static override accepts: Domain[] = ["bits"]; }
export class Deinterleaver extends InterleaveStage {
    static override accepts: Domain[] = ["bits", "soft"];
    override process1(f: Frame) { return this.run(f, false); }
    override describe(): Description {
        return { name: "De-interleaver", summary: "Restores the order of the coded values, spreading any burst of errors over the frame.", equations: ["inverse of the interleaver permutation"] };
    }
}

/** puts the known sync word in front of every frame of coded bits */
export class Framer extends FrameStage {
    static override accepts: Domain[] = ["bits"];
    process1(f: Frame) {
        const L = this.link, sync = L.syncWord;
        const y = this.frames(f.data.data, L.channelBits, x => { const o = new Uint8Array(L.frameBits); o.set(sync); o.set(x, sync.length); return o; });
        return this.out.bits(y, f.meta, f.meta.Fs * L.frameBits / L.channelBits);
    }
    describe(): Description {
        return {
            name: "Framer",
            summary: "Marks the start of every frame with a known word, which is neither scrambled nor coded. The receiver needs it to find frame boundaries and to resolve the phase ambiguity left by carrier recovery.",
            equations: ["frame = sync word (CCSDS ASM 0x1ACFFC1D, extended) + payload"],
            references: ["CCSDS 131.0-B attached sync marker"],
        };
    }
}
