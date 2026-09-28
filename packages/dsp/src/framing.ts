// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Ways to put a packet on a bit stream, and to take it off again. A format wraps the packet's bytes (the "info": a
 * sequence number and the payload) in what the link layer adds, and a parser finds the frames in the bits that arrive.
 *
 *  hdlc       bit-synchronous: 0x7E flags, zero insertion, FCS-16 or FCS-32 (ISO 13239; see ./hdlc)
 *  ppp-async  byte-synchronous HDLC-like: 0x7E flags, byte escape 0x7D with XOR 0x20, FCS-16 (RFC 1662)
 *  slip       END bytes 0xC0, escapes 0xDB 0xDC / 0xDB 0xDD, no check (RFC 1055)
 *  ethernet   preamble, start-of-frame delimiter, addresses, length, padding, FCS-32 (IEEE 802.3)
 *  mpegts     188-byte packets from a 0x47 sync byte, null packets as idle (ISO 13818-1)
 *  atm        53-byte cells, a 5-byte header with an 8-bit header check, delineated by that check (ITU-T I.432)
 *
 * Byte-oriented formats send bytes least significant bit first (as serial lines do) except MPEG-TS and ATM (most
 * significant first, as in their standards). Bytes are only ever found at the alignment that the delimiter gives.
 */
import * as H from "./hdlc";

export type Framing = "hdlc" | "ppp-async" | "slip" | "ethernet" | "mpegts" | "atm";
export const FRAMINGS: Framing[] = ["hdlc", "ppp-async", "slip", "ethernet", "mpegts", "atm"];

export interface FrameOptions {
    fcs: H.Fcs;
    stuffing: boolean;
    /** idle units between frames: flags, END bytes, idle bytes, null packets or idle cells, by the format */
    gap: number;
    address: number;
    control: number;
}

export interface Parsed {
    /** a frame of the right shape was found */
    shaped: boolean;
    /** its check passed (always true where the format has none) */
    ok: boolean;
    /** the packet bits: sequence number and payload */
    info: number[];
}

export interface Format {
    /** bits sent once at the start */
    start(o: FrameOptions): number[];
    /** one frame for these info bits, with its closing delimiter and the idle after it */
    frame(info: number[], o: FrameOptions): number[];
    /** the info size the format needs, in bytes, for a payload of this many bytes (fixed-size formats force theirs) */
    infoBytes(payloadBytes: number): number;
    parser(o: FrameOptions): { feed(bits: ArrayLike<number>, out: (p: Parsed) => void): void; reset(): void; aborts: number };
}

// ---- bytes and bits
const lsb = (bytes: ArrayLike<number>) => { const o: number[] = []; for (let i = 0; i < bytes.length; i++) o.push(...H.lsbFirst(bytes[i]!, 8)); return o; };
const msb = (bytes: ArrayLike<number>) => { const o: number[] = []; for (let i = 0; i < bytes.length; i++) for (let k = 7; k >= 0; k--) o.push((bytes[i]! >> k) & 1); return o; };
function toBytes(bits: ArrayLike<number>, first: "lsb" | "msb"): number[] {
    const o: number[] = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) {
        let v = 0;
        for (let k = 0; k < 8; k++) v |= (bits[i + k]! & 1) << (first === "lsb" ? k : 7 - k);
        o.push(v);
    }
    return o;
}
const infoBytesOf = (info: ArrayLike<number>) => toBytes(info, "lsb");

// ---- HDLC
const hdlc: Format = {
    start: () => [...H.FLAG],
    frame(info, o) {
        const out = H.encodeFrame([...H.lsbFirst(o.address, 8), ...H.lsbFirst(o.control, 8), ...info], o.fcs, o.stuffing);
        for (let i = 0; i < o.gap; i++) out.push(...H.FLAG);
        return out;
    },
    infoBytes: n => n + 2,
    parser(o) {
        const d = new H.Deframer(o.fcs, o.stuffing);
        return {
            get aborts() { return d.aborts; },
            reset: () => d.reset(),
            feed(bits, out) {
                d.feed(bits, f => out(f.shaped && f.content.length >= 16 ? { shaped: true, ok: f.ok, info: f.content.slice(16) } : { shaped: false, ok: false, info: [] }));
            },
        };
    },
};

// ---- byte-delimited formats: PPP in async framing, SLIP
interface ByteSpec { flag: number; escape: number; xor: number; escaped: (b: number) => boolean; unescape: (b: number) => number | null; maxBytes: number }

/** a byte stream with a delimiter byte: found at any bit position while hunting, then taken a byte at a time */
function byteParser(spec: ByteSpec, frame: (bytes: number[]) => Parsed | null) {
    const flagBits = H.lsbFirst(spec.flag, 8);
    let aligned = false, window = 0, count = 0, acc = 0, nbits = 0, cur: number[] = [], esc = false, bad = false, fails = 0, aborts = 0;
    const end = (out: (p: Parsed) => void) => {
        if (cur.length) {
            const p = bad || esc ? null : frame(cur);
            if (p) { out(p); fails = p.ok && p.shaped ? 0 : fails + 1; } else { out({ shaped: false, ok: false, info: [] }); fails++; aborts++; }
        }
        cur = []; esc = false; bad = false;
        // a run of frames that fail is a sign that the byte alignment is off: look for a delimiter again
        if (fails >= 4) { aligned = false; fails = 0; count = 0; }
    };
    return {
        get aborts() { return aborts; },
        reset() { aligned = false; window = 0; count = 0; acc = 0; nbits = 0; cur = []; esc = false; bad = false; fails = 0; aborts = 0; },
        feed(bits: ArrayLike<number>, out: (p: Parsed) => void) {
            for (let i = 0; i < bits.length; i++) {
                const b = bits[i]! & 1;
                if (!aligned) {
                    window = ((window >> 1) | (b << 7)) & 0xff;
                    if (++count >= 8 && window === spec.flag) { aligned = true; acc = 0; nbits = 0; cur = []; esc = false; bad = false; }
                    continue;
                }
                acc |= b << nbits;
                if (++nbits < 8) continue;
                const byte = acc;
                acc = 0; nbits = 0;
                if (byte === spec.flag) { end(out); continue; }
                if (esc) {
                    const u = spec.unescape(byte);
                    if (u === null) bad = true; else cur.push(u);
                    esc = false;
                } else if (byte === spec.escape) esc = true;
                else cur.push(byte);
                if (cur.length > spec.maxBytes) { cur = []; bad = true; aligned = false; count = 0; aborts++; }
            }
        },
    };
}

const PPP: ByteSpec = {
    flag: 0x7e, escape: 0x7d, xor: 0x20, escaped: b => b < 0x20 || b === 0x7d || b === 0x7e,
    unescape: b => (b ^ 0x20) & 0xff, maxBytes: 2000,
};
const pppAsync: Format = {
    start: () => lsb([0x7e]),
    infoBytes: n => n + 2,
    frame(info, o) {
        // address, control, protocol (0x0021, IP), the info, FCS-16 (least significant byte first)
        const body = [o.address, o.control, 0x00, 0x21, ...infoBytesOf(info)];
        const fcs = H.fcsOf(lsb(body), "crc16");
        const raw = [...body, fcs & 0xff, fcs >> 8], out: number[] = [];
        for (const b of raw) { if (PPP.escaped(b)) out.push(0x7d, b ^ 0x20); else out.push(b); }
        out.push(0x7e);
        for (let i = 0; i < o.gap; i++) out.push(0x7e);
        return lsb(out);
    },
    parser(o) {
        return byteParser(PPP, bytes => {
            if (bytes.length < 8) return { shaped: false, ok: false, info: [] };
            const body = bytes.slice(0, -2), fcs = bytes[bytes.length - 2]! | (bytes[bytes.length - 1]! << 8);
            const ok = H.fcsOf(lsb(body), "crc16") === fcs && body[0] === o.address && body[1] === o.control;
            return { shaped: true, ok, info: lsb(body.slice(4)) };
        });
    },
};

const SLIP: ByteSpec = { flag: 0xc0, escape: 0xdb, xor: 0, escaped: b => b === 0xc0 || b === 0xdb, unescape: b => b === 0xdc ? 0xc0 : b === 0xdd ? 0xdb : null, maxBytes: 2000 };
const slip: Format = {
    start: () => lsb([0xc0]),
    infoBytes: n => n + 2,
    frame(info, o) {
        const out: number[] = [];
        for (const b of infoBytesOf(info)) { if (b === 0xc0) out.push(0xdb, 0xdc); else if (b === 0xdb) out.push(0xdb, 0xdd); else out.push(b); }
        out.push(0xc0);
        for (let i = 0; i < o.gap; i++) out.push(0xc0);
        return lsb(out);
    },
    parser: () => byteParser(SLIP, bytes => ({ shaped: true, ok: true, info: lsb(bytes) })),
};

// ---- Ethernet
const PREAMBLE = [...Array(7).fill(0x55), 0xd5];
const MAC_DST = [0x02, 0, 0, 0, 0, 0x01], MAC_SRC = [0x02, 0, 0, 0, 0, 0x02], IPG = 12;
const MIN_PAYLOAD = 46;
const ethernet: Format = {
    start: () => [],
    infoBytes: n => Math.max(n + 2, MIN_PAYLOAD),
    frame(info, o) {
        const data = infoBytesOf(info), len = data.length;
        const body = [...MAC_DST, ...MAC_SRC, len >> 8, len & 0xff, ...data, ...Array(Math.max(0, MIN_PAYLOAD - len)).fill(0)];
        const bits = lsb(body), fcs = H.fcsOf(bits, "crc32");
        return [...lsb(PREAMBLE), ...bits, ...H.lsbFirst(fcs, 32), ...Array((IPG + o.gap) * 8).fill(0)];
    },
    parser() {
        // the start-of-frame delimiter with the preamble before it, then the length says where the frame ends
        const sync = lsb(PREAMBLE).slice(-24);
        let buf: number[] = [], state: "hunt" | "frame" = "hunt", need = 0, aborts = 0;
        return {
            get aborts() { return aborts; },
            reset() { buf = []; state = "hunt"; need = 0; aborts = 0; },
            feed(bits: ArrayLike<number>, out: (p: Parsed) => void) {
                for (let i = 0; i < bits.length; i++) {
                    buf.push(bits[i]! & 1);
                    if (state === "hunt") {
                        if (buf.length > 24) buf.shift();
                        if (buf.length === 24 && sync.every((x, k) => buf[k] === x)) { state = "frame"; buf = []; need = 0; }
                        continue;
                    }
                    if (!need && buf.length === 14 * 8) {
                        const length = (toBytes(buf.slice(96, 104), "lsb")[0]! << 8) | toBytes(buf.slice(104, 112), "lsb")[0]!;
                        if (length > 1500) { out({ shaped: false, ok: false, info: [] }); aborts++; state = "hunt"; buf = []; continue; }
                        need = (14 + Math.max(MIN_PAYLOAD, length) + 4) * 8;
                    }
                    if (need && buf.length === need) {
                        const bodyBits = buf.slice(0, need - 32), length = (toBytes(buf.slice(96, 104), "lsb")[0]! << 8) | toBytes(buf.slice(104, 112), "lsb")[0]!;
                        const ok = H.fcsOf(bodyBits, "crc32") === H.fromLsb(buf, need - 32, 32);
                        out({ shaped: true, ok, info: buf.slice(112, 112 + length * 8) });
                        state = "hunt"; buf = []; need = 0;
                    }
                }
            },
        };
    },
};

// ---- MPEG transport stream
const TS = 188, TS_SYNC = 0x47;
const mpegts: Format = {
    start: () => [],
    infoBytes: () => TS - 4,
    frame(info, o) {
        const data = infoBytesOf(info);
        const packet = [TS_SYNC, 0x01, 0x00, 0x10, ...data];                             // PID 0x100, payload only, continuity counter 0
        const nulls = [TS_SYNC, 0x1f, 0xff, 0x10, ...Array(TS - 4).fill(0xff)];
        return msb([...packet, ...Array(o.gap * TS).fill(0).map((_, i) => nulls[i % TS]!)]);
    },
    parser() {
        let buf: number[] = [], locked = false, aborts = 0;
        const sync = msb([TS_SYNC]);
        const at = (b: number[], p: number) => p + 8 <= b.length && sync.every((x, k) => b[p + k] === x);
        return {
            get aborts() { return aborts; },
            reset() { buf = []; locked = false; aborts = 0; },
            feed(bits: ArrayLike<number>, out: (p: Parsed) => void) {
                for (let i = 0; i < bits.length; i++) buf.push(bits[i]! & 1);
                const P = TS * 8;
                for (;;) {
                    if (!locked) {
                        // lock on a sync byte that comes again one and two packets later
                        let p = 0;
                        while (p + 2 * P + 8 <= buf.length && !(at(buf, p) && at(buf, p + P) && at(buf, p + 2 * P))) p++;
                        if (p + 2 * P + 8 > buf.length) { buf = buf.slice(Math.max(0, p)); return; }
                        buf = buf.slice(p); locked = true;
                    }
                    if (buf.length < P + 8) return;
                    if (!at(buf, 0)) { locked = false; aborts++; out({ shaped: false, ok: false, info: [] }); buf = buf.slice(1); continue; }
                    const bytes = toBytes(buf.slice(0, P), "msb"), pid = ((bytes[1]! & 0x1f) << 8) | bytes[2]!;
                    buf = buf.slice(P);
                    if (pid !== 0x1fff) out({ shaped: true, ok: true, info: lsb(bytes.slice(4)) });
                }
            },
        };
    },
};

// ---- ATM cells
const CELL = 53, ATM_PAYLOAD = 48;
/** the header check: CRC-8 (x^8 + x^2 + x + 1) of the first four header bytes, with 0x55 added */
export function atmHec(header: ArrayLike<number>): number {
    let c = 0;
    for (let i = 0; i < 4; i++) {
        c ^= header[i]!;
        for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
    }
    return c ^ 0x55;
}
const atm: Format = {
    start: () => [],
    infoBytes: () => ATM_PAYLOAD,
    frame(info, o) {
        const header = [0x00, 0x10, 0x00, 0x10], cell = [...header, atmHec(header), ...infoBytesOf(info)];
        const idle = [0x00, 0x00, 0x00, 0x01, atmHec([0, 0, 0, 1]), ...Array(ATM_PAYLOAD).fill(0x6a)];
        return msb([...cell, ...Array(o.gap).fill(idle).flat()]);
    },
    parser() {
        // delineation by the header check: find five bytes whose last is the check of the first four, then expect it again one cell later
        let buf: number[] = [], locked = false, aborts = 0, streak = 0;
        const okAt = (p: number) => { if (p + 40 > buf.length) return false; const h = toBytes(buf.slice(p, p + 40), "msb"); return atmHec(h) === h[4]; };
        return {
            get aborts() { return aborts; },
            reset() { buf = []; locked = false; aborts = 0; streak = 0; },
            feed(bits: ArrayLike<number>, out: (p: Parsed) => void) {
                for (let i = 0; i < bits.length; i++) buf.push(bits[i]! & 1);
                const P = CELL * 8;
                for (;;) {
                    if (!locked) {
                        let p = 0;
                        while (p + 3 * P + 40 <= buf.length && !(okAt(p) && okAt(p + P) && okAt(p + 2 * P) && okAt(p + 3 * P))) p++;
                        if (p + 3 * P + 40 > buf.length) { buf = buf.slice(p); return; }
                        buf = buf.slice(p); locked = true; streak = 0;
                    }
                    if (buf.length < P) return;
                    const bytes = toBytes(buf.slice(0, P), "msb"), good = atmHec(bytes) === bytes[4];
                    buf = buf.slice(P);
                    if (!good) { out({ shaped: false, ok: false, info: [] }); if (++streak >= 7) { locked = false; aborts++; } continue; }
                    streak = 0;
                    if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 1) continue;         // an idle cell
                    out({ shaped: true, ok: true, info: lsb(bytes.slice(5)) });
                }
            },
        };
    },
};

const FORMATS: Record<Framing, Format> = { hdlc, "ppp-async": pppAsync, slip, ethernet, mpegts, atm };
export const format = (name: Framing): Format => FORMATS[name];
