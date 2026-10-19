// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Block, Description, Scene, ParamSpec, withMeta } from "@rsl/block";
import { ndarray, dt } from "@rsl/ndarray";
import { Trace } from "./util";

const HISTORY = 1 << 18;
/** bits compared when looking for the alignment, and the error ratio that counts as a match */
const PROBE = 192, MATCH = 0.2;
const WORDS = HISTORY >>> 5;

/** number of ones in a 32-bit word */
function ones(v: number) {
    v -= (v >>> 1) & 0x55555555;
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}
/** how far from the expected position to search, and how often once searches keep failing (in blocks) */
const REACH = 1 << 16, RETRY = 8;

/**
 * Compares received bits with the transmitted ones. Inputs: [reference, received]. It finds the delay between them by
 * itself (and again after lost frames), and outputs one value per compared bit: 1 where it was wrong.
 */
export class BerMeter extends Block {
    static override minIn = 2;
    static override maxIn = 2;
    static override params: ParamSpec[] = [
        { name: "blockBits", level: "advanced" as const, label: "Block length (error rate per block)", type: "int", default: 1784, unit: "bits", min: 64, max: 100000 },
    ];
    private ref = new Uint8Array(HISTORY);
    private packed = new Uint32Array(WORDS);        // the same bits, 32 to a word, for fast searching
    private nref = 0;
    private pending: number[] = [];
    private lag = 0;               // reference index of the next received bit
    private aligned = false;
    private failures = 0;
    private pos = 0;
    readonly trace = new Trace();
    /**
     * totals since the last reset; `unmatched` counts blocks with no plausible alignment, `lost` the transmitted bits
     * that a later alignment shows never to have arrived
     */
    stats = { bits: 0, errors: 0, blocks: 0, badBlocks: 0, unmatched: 0, realigned: 0, lost: 0 };
    /** whether the received data is lined up with the reference and the newest block matched */
    get inSync() { return this.aligned && this.failures === 0; }
    reset() { this.nref = 0; this.pending = []; this.lag = 0; this.aligned = false; this.failures = 0; this.pos = 0; this.trace.clear(); this.clearStats(); }
    clearStats() { this.stats = { bits: 0, errors: 0, blocks: 0, badBlocks: 0, unmatched: 0, realigned: 0, lost: 0 }; }
    get ber() { return this.stats.bits ? this.stats.errors / this.stats.bits : NaN; }

    /** the first n received bits, packed like the reference */
    private head(n: number) {
        const words = new Uint32Array(Math.ceil(n / 32));
        for (let i = 0; i < n; i++) if (this.pending[i]) words[i >>> 5]! |= 1 << (i & 31);
        return words;
    }
    /** errors between the first n received bits (`head`) and the reference from `at`; stops counting beyond `limit` */
    private errors(at: number, head: Uint32Array, n: number, limit: number) {
        let e = 0;
        for (let i = 0; i < n && e <= limit; i += 32) {
            const j = (at + i) % HISTORY, w = j >>> 5, s = j & 31;
            let r = this.packed[w]! >>> s;
            if (s) r |= this.packed[(w + 1) % WORDS]! << (32 - s);
            let wrong = r ^ head[i >>> 5]!;
            if (n - i < 32) wrong &= (1 << (n - i)) - 1;
            e += ones(wrong);
        }
        return e;
    }
    private search(n: number, around: number): number | null {
        const probe = Math.min(PROBE, n), limit = Math.floor(probe * MATCH), head = this.head(probe);
        const oldest = Math.max(0, this.nref - HISTORY), newest = this.nref - n;
        let best: number | null = null, be = limit + 1;
        // outward from the expected position, so that periodic data stays on the nearest alignment
        for (let d = 0; d <= REACH && (around - d >= oldest || around + d <= newest); d++) {
            for (const at of d ? [around + d, around - d] : [around]) {
                if (at < oldest || at > newest) continue;
                const e = this.errors(at, head, probe, be - 1);
                if (e < be) { be = e; best = at; if (!e) return at; }
            }
        }
        return best;
    }

    process(inputs: Scene[]): Scene {
        for (const f of inputs[0]!) {
            for (let i = 0; i < f.data.size; i++) {
                const j = this.nref++ % HISTORY, bit = f.data.data[i]!;
                this.ref[j] = bit;
                if (bit) this.packed[j >>> 5]! |= 1 << (j & 31); else this.packed[j >>> 5]! &= ~(1 << (j & 31));
            }
        }
        const rx = inputs[1]![0];
        if (!rx) return [];
        for (let i = 0; i < rx.data.size; i++) this.pending.push(rx.data.data[i]!);
        const B = this.num("blockBits"), out: number[] = [];
        while (this.pending.length >= B && this.nref >= B) {
            const probe = Math.min(PROBE, B), limit = Math.floor(probe * MATCH);
            const inRange = this.lag >= Math.max(0, this.nref - HISTORY) && this.lag + B <= this.nref;
            let ok = this.aligned && inRange && this.errors(this.lag, this.head(probe), probe, limit) <= limit;
            if (!ok && this.failures++ % RETRY === 0) {
                // after a long outage nothing arrives while the reference runs on: look near its newest bits as well
                let at = this.search(B, this.lag);
                if (at === null && this.nref - B - this.lag > REACH / 2) at = this.search(B, this.nref - B);
                if (at !== null) {
                    if (this.aligned && at !== this.lag) { this.stats.realigned++; this.stats.lost += Math.max(0, at - this.lag); }
                    this.lag = at; this.aligned = true; ok = true;
                }
            }
            if (ok) this.failures = 0;
            let e = 0;
            const at = Math.min(Math.max(this.lag, 0), this.nref - B);
            for (let i = 0; i < B; i++) { const bad = this.ref[(at + i) % HISTORY] !== this.pending[i] ? 1 : 0; e += bad; out.push(bad); }
            // data that never matched (a descrambler out of step) is still counted, against the expected position
            this.stats.bits += B; this.stats.errors += e; this.stats.blocks++; if (e) this.stats.badBlocks++;
            if (!ok) this.stats.unmatched++;
            this.trace.push("block error ratio", e / B);
            this.lag = at + B;
            this.pending.splice(0, B);
        }
        if (!out.length) return [];
        const data = ndarray._raw(dt.ui8, [out.length]);
        data.data.set(out);
        const frame = { data, meta: withMeta(rx.meta, { pos: this.pos, domain: "bits" }) };
        this.pos += out.length;
        return [frame];
    }
    describe(): Description {
        return {
            name: "BER meter",
            summary: "Lines the received bits up with the transmitted ones and marks every error. A bit error ratio near 0.5 means the data is unrelated: lost frame alignment or a descrambler out of step.",
            equations: ["BER = wrong bits / compared bits"],
        };
    }
}
