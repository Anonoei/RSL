// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Domain, ParamSpec } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { LinkFormat } from "./link";
import { Output } from "./util";

export const SCRAMBLERS = ["none", "additive dvb", "additive ccsds", "self-sync v35", "self-sync g3ruh"];
const SPEC: ParamSpec[] = [
    { name: "type", level: "basic" as const, label: "Scrambler", type: "enum", default: "none", options: SCRAMBLERS },
    { name: "perFrame", level: "advanced" as const, label: "Additive: restart every frame", type: "bool", default: true },
];

abstract class ScramblerStage extends Stage {
    static override accepts: Domain[] = ["bits"];
    private additive: dsp.AdditiveScrambler | null = null;
    private selfSync: dsp.SelfSyncScrambler | null = null;
    private built = "";
    protected out = new Output();
    /** how many times the scrambled line has fallen into a short cycle (self-synchronizing type, scrambling side) */
    get adverseEvents(): number { return this.selfSync?.adverseEvents ?? 0; }
    constructor(readonly link: LinkFormat, params: Record<string, number | boolean | string> = {}) { super(params); }
    reset() { this.built = ""; this.selfSync = null; this.out.reset(); }
    protected offset() { return 0; }
    protected guard() { return false; }
    protected run(f: Frame, descramble: boolean): Frame | null {
        const type = String(this.params.type), restart = this.params.perFrame ? this.link.infoBits : 0;
        const key = `${type}|${restart}|${this.offset()}|${this.guard()}`;
        if (key !== this.built) {
            this.built = key;
            this.additive = null; this.selfSync = null;
            if (type.startsWith("additive ")) {
                this.additive = new dsp.AdditiveScrambler(type.slice(9) as dsp.ScrambleSequence, restart);
                this.additive.reset(this.offset());
            } else if (type.startsWith("self-sync ")) {
                this.selfSync = new dsp.SelfSyncScrambler(dsp.SELF_SYNC_TAPS[type.slice(10) as "v35"], descramble ? 0 : 1);
                this.selfSync.guard = this.guard();
            }
        }
        const x = f.data.data;
        const y = this.additive ? this.additive.process(x)
            : this.selfSync ? (descramble ? this.selfSync.descramble(x) : this.selfSync.scramble(x))
            : x;
        return this.out.bits(y, f.meta, f.meta.Fs);
    }
}

export class Scrambler extends ScramblerStage {
    static override params: ParamSpec[] = [
        ...SPEC,
        { name: "adverseGuard", level: "expert" as const, label: "Self-synchronizing: break out of short cycles (adverse-state guard)", type: "bool", default: false },
    ];
    protected override guard() { return !!this.params.adverseGuard; }
    process1(f: Frame) { return this.run(f, false); }
    describe(): Description {
        return {
            name: "Scrambler",
            summary: "Randomizes the bits so that idle or repetitive data still gives a flat spectrum and frequent transitions. It does not correct errors or encrypt. An additive scrambler needs both ends to start together; a self-synchronizing one does not, but multiplies errors, and a data pattern can lock it into a short repeating cycle with no transitions (the adverse state) unless it is guarded.",
            equations: ["additive: y[n] = d[n] xor s[n]", "self-synchronizing: y[n] = d[n] xor y[n-t1] xor y[n-t2]"],
            references: ["ETSI EN 302 307 (BB scrambler)", "CCSDS 131.0-B", "ITU-T V.35", "G3RUH 9600 baud modem"],
        };
    }
}

export class Descrambler extends ScramblerStage {
    static override params: ParamSpec[] = [
        ...SPEC,
        { name: "offset", level: "advanced" as const, label: "Additive: alignment error", type: "int", default: 0, unit: "bits", min: 0 },
    ];
    protected override offset() { return this.num("offset"); }
    process1(f: Frame) { return this.run(f, true); }
    describe(): Description {
        return {
            name: "Descrambler",
            summary: "Undoes the scrambler. An additive descrambler that is even one bit out of step produces random data; a self-synchronizing one recovers by itself but turns each error into three.",
            equations: ["additive: d[n] = y[n] xor s[n]", "self-synchronizing: d[n] = y[n] xor y[n-t1] xor y[n-t2]"],
        };
    }
}
