// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Streaming bit scramblers. Bits are 0/1 in any array; outputs do not depend on how the stream was chunked. */
import { dvbEnergy, ccsds } from "./lfsr";

export type ScrambleSequence = "dvb" | "ccsds";
const SEQUENCES: Record<ScrambleSequence, { make: (n: number) => Uint8Array; period: number }> = {
    dvb: { make: dvbEnergy, period: 32767 },
    ccsds: { make: ccsds, period: 255 },
};
const cache = new Map<ScrambleSequence, Uint8Array>();
function onePeriod(name: ScrambleSequence): Uint8Array {
    let s = cache.get(name);
    if (!s) {
        const d = SEQUENCES[name];
        if (!d) throw new Error(`Unknown scrambling sequence '${name}'`);
        s = d.make(d.period); cache.set(name, s);
    }
    return s;
}

/**
 * Additive (synchronous) scrambler: data XOR a fixed sequence. Scrambling and descrambling are the same operation, and
 * both ends must agree where the sequence starts. It restarts every `restart` bits (0: free running).
 */
export class AdditiveScrambler {
    private pos = 0;
    private shift = 0;
    constructor(readonly sequence: ScrambleSequence = "dvb", public restart = 0) {}
    /** start over, `offset` bits into the sequence (a non-zero offset models a receiver that is out of step, and stays so) */
    reset(offset = 0) { this.pos = 0; this.shift = offset; }
    private next(): number {
        const s = onePeriod(this.sequence), n = s.length, b = s[((this.pos + this.shift) % n + n) % n]!;
        this.pos++;
        if (this.restart && this.pos >= this.restart) this.pos = 0;
        return b;
    }
    process(bits: ArrayLike<number>): Uint8Array {
        const out = new Uint8Array(bits.length);
        for (let i = 0; i < out.length; i++) out[i] = (bits[i]! ^ this.next()) & 1;
        return out;
    }
    /** descramble LLRs: the sign flips where the sequence is 1 */
    soft(llr: ArrayLike<number>): Float32Array {
        const out = new Float32Array(llr.length);
        for (let i = 0; i < out.length; i++) out[i] = this.next() ? -llr[i]! : llr[i]!;
        return out;
    }
}

/** feedback delays of common self-synchronizing scramblers */
export const SELF_SYNC_TAPS = { v35: [3, 20], g3ruh: [12, 17] } as const;

/**
 * Self-synchronizing (multiplicative, feed-through) scrambler: y[n] = d[n] ^ y[n-t1] ^ y[n-t2]; the descrambler
 * d[n] = y[n] ^ y[n-t1] ^ y[n-t2] recovers by itself after max(t) correct bits, and turns one channel error into one
 * error per term (three for two delays).
 */
export class SelfSyncScrambler {
    readonly length: number;
    private reg: Uint8Array;
    private head = 0;
    /** for each period p = 1..length, how many line bits in a row have repeated the bit p places before */
    private repeats: Uint32Array;
    /** how many times the line has been caught in a short cycle (and, with `guard`, broken out of it) */
    adverseEvents = 0;
    /**
     * Adverse-state guard (scrambling only): a data pattern can drive the line into a cycle of at most `length` bits, with
     * no transitions to keep a receiver's clock; real scramblers watch for that and invert one line bit to break it, which
     * costs one data bit (the inverted bit is on the line, so the far end sees no channel error).
     */
    guard = false;
    /** line bits in a row that must repeat with one short period to count as adverse */
    static readonly ADVERSE_RUN = 96;
    constructor(readonly delays: ReadonlyArray<number> = SELF_SYNC_TAPS.v35, private fill: 0 | 1 = 1) {
        this.length = Math.max(...delays);
        this.reg = new Uint8Array(this.length).fill(fill);
        this.repeats = new Uint32Array(this.length + 1);
    }
    reset() { this.reg.fill(this.fill); this.head = 0; this.repeats.fill(0); this.adverseEvents = 0; }
    /** the line bit v has just been sent: whether it completes a run of repeats of some short period */
    private adverse(v: number): boolean {
        const L = this.length, reg = this.reg;
        let hit = false;
        for (let p = 1; p <= L; p++) {
            if (v === reg[(this.head - p + L) % L]) { if (++this.repeats[p]! >= SelfSyncScrambler.ADVERSE_RUN) hit = true; }
            else this.repeats[p] = 0;
        }
        return hit;
    }
    private run(bits: ArrayLike<number>, descramble: boolean): Uint8Array {
        const L = this.length, reg = this.reg, out = new Uint8Array(bits.length);
        for (let i = 0; i < out.length; i++) {
            let v = bits[i]! & 1;
            const input = v;
            for (const t of this.delays) v ^= reg[(this.head - t + L) % L]!;
            if (!descramble) {
                if (this.adverse(v)) { this.adverseEvents++; this.repeats.fill(0); if (this.guard) v ^= 1; }
            }
            out[i] = v;
            reg[this.head] = descramble ? input : v;      // the line bits go through the register on both sides
            this.head = (this.head + 1) % L;
        }
        return out;
    }
    scramble(bits: ArrayLike<number>) { return this.run(bits, false); }
    descramble(bits: ArrayLike<number>) { return this.run(bits, true); }
}
