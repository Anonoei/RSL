// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * HDLC framing (ISO 13239, as used by X.25, PPP and many satellite and radio links): frames between 0x7E flags, zero
 * insertion after five 1s so that no flag appears inside a frame, and a frame check sequence. Bytes go out least
 * significant bit first, as in HDLC. A run of seven or more 1s is an abort.
 */

/** the flag, 01111110, as sent */
export const FLAG = [0, 1, 1, 1, 1, 1, 1, 0];
export type Fcs = "none" | "crc16" | "crc32";
export const fcsBits = (fcs: Fcs) => fcs === "crc16" ? 16 : fcs === "crc32" ? 32 : 0;

/** the bits of a value, least significant first */
export function lsbFirst(v: number, n: number): number[] { return Array.from({ length: n }, (_, i) => Math.floor(v / 2 ** i) & 1); }
export function fromLsb(bits: ArrayLike<number>, at = 0, n = bits.length - at): number {
    let v = 0;
    for (let i = n - 1; i >= 0; i--) v = v * 2 + (bits[at + i]! & 1);
    return v;
}

/** the frame check sequence over bits in transmission order: CRC-16/X.25 (0x8408 reflected) or CRC-32 (0xEDB88320), complemented */
export function fcsOf(bits: ArrayLike<number>, fcs: Fcs): number {
    if (fcs === "none") return 0;
    const wide = fcs === "crc32", poly = wide ? 0xedb88320 : 0x8408;
    let c = wide ? 0xffffffff : 0xffff;
    for (let i = 0; i < bits.length; i++) {
        const mix = (c ^ bits[i]!) & 1;
        c = c >>> 1;
        if (mix) c = (c ^ poly) >>> 0;
    }
    return (wide ? ~c >>> 0 : ~c & 0xffff) >>> 0;
}

/** zero insertion: a 0 after every five consecutive 1s */
export function stuff(bits: ArrayLike<number>): number[] {
    const out: number[] = [];
    let ones = 0;
    for (let i = 0; i < bits.length; i++) {
        const b = bits[i]! & 1;
        out.push(b);
        ones = b ? ones + 1 : 0;
        if (ones === 5) { out.push(0); ones = 0; }
    }
    return out;
}

/** the frame content (bytes as bits, least significant first) with its frame check sequence appended */
export function withFcs(content: ArrayLike<number>, fcs: Fcs): number[] {
    const out = Array.from(content as ArrayLike<number>);
    if (fcs !== "none") out.push(...lsbFirst(fcsOf(out, fcs), fcsBits(fcs)));
    return out;
}

/** one frame as sent: the content and its check sequence, zero-inserted when `stuffing`, and the closing flag. The caller sends the opening flag once. */
export function encodeFrame(content: ArrayLike<number>, fcs: Fcs, stuffing = true): number[] {
    const body = withFcs(content, fcs);
    return [...(stuffing ? stuff(body) : body), ...FLAG];
}

export interface Deframed {
    /** the bits between the flags, flag and inserted zeros removed, check sequence included */
    bits: number[];
    /** a whole number of bytes, and long enough for a check sequence */
    shaped: boolean;
    /** the check sequence matches (always true without one) */
    ok: boolean;
    /** the content, check sequence removed */
    content: number[];
}

/**
 * Finds the frames in a bit stream, a bit at a time. It hunts for a flag, then collects the bits up to the next flag,
 * dropping the zero that follows five 1s. Seven 1s abort the frame in progress.
 */
export class Deframer {
    private cur: number[] | null = null;
    private ones = 0;
    /** frames cut short by an abort, and runs of 1s that were not a flag nor a stuffed bit */
    aborts = 0;
    constructor(readonly fcs: Fcs = "crc16", readonly stuffing = true, private minContentBits = 0) { }
    reset() { this.cur = null; this.ones = 0; this.aborts = 0; }

    /** feeds bits; `frame` is called for each frame that closes (a flag with something between it and the last flag) */
    feed(bits: ArrayLike<number>, frame: (f: Deframed) => void) {
        for (let i = 0; i < bits.length; i++) {
            const b = bits[i]! & 1, cur = this.cur;
            if (!this.stuffing) { this.feedRaw(b, frame); continue; }
            if (b) {
                this.ones++;
                if (this.ones >= 7) { if (cur?.length) this.aborts++; this.cur = null; continue; }
                cur?.push(1);
            } else {
                const run = this.ones;
                this.ones = 0;
                if (run === 5) continue;                                          // an inserted zero
                if (run === 6) {                                                  // a flag: its six 1s and its first 0 were taken for data
                    if (cur) {
                        cur.length = Math.max(0, cur.length - 7);
                        if (cur.length) frame(this.shape(cur));
                    }
                    this.cur = [];
                    continue;
                }
                cur?.push(0);
            }
        }
    }
    /** without zero insertion a flag can only be found by its eight bits, wherever they fall */
    private tail: number[] = [];
    private feedRaw(b: number, frame: (f: Deframed) => void) {
        this.tail.push(b);
        if (this.tail.length > 8) this.tail.shift();
        const cur = this.cur;
        cur?.push(b);
        if (this.tail.length === 8 && FLAG.every((x, k) => this.tail[k] === x)) {
            if (cur) { cur.length = Math.max(0, cur.length - 8); if (cur.length) frame(this.shape(cur)); }
            this.cur = [];
            this.tail = [];
        }
    }
    private shape(bits: number[]): Deframed {
        const n = fcsBits(this.fcs), shaped = bits.length % 8 === 0 && bits.length >= n + Math.max(8, this.minContentBits);
        if (!shaped) return { bits, shaped, ok: false, content: [] };
        const content = bits.slice(0, bits.length - n);
        return { bits, shaped, ok: n === 0 || fcsOf(content, this.fcs) === fromLsb(bits, content.length, n), content };
    }
}
