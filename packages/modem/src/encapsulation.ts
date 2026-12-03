// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Encapsulation: numbered packets wrapped in HDLC frames (flags, zero insertion after five 1s, a frame check sequence),
 * and the deframer that takes them apart again at the far end. What the link does to the bits becomes what a network
 * sees: frames that fail their check, frames whose flags were hit, frames that never arrive, and the errors that a short
 * or missing check lets through.
 */
import { Source, Block, Description, Frame, Scene, ParamSpec, makeMeta, withMeta } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import { Trace } from "./util";

const H = dsp.hdlc;
const F = dsp.framing;
type Fcs = dsp.hdlc.Fcs;

const FRAMING: ParamSpec[] = [
    { name: "framing", level: "basic" as const, label: "Framing", type: "enum", default: "hdlc", options: [...F.FRAMINGS] },
    { name: "payloadBytes", level: "basic" as const, label: "Payload", type: "int", default: 32, unit: "bytes", min: 1, max: 1024 },
    { name: "fcs", level: "advanced" as const, label: "Frame check sequence (HDLC)", type: "enum", default: "crc16", options: ["none", "crc16", "crc32"] },
    { name: "stuffing", level: "advanced" as const, label: "Bit stuffing (HDLC)", type: "bool", default: true },
    { name: "gapFlags", level: "expert" as const, label: "Idle between frames", type: "int", default: 0, unit: "units", min: 0, max: 1000 },
    { name: "address", level: "expert" as const, label: "Address (HDLC, PPP)", type: "int", default: 0xff, min: 0, max: 255 },
    { name: "control", level: "expert" as const, label: "Control (HDLC, PPP)", type: "int", default: 0x03, min: 0, max: 255 },
    { name: "seed", level: "expert" as const, label: "Payload seed", type: "int", default: 1, min: 0 },
];

interface Cfg { framing: dsp.framing.Framing; payloadBytes: number; fcs: Fcs; stuffing: boolean; gapFlags: number; address: number; control: number; seed: number }
const cfgOf = (get: (n: string) => unknown): Cfg => ({
    framing: get("framing") as dsp.framing.Framing, payloadBytes: get("payloadBytes") as number, fcs: get("fcs") as Fcs, stuffing: !!get("stuffing"), gapFlags: get("gapFlags") as number,
    address: get("address") as number, control: get("control") as number, seed: get("seed") as number,
});
const optsOf = (c: Cfg): dsp.framing.FrameOptions => ({ fcs: c.fcs, stuffing: c.stuffing, gap: c.gapFlags, address: c.address, control: c.control });
/** the payload a frame carries: formats with a fixed frame size take theirs, whatever was asked for */
const payloadBytesOf = (c: Cfg) => F.format(c.framing).infoBytes(c.payloadBytes) - 2;

/** the payload bits of packet `seq` (the sequence number wraps at 65536, and so does the payload) */
function payloadOf(seq: number, c: Cfg): Uint8Array {
    const rng = new dsp.RNG((c.seed * 0x9e3779b1 + (seq & 0xffff)) >>> 0), out = new Uint8Array(payloadBytesOf(c) * 8);
    for (let i = 0; i < out.length; i++) out[i] = rng.nextU32() >>> 31;
    return out;
}
/** the packet: its sequence number and payload, bytes least significant bit first */
function infoOf(seq: number, c: Cfg): number[] {
    return [...H.lsbFirst(seq & 0xffff, 16), ...payloadOf(seq, c)];
}
/** frame `seq` as sent: the packet in the format's frame, with its closing delimiter and the idle after it */
export function frameBits(seq: number, c: Cfg): number[] {
    return F.format(c.framing).frame(infoOf(seq, c), optsOf(c));
}

/** where every frame ends in the stream, which the receiver needs for delays and counts (the length of a frame depends on its bits) */
class Layout {
    private ends: number[] = [];
    private key = "";
    private gapBits = 0;
    constructor(private c: Cfg) { }
    use(c: Cfg) {
        const key = JSON.stringify(c);
        if (key !== this.key) {
            this.key = key; this.c = c; this.ends = [];
            const f = F.format(c.framing), info = infoOf(0, c);
            this.gapBits = f.frame(info, optsOf(c)).length - f.frame(info, { ...optsOf(c), gap: 0 }).length;
        }
    }
    /** the bit just after frame k, closing delimiter and idle included */
    end(k: number): number {
        const start = F.format(this.c.framing).start(optsOf(this.c)).length;
        while (this.ends.length <= k) this.ends.push((this.ends.length ? this.ends[this.ends.length - 1]! : start) + frameBits(this.ends.length, this.c).length);
        return this.ends[k]!;
    }
    /** the bit at which frame k has been sent in full (the idle after it is not needed) */
    closed(k: number): number { return this.end(k) - this.gapBits; }
    /** how many frames have been completely sent after `bits` bits */
    sentBy(bits: number): number {
        let n = 0;
        while (this.closed(n) <= bits) n++;
        return n;
    }
}

/** sends numbered packets, each in an HDLC frame, flags between them, at a bit rate */
export class Encapsulator extends Source {
    static override params: ParamSpec[] = [
        { name: "bitRate", level: "basic" as const, label: "Bit rate", type: "number", default: 1e6, unit: "bit/s", min: 1 },
        ...FRAMING,
    ];
    private cur: number[] = [];
    private off = 0;
    private first = true;
    private seq = 0;
    private pos = 0;
    private lineBits = 0;
    reset() { this.cur = []; this.first = true; this.off = 0; this.seq = 0; this.pos = 0; this.lineBits = 0; }
    generate(n: number): Frame {
        const data = ndarray._raw(dt.ui8, [n]), c = cfgOf(k => this.params[k]);
        if (this.first) { this.cur = F.format(c.framing).start(optsOf(c)); this.first = false; }
        for (let i = 0; i < n; i++) {
            if (this.off >= this.cur.length) { this.cur = frameBits(this.seq++, c); this.off = 0; }
            data.data[i] = this.cur[this.off++]!;
        }
        this.lineBits += n;
        const meta = makeMeta({ Fs: this.num("bitRate"), pos: this.pos, domain: "bits" });
        this.pos += n;
        return { data, meta };
    }
    /** the share of the bits sent that is payload: what the flags, headers, check sequences and inserted zeros cost */
    get efficiency() {
        const c = cfgOf(k => this.params[k]), frame = frameBits(0, c).length;
        return (payloadBytesOf(c) * 8) / frame;
    }
    readings(): Array<[string, string, string]> {
        const e = this.efficiency;
        return [["Payload share of the line", `${(e * 100).toFixed(1)} %`, "encEfficiency"], ["Payload rate", `${(e * this.num("bitRate") / 1e3).toFixed(1)} kbit/s`, "encPayloadRate"]];
    }
    describe(): Description {
        return {
            name: "Encapsulator",
            summary: "Numbered packets in frames of one of several formats: HDLC (flags, a 0 inserted after every five 1s, a frame check sequence), PPP in async framing (byte escapes), SLIP, Ethernet (preamble, length, padding, CRC-32), MPEG transport stream packets or ATM cells. The deframer at the far end takes them apart.",
            equations: ["HDLC frame = flag 01111110 + address + control + sequence(16) + payload + FCS + flag", "zero insertion: a 0 after every five 1s", "FCS: CRC-16/X.25 or CRC-32, sent least significant bit first", "ATM header check = CRC-8 (x^8 + x^2 + x + 1) of four bytes, plus 0x55"],
            references: ["ISO/IEC 13239", "ITU-T X.25", "RFC 1662", "RFC 1055", "IEEE 802.3", "ISO/IEC 13818-1", "ITU-T I.432"],
        };
    }
}

/**
 * Takes the frames apart. Inputs: [received], or [sent, received] to count the frames sent and measure the latency. It
 * finds the frames by their flags, takes the inserted zeros out, checks the frame check sequence and passes the payload of
 * the frames that pass it on. A frame that fails its check arrived damaged; a sequence number that never turns up was
 * lost; a frame that passes its check but is wrong (no check, or a damaged frame that happens to fit) was an undetected
 * error. It has to be set up like the encapsulator it receives from.
 */
export class Deframer extends Block {
    static override minIn = 1;
    static override maxIn = 2;
    static override params: ParamSpec[] = [...FRAMING];
    private layout = new Layout(cfgOf(() => 0));
    private parser = F.format("hdlc").parser(optsOf(cfgOf(() => 0)));
    private deKey = "";
    private sentBits = 0;
    private fs = 0;
    private txDelay = 0;
    private maxSeq = -1;
    private firstSeq: number | null = null;
    private latencies = 0;
    private pos = 0;
    stats = { good: 0, corrupt: 0, lost: 0, sent: 0, latencyS: 0, maxLatencyS: 0, rejected: 0, undetected: 0, aborts: 0, seen: 0 };
    /** latency of each frame received, and the share lost so far */
    readonly trace = new Trace();
    reset() { this.sentBits = 0; this.pos = 0; this.deKey = ""; this.clearStats(); }
    clearStats() {
        this.trace.clear();
        this.stats = { good: 0, corrupt: 0, lost: 0, sent: 0, latencyS: 0, maxLatencyS: 0, rejected: 0, undetected: 0, aborts: 0, seen: 0 };
        this.latencies = 0; this.maxSeq = -1; this.firstSeq = null;
    }
    get lossRatio() { const total = this.stats.good + this.stats.corrupt + this.stats.lost; return total ? (this.stats.corrupt + this.stats.lost) / total : NaN; }

    process(inputs: Scene[]): Scene {
        const c = cfgOf(k => this.params[k]), key = JSON.stringify(c);
        if (key !== this.deKey) {
            this.deKey = key;
            this.parser = F.format(c.framing).parser(optsOf(c));
            this.layout.use(c);
        }
        const sent = inputs.length > 1 ? inputs[0]! : [], rx = inputs[inputs.length - 1]![0];
        for (const f of sent) { this.sentBits += f.data.size; this.fs = f.meta.Fs; this.txDelay = f.meta.delay; }
        if (!rx) return [];
        const need = 16 + payloadBytesOf(c) * 8, out: number[] = [];
        this.parser.feed(rx.data.data as ArrayLike<number>, f => {
            this.stats.seen++;
            if (this.firstSeq === null && !(f.shaped && f.ok)) return;                  // the link is not up yet: this is noise between false flags
            const fine = f.shaped && f.info.length === need;
            if (!fine || !f.ok) { this.stats.corrupt++; this.stats.rejected++; return; }
            const seq16 = H.fromLsb(f.info, 0, 16), full = this.unwrap(seq16);
            const truth = infoOf(full, c);
            if (truth.some((b, k) => b !== f.info[k])) {
                if (this.firstSeq === null) return;
                this.stats.corrupt++; this.stats.undetected++;                           // passed the check, but is not what was sent
                for (let k = 16; k < f.info.length; k++) out.push(f.info[k]!);
                return;
            }
            this.firstSeq ??= full;
            this.maxSeq = Math.max(this.maxSeq, full);
            this.stats.good++;
            if (this.fs && this.sentBits > 0) {
                const tNow = this.sentBits / this.fs, sentAt = this.layout.closed(full) / this.fs;
                const latency = Math.max(0, tNow - sentAt + (rx.meta.delay - this.txDelay));
                this.latencies++;
                this.stats.latencyS += (latency - this.stats.latencyS) / this.latencies;
                this.trace.push("latency (ms)", latency * 1e3);
                this.stats.maxLatencyS = Math.max(this.stats.maxLatencyS, latency);
            }
            for (let k = 16; k < f.info.length; k++) out.push(f.info[k]!);
        });
        this.stats.aborts = this.parser.aborts;
        this.stats.sent = this.sentBits ? this.layout.sentBy(this.sentBits) : 0;
        this.stats.lost = this.firstSeq === null ? 0 : Math.max(0, this.maxSeq - this.firstSeq + 1 - this.stats.good - this.stats.rejected);
        if (this.firstSeq !== null) this.trace.push("loss (%)", 100 * this.lossRatio);
        if (!out.length) return [];
        const data = ndarray._raw(dt.ui8, [out.length]);
        data.data.set(out);
        const frame = { data, meta: withMeta(rx.meta, { pos: this.pos, domain: "bits" }) };
        this.pos += out.length;
        return [frame];
    }
    /** the sequence number is 16 bits and wraps; take the one nearest to the frames seen so far */
    private unwrap(seq16: number): number {
        const near = this.maxSeq < 0 ? 0 : this.maxSeq + 1;
        return seq16 + 65536 * Math.round((near - seq16) / 65536);
    }
    readings(): Array<[string, string, string]> {
        const s = this.stats, ms = (v: number) => `${(v * 1e3).toFixed(1)} ms`;
        return [["Frames sent", s.sent ? String(s.sent) : "-", "pktSent"], ["Frames seen (any)", String(s.seen), "frmSeen"], ["Received intact", String(s.good), "pktGood"], ["Rejected (check failed)", String(s.rejected), "frmRejected"],
            ["Passed the check, but wrong", String(s.undetected), "frmUndetected"], ["Aborted", String(s.aborts), "frmAborts"], ["Lost", String(s.lost), "pktLost"],
            ["Packet loss", this.lossRatio >= 0 ? `${(this.lossRatio * 100).toFixed(2)} %` : "-", "pktLoss"], ["Latency (mean / worst)", s.good && s.latencyS > 0 ? `${ms(s.latencyS)} / ${ms(s.maxLatencyS)}` : "-", "pktLatency"]];
    }
    describe(): Description {
        return {
            name: "Deframer",
            summary: "Finds the frames in the bits that arrive (by flags, delimiters, a sync byte, a preamble or a header check, as the format has them), takes off what the format added, checks what it can check and passes on the payload. It counts frames that fail the check, frames that pass it but are wrong, aborted frames and frames that never arrive.",
            equations: ["HDLC: a run of five 1s is followed by an inserted 0, which is dropped; six 1s between 0s are a flag; seven or more are an abort", "loss = (damaged + lost) / (intact + damaged + lost)"],
            references: ["ISO/IEC 13239", "RFC 1662", "RFC 1055", "IEEE 802.3", "ISO/IEC 13818-1", "ITU-T I.432"],
        };
    }
}
