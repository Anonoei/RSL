// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { checkParam, ParamSpec } from "@rsl/block";
import * as dsp from "@rsl/dsp";

const C = dsp.coding;
export const MODULATIONS = ["bpsk", "qpsk", "8psk", "16qam", "64qam"];
/** DVB-S2's codes: an outer BCH code and an inner LDPC code, on normal (64800 bits) or short (16200 bits) frames */
export const DVBS2_CODES = Object.keys(dsp.DVBS2).map(k => `dvbs2 ${k}`);
export const CODES = ["none", "repetition", "hamming", "conv 1/2", "conv 2/3", "conv 3/4", "conv 5/6", "conv 7/8", "rs 255,223", "rs 204,188", ...DVBS2_CODES];

interface S2 { c: dsp.S2Code; ldpc: InstanceType<typeof dsp.IraLdpc>; bch: InstanceType<typeof dsp.Bch> }
const s2Cache = new Map<string, S2>();
/** the DVB-S2 code of a code name ("dvbs2 normal 1/2"), built once (the check graph of a normal frame is large) */
function s2Code(name: string): S2 | null {
    if (!name.startsWith("dvbs2 ")) return null;
    let r = s2Cache.get(name);
    if (!r) {
        const key = name.slice(6), c = dsp.DVBS2[key]!, f = dsp.DVBS2_BCH[key.startsWith("short") ? "short" : "normal"];
        r = { c, ldpc: new dsp.IraLdpc(c.n, c.k, c.rows), bch: new dsp.Bch(f.m, f.poly, c.t) };
        s2Cache.set(name, r);
    }
    return r;
}

const ASM = 0x1acffc1d;
/** the frame sync word: the CCSDS attached sync marker, extended with PRBS-15 bits when it has to be longer */
export function syncBits(n: number): Uint8Array {
    const out = new Uint8Array(n);
    for (let i = 0; i < Math.min(n, 32); i++) out[i] = (ASM >>> (31 - i)) & 1;
    if (n > 32) out.set(dsp.scram.prbs(15, n - 32), 32);
    return out;
}

export interface Decoded {
    bits: Uint8Array;
    /** code symbols repaired (Reed-Solomon bytes; hard-decision disagreements for other codes) */
    corrected: number;
    /** the decoder knows the frame is bad (Reed-Solomon failure or CRC mismatch) */
    failed: boolean;
    /** of an LDPC code: iterations taken, and the failing parity checks before the first and after each */
    iterations?: number;
    unsatisfied?: number[];
}

/**
 * The frame structure that transmitter and receiver agree on: modulation, code, interleaver and sync word. One object
 * is shared by all the blocks of a link; changing a parameter makes them start over on a frame boundary.
 *
 * One frame carries `infoBits` data bits (plus 16 CRC bits when enabled), coded, zero-padded to whole symbols, and is
 * preceded by `syncSymbols` known symbols.
 */
export class LinkFormat {
    static params: ParamSpec[] = [
        { name: "modulation", level: "basic" as const, label: "Modulation", type: "enum", default: "qpsk", options: MODULATIONS },
        { name: "code", level: "basic" as const, label: "Forward error correction", type: "enum", default: "none", options: CODES },
        { name: "infoBits", level: "advanced" as const, label: "Data bits per frame", type: "int", default: 1784, unit: "bits", min: 8, max: 100000 },
        { name: "interleaveDepth", level: "basic" as const, label: "Interleaver depth (1 = off)", type: "int", default: 1, min: 1, max: 1024 },
        { name: "syncSymbols", level: "advanced" as const, label: "Sync word length", type: "int", default: 32, unit: "symbols", min: 8, max: 256 },
        { name: "crc", level: "basic" as const, label: "CRC-16 per frame", type: "bool", default: false },
    ];
    params: Record<string, number | boolean | string> = {};
    /** increases on every change */
    version = 0;
    private rsCache = new Map<string, InstanceType<typeof C.ReedSolomon>>();

    constructor(params: Record<string, number | boolean | string> = {}) {
        for (const s of LinkFormat.params) this.params[s.name] = s.default;
        for (const [k, v] of Object.entries(params)) this.set(k, v);
        this.version = 0;
    }
    specs() { return LinkFormat.params; }
    set(name: string, value: number | boolean | string): this {
        const spec = LinkFormat.params.find(s => s.name === name);
        if (!spec) throw new Error(`LinkFormat: unknown parameter '${name}'`);
        checkParam(spec, value);
        if (this.params[name] !== value) { this.params[name] = value; this.version++; }
        return this;
    }

    get constellation() { return dsp.constellation(String(this.params.modulation)); }
    get bitsPerSymbol() { return this.constellation.bitsPerSymbol; }
    get code() { return String(this.params.code); }
    private get s2() { return s2Code(this.code); }
    /** data bits per frame; a DVB-S2 code has a frame size of its own (the BBFRAME) and takes no CRC of ours */
    get infoBits() { return this.s2 ? this.s2.c.kbch : this.params.infoBits as number; }
    /** data bits plus CRC */
    get messageBits() { return this.infoBits + (this.params.crc && !this.s2 ? 16 : 0); }
    private get rs() {
        const m = /^rs (\d+),(\d+)$/.exec(this.code);
        if (!m) return null;
        let r = this.rsCache.get(this.code);
        if (!r) { r = new C.ReedSolomon(Number(m[1]), Number(m[2])); this.rsCache.set(this.code, r); }
        return r;
    }
    /** bits out of the encoder, before padding */
    get codeBits(): number {
        const n = this.messageBits, code = this.code, rs = this.rs;
        if (this.s2) return this.s2.c.n;
        if (rs) { const bytes = Math.ceil(n / 8); return 8 * (bytes + rs.parity * Math.ceil(bytes / rs.k)); }
        if (code === "repetition") return 3 * n;
        if (code === "hamming") return 7 * Math.ceil(n / 4);
        if (code.startsWith("conv ")) return C.convLength(n, code.slice(5) as "1/2");
        return n;
    }
    /** payload bits per frame on the channel (a whole number of symbols) */
    get channelBits() { return Math.ceil(this.codeBits / this.bitsPerSymbol) * this.bitsPerSymbol; }
    get syncSymbols() { return this.params.syncSymbols as number; }
    get payloadSymbols() { return this.channelBits / this.bitsPerSymbol; }
    get frameSymbols() { return this.syncSymbols + this.payloadSymbols; }
    get frameBits() { return this.frameSymbols * this.bitsPerSymbol; }
    /** data bits per channel bit, counting every overhead */
    get efficiency() { return this.infoBits / this.frameBits; }

    get syncWord() { return syncBits(this.syncSymbols * this.bitsPerSymbol); }
    /** the sync word as constellation symbols (cf64) */
    syncReference() { return dsp.map(this.syncWord, this.constellation); }

    get permutation() { return C.interleaverPermutation(this.channelBits, this.params.interleaveDepth as number); }

    /** `infoBits` data bits to `channelBits` channel bits */
    encode(info: ArrayLike<number>): Uint8Array {
        let msg = Uint8Array.from(info as ArrayLike<number>);
        if (this.params.crc && !this.s2) {
            const c = C.crc16(msg), m = new Uint8Array(msg.length + 16);
            m.set(msg);
            for (let i = 0; i < 16; i++) m[msg.length + i] = (c >> (15 - i)) & 1;
            msg = m;
        }
        return this.encodeMessage(msg);
    }

    /** `messageBits` (data and CRC) to `channelBits` channel bits */
    private encodeMessage(msg: Uint8Array): Uint8Array {
        const code = this.code, rs = this.rs, s2 = this.s2;
        let coded: Uint8Array;
        if (s2) coded = s2.ldpc.encode(s2.bch.encode(msg));
        else if (rs) {
            const padded = new Uint8Array(8 * Math.ceil(msg.length / 8));
            padded.set(msg);
            const bytes = C.packBytes(padded), out: number[] = [];
            for (let i = 0; i < bytes.length; i += rs.k) for (const b of rs.encode(bytes.subarray(i, i + rs.k))) out.push(b);
            coded = C.unpackBytes(out);
        } else if (code === "repetition") coded = C.repetitionEncode(msg, 3);
        else if (code === "hamming") { const p = new Uint8Array(4 * Math.ceil(msg.length / 4)); p.set(msg); coded = C.hammingEncode(p); }
        else if (code.startsWith("conv ")) coded = C.convEncode(msg, code.slice(5) as "1/2");
        else coded = msg;
        const out = new Uint8Array(this.channelBits);
        out.set(coded);
        return out;
    }

    /** `channelBits` soft values to `infoBits` data bits */
    decode(llr: ArrayLike<number>): Decoded {
        const n = this.messageBits, code = this.code, rs = this.rs;
        const x = Float32Array.from(llr as ArrayLike<number>).subarray(0, this.codeBits);
        let msg: Uint8Array, corrected = 0, failed = false, ldpc: { iterations: number; unsatisfied: number[] } | undefined;
        const s2 = this.s2;
        if (s2) {
            // inner LDPC (soft), then the outer BCH code on what it decided
            const inner = s2.ldpc.decode(x), outer = s2.bch.decode(inner.bits.subarray(0, s2.c.k));
            failed = !inner.ok || outer.errors < 0;
            ldpc = { iterations: inner.iterations, unsatisfied: inner.unsatisfied };
            msg = outer.bits.subarray(0, s2.c.kbch);
            const again = this.encodeMessage(msg);
            for (let i = 0; i < x.length; i++) if (x[i] !== 0 && (x[i]! < 0 ? 1 : 0) !== again[i]) corrected++;
        } else if (rs) {
            const bytes = C.packBytes(C.hardDecision(x)), out: number[] = [];
            for (let i = 0; i < bytes.length; i += rs.n) {
                const r = rs.decode(bytes.subarray(i, i + rs.n));
                if (r.errors < 0) failed = true; else corrected += r.errors;
                for (const b of r.data) out.push(b);
            }
            msg = C.unpackBytes(out).subarray(0, n);
        } else {
            if (code === "repetition") msg = C.repetitionDecode(x, 3);
            else if (code === "hamming") msg = C.hammingDecode(x).subarray(0, n);
            else if (code.startsWith("conv ")) msg = C.viterbiDecode(x, n, code.slice(5) as "1/2");
            else msg = C.hardDecision(x);
            if (code !== "none") {
                const again = this.encodeMessage(msg);
                for (let i = 0; i < x.length; i++) if (x[i] !== 0 && (x[i]! < 0 ? 1 : 0) !== again[i]) corrected++;
            }
        }
        const bits = msg.slice(0, this.infoBits);
        if (this.params.crc && !s2) {
            let sent = 0;
            for (let i = 0; i < 16; i++) sent = (sent << 1) | msg[this.infoBits + i]!;
            failed ||= sent !== C.crc16(bits);
        }
        return { bits, corrected, failed, ...ldpc };
    }
}
