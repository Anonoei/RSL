// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Network traffic over the link: numbered packets with a checksum, and a meter that counts what arrives. A packet is a
 * 16-bit flag, a 16-bit sequence number, the payload and a CRC-16. What the link does to the bits (errors, lost frames)
 * becomes what a network sees: packets that arrive damaged, packets that never arrive, and how late the rest are.
 */
import { Source, Block, Description, Frame, Scene, ParamSpec, makeMeta, withMeta } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import { Trace } from "./util";

/** the flag that starts every packet */
const FLAG = [1, 1, 1, 0, 1, 0, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0];     // 0xEB90
const crc = dsp.coding.crc16;

const bitsOf = (v: number, n: number) => Array.from({ length: n }, (_, i) => (v >> (n - 1 - i)) & 1);

/** the bits of packet number `seq` */
export function packetBits(seq: number, payloadBytes: number, seed: number): Uint8Array {
    const out = new Uint8Array(32 + payloadBytes * 8 + 16);
    out.set(FLAG);
    out.set(bitsOf(seq & 0xffff, 16), 16);
    const rng = new dsp.RNG((seed * 0x9e3779b1 + seq) >>> 0);
    for (let i = 0; i < payloadBytes * 8; i++) out[32 + i] = rng.nextU32() >>> 31;
    out.set(bitsOf(crc(out.subarray(16, 32 + payloadBytes * 8)), 16), 32 + payloadBytes * 8);
    return out;
}

const PARAMS: ParamSpec[] = [
    { name: "payloadBytes", level: "basic" as const, label: "Payload", type: "int", default: 32, unit: "bytes", min: 1, max: 1024 },
    { name: "gapBits", level: "advanced" as const, label: "Idle bits between packets", type: "int", default: 0, unit: "bits", min: 0, max: 100000 },
];

/** sends numbered packets, one after another, at a bit rate */
export class PacketSource extends Source {
    static override params: ParamSpec[] = [
        { name: "bitRate", level: "basic" as const, label: "Bit rate", type: "number", default: 1e6, unit: "bit/s", min: 1 },
        ...PARAMS,
        { name: "seed", level: "expert" as const, label: "Payload seed", type: "int", default: 1, min: 0 },
    ];
    private pos = 0;
    private held: { seq: number; bits: Uint8Array } | null = null;
    reset() { this.pos = 0; this.held = null; }
    private get period() { return 32 + this.num("payloadBytes") * 8 + 16 + this.num("gapBits"); }
    generate(n: number): Frame {
        const data = ndarray._raw(dt.ui8, [n]), period = this.period, size = period - this.num("gapBits");
        for (let i = 0; i < n; i++) {
            const at = this.pos + i, seq = Math.floor(at / period), off = at - seq * period;
            if (off >= size) { data.data[i] = off & 1; continue; }                  // idle bits alternate
            if (!this.held || this.held.seq !== seq || this.held.bits.length !== size) this.held = { seq, bits: packetBits(seq, this.num("payloadBytes"), this.num("seed")) };
            data.data[i] = this.held.bits[off]!;
        }
        const meta = makeMeta({ Fs: this.num("bitRate"), pos: this.pos, domain: "bits" });
        this.pos += n;
        return { data, meta };
    }
    describe(): Description {
        return { name: "Packet source", summary: "Numbered packets with a checksum, sent back to back. Over a link they show what the bit errors and lost frames of the modem mean for a network.", equations: ["packet = flag(16) + sequence(16) + payload + CRC-16"] };
    }
}

/**
 * Counts the packets that arrive. Inputs: [sent, received]. It finds each packet by its flag and checks its CRC: a packet
 * with a bad CRC arrived damaged, a sequence number that never turns up was lost, and the time between sending a packet
 * and receiving it is its latency (the delay of filters and path that the signal carries included).
 */
export class PacketMeter extends Block {
    static override minIn = 2;
    static override maxIn = 2;
    static override params: ParamSpec[] = [...PARAMS];
    private buf: number[] = [];
    private sentBits = 0;
    private fs = 0;
    private txDelay = 0;
    private maxSeq = -1;
    /** the first sequence number counted: what was sent before the receiver had found the frames is not lost, only unheard */
    private firstSeq: number | null = null;
    private pos = 0;
    stats = { good: 0, corrupt: 0, lost: 0, sent: 0, latencyS: 0, maxLatencyS: 0 };
    /** latency of each packet received, and the share lost so far */
    readonly trace = new Trace();
    reset() { this.buf = []; this.sentBits = 0; this.pos = 0; this.clearStats(); }
    clearStats() { this.stats = { good: 0, corrupt: 0, lost: 0, sent: 0, latencyS: 0, maxLatencyS: 0 }; this.latencies = 0; this.maxSeq = -1; this.firstSeq = null; this.trace.clear(); }
    private latencies = 0;
    get lossRatio() { const total = this.stats.good + this.stats.corrupt + this.stats.lost; return total ? (this.stats.corrupt + this.stats.lost) / total : NaN; }

    private get size() { return 32 + this.num("payloadBytes") * 8 + 16; }
    private get period() { return this.size + this.num("gapBits"); }

    process(inputs: Scene[]): Scene {
        for (const f of inputs[0]!) { this.sentBits += f.data.size; this.fs = f.meta.Fs; this.txDelay = f.meta.delay; }
        const rx = inputs[1]![0];
        if (!rx) return [];
        for (let i = 0; i < rx.data.size; i++) this.buf.push(rx.data.data[i]!);
        const P = this.size, buf = this.buf, out: number[] = [];
        const tNow = this.fs ? this.sentBits / this.fs : 0, started = Math.floor(this.sentBits / this.period);
        let i = 0;
        while (buf.length - i >= P) {
            if (!FLAG.every((b, k) => buf[i + k] === b)) { i++; continue; }
            const pkt = buf.slice(i, i + P);
            if (crc(pkt.slice(16, P - 16)) === pkt.slice(P - 16).reduce((a, b) => (a << 1) | b, 0)) {
                const seq = pkt.slice(16, 32).reduce((a, b) => (a << 1) | b, 0);
                const full = seq + 65536 * Math.floor((started - seq) / 65536);
                this.firstSeq ??= full;
                this.maxSeq = Math.max(this.maxSeq, full);
                const sentAt = (full * this.period + P) / this.fs, latency = Math.max(0, tNow - sentAt + (rx.meta.delay - this.txDelay));
                this.stats.good++; this.latencies++;
                this.stats.latencyS += (latency - this.stats.latencyS) / this.latencies;
                this.trace.push("latency (ms)", latency * 1e3); this.stats.maxLatencyS = Math.max(this.stats.maxLatencyS, latency);
                out.push(0); i += P;
            } else {
                // damaged, if another flag follows where the next packet should start; else this was not a packet at all
                if (buf.length - i < P + FLAG.length) break;
                if (FLAG.every((b, k) => buf[i + this.period + k] === b)) { this.stats.corrupt++; out.push(1); i += this.period; }
                else i++;
            }
        }
        this.buf = buf.slice(i);
        this.stats.sent = started;
        this.stats.lost = this.firstSeq === null ? 0 : Math.max(0, this.maxSeq - this.firstSeq + 1 - this.stats.good - this.stats.corrupt);
        if (this.firstSeq !== null) this.trace.push("loss (%)", 100 * this.lossRatio);
        if (!out.length) return [];
        const data = ndarray._raw(dt.ui8, [out.length]);
        data.data.set(out);
        const frame = { data, meta: withMeta(rx.meta, { pos: this.pos, domain: "bits" }) };
        this.pos += out.length;
        return [frame];
    }
    readings(): Array<[string, string, string]> {
        const s = this.stats, ms = (v: number) => `${(v * 1e3).toFixed(1)} ms`;
        return [["Packets sent", String(s.sent), "pktSent"], ["Received intact", String(s.good), "pktGood"], ["Received damaged", String(s.corrupt), "pktBad"], ["Lost", String(s.lost), "pktLost"],
            ["Packet loss", this.lossRatio >= 0 ? `${(this.lossRatio * 100).toFixed(2)} %` : "-", "pktLoss"], ["Latency (mean / worst)", s.good ? `${ms(s.latencyS)} / ${ms(s.maxLatencyS)}` : "-", "pktLatency"]];
    }
    describe(): Description {
        return { name: "Packet meter", summary: "Counts the packets that arrive intact, damaged or not at all, and how late they are. One bit error spoils a packet; a lost frame loses several.", equations: ["loss = (damaged + lost) / (intact + damaged + lost)", "latency = receive time - send time + delay of the filters and the path"] };
    }
}
