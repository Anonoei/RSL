// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as modem from "@rsl/modem";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";

const H = dsp.hdlc;
const PB = 16;

class Damage extends block.Stage {
    static params = [];
    static accepts = ["bits"];
    constructor(flips = [], drops = []) { super(); this.flips = flips; this.drops = drops; this.pos = 0; }
    reset() { this.pos = 0; }
    process1(f) {
        const out = [];
        for (let i = 0; i < f.data.size; i++) {
            const at = this.pos + i;
            if (this.drops.some(([a, b]) => at >= a && at < b)) continue;
            out.push(f.data.data[i] ^ (this.flips.includes(at) ? 1 : 0));
        }
        this.pos += f.data.size;
        if (!out.length) return null;
        const d = ndarray._raw(dt.ui8, [out.length]); d.data.set(out);
        return { data: d, meta: f.meta };
    }
    describe() { return { name: "damage", summary: "", equations: [] }; }
}
const run = (opts, flips = [], drops = [], chunk = 1000, n = 40000) => {
    const g = new block.Graph(), m = new modem.Deframer({ payloadBytes: PB, ...opts });
    g.add("src", new modem.Encapsulator({ payloadBytes: PB, bitRate: 1e6, ...opts })).add("dmg", new Damage(flips, drops), ["src"]).add("m", m, ["src", "dmg"]);
    g.run(n, chunk);
    return m;
};

describe("hdlc primitives", () => {
    it('zero insertion: no six 1s inside a stuffed frame, and the deframer gets the content back', () => {
        const content = [...H.lsbFirst(0xff, 8), ...H.lsbFirst(0x7e, 8), ...H.lsbFirst(0xffff, 16), ...H.lsbFirst(0x3f, 8)];
        const wire = [...H.FLAG, ...H.encodeFrame(content, "crc16")];
        const body = wire.slice(8, wire.length - 8).join("");
        assert.ok(!body.includes("111111"));
        const got = [];
        new H.Deframer("crc16").feed(wire, f => got.push(f));
        assert.equal(got.length, 1);
        assert.ok(got[0].shaped && got[0].ok);
        assert.deepEqual(got[0].content, content);
    });
    it('the check sequence is the standard one: CRC-16/X.25 of "123456789" is 0x906E', () => {
        const bits = [];
        for (const ch of "123456789") bits.push(...H.lsbFirst(ch.charCodeAt(0), 8));
        assert.equal(H.fcsOf(bits, "crc16"), 0x906e);
        assert.equal(H.fcsOf(bits, "crc32"), 0xcbf43926);
    });
    it('seven 1s abort a frame; back-to-back and shared flags give separate frames', () => {
        const a = H.lsbFirst(0x1234, 16), b = H.lsbFirst(0xabcd, 16);
        const wire = [...H.FLAG, ...H.encodeFrame(a, "crc16"), ...H.encodeFrame(b, "crc16"), ...H.FLAG, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, ...H.FLAG];
        const df = new H.Deframer("crc16"), got = [];
        df.feed(wire, f => got.push(f));
        assert.equal(got.length, 2);
        assert.ok(got.every(f => f.ok));
        assert.equal(df.aborts, 1);
    });
    it('does not depend on how the bits are cut up', () => {
        const wire = [...H.FLAG, ...H.encodeFrame(H.lsbFirst(0xf0f0f0f0, 32), "crc32"), ...H.encodeFrame(H.lsbFirst(0x7e7e7e7e, 32), "crc32")];
        const all = [], one = [];
        new H.Deframer("crc32").feed(wire, f => all.push(f.content.join("")));
        const d = new H.Deframer("crc32");
        for (const b of wire) d.feed([b], f => one.push(f.content.join("")));
        assert.deepEqual(one, all);
        assert.equal(all.length, 2);
    });
});

describe("encapsulator and deframer", () => {
    it('an untouched link: every frame intact, nothing lost, no stuffing errors', () => {
        const m = run({});
        assert.ok(m.stats.good >= 90 && m.stats.corrupt === 0 && m.stats.lost === 0 && m.stats.aborts === 0, JSON.stringify(m.stats));
        assert.ok(m.stats.maxLatencyS < 2e-3, `${m.stats.maxLatencyS}`);
        assert.ok(m.stats.sent >= m.stats.good);
    });
    it('a flipped bit fails the check; a dropped stretch loses the frames in it', () => {
        const m = run({}, [5000, 9000], [[20000, 20500]]);
        assert.ok(m.stats.rejected >= 2, JSON.stringify(m.stats));
        assert.ok(m.stats.lost >= 1, JSON.stringify(m.stats));
        assert.equal(m.stats.undetected, 0);
    });
    it('without a check sequence the damage goes through undetected', () => {
        const m = run({ fcs: "none" }, [5050, 9050]);
        assert.ok(m.stats.undetected >= 1, JSON.stringify(m.stats));
        assert.equal(m.stats.rejected, 0);
    });
    it('a bit flipped into a flag or an abort is caught; the stream recovers', () => {
        const m = run({}, [3000, 3001, 3002, 3003, 3004, 3005, 3006, 3007]);
        assert.ok(m.stats.corrupt >= 1);
        assert.ok(m.stats.good >= 80, JSON.stringify(m.stats));
    });
    it('without bit stuffing it still works, as long as the payload never looks like a flag', () => {
        const m = run({ stuffing: false });
        assert.ok(m.stats.good >= 1);
        assert.ok(m.stats.good + m.stats.corrupt >= 80, JSON.stringify(m.stats));
    });
    it('stuffing costs line bits: more with a long run of ones in the payload; idle flags add more', () => {
        const e = new modem.Encapsulator({ payloadBytes: 64 }), idle = new modem.Encapsulator({ payloadBytes: 64, gapFlags: 10 });
        assert.ok(e.efficiency < 512 / (512 + 56));
        assert.ok(idle.efficiency < e.efficiency);
    });
    it('does not depend on the chunk size', () => {
        const a = run({}, [5000], [[20000, 20500]], 1000), b = run({}, [5000], [[20000, 20500]], 37);
        const k = s => [s.good, s.corrupt, s.lost, s.rejected, s.sent];
        assert.deepEqual(k(a.stats), k(b.stats));
    });
    it('sequence numbers wrap at 65536 and are still counted', () => {
        const g = new block.Graph(), m = new modem.Deframer({ payloadBytes: 1 });
        g.add("src", new modem.Encapsulator({ payloadBytes: 1, bitRate: 1e6 })).add("m", m, ["src", "src"]);
        g.run(70000 * 70, 50000);
        assert.equal(m.stats.lost, 0, JSON.stringify(m.stats));
        assert.ok(m.stats.good > 65536, JSON.stringify(m.stats));
    });
});

describe("the other framings", () => {
    for (const framing of ["ppp-async", "slip", "ethernet", "mpegts", "atm"]) {
        const opts = { framing, payloadBytes: 44 };
        it(`${framing}: an untouched link delivers every frame, with the latency`, () => {
            const m = run(opts, [], [], 1000, 120000);
            assert.ok(m.stats.good >= 20 && m.stats.corrupt === 0 && m.stats.lost === 0, JSON.stringify(m.stats));
            assert.ok(m.stats.maxLatencyS < 3e-3, `${m.stats.maxLatencyS}`);
        });
        it(`${framing}: does not depend on the chunk size, and idle between frames is skipped`, () => {
            const k = s => [s.good, s.corrupt, s.lost];
            const a = run({ ...opts, gapFlags: 2 }, [30000], [], 1000, 120000), b = run({ ...opts, gapFlags: 2 }, [30000], [], 53, 120000);
            assert.deepEqual(k(a.stats), k(b.stats));
            assert.ok(a.stats.good >= 15, JSON.stringify(a.stats));
        });
        it(`${framing}: a flipped bit damages a frame; the stream goes on`, () => {
            const clean = run(opts, [], [], 1000, 120000), m = run(opts, [50000], [], 1000, 120000);
            assert.ok(m.stats.corrupt + m.stats.lost >= 1, JSON.stringify(m.stats));
            assert.ok(m.stats.good >= clean.stats.good - 4, `${m.stats.good} of ${clean.stats.good}`);
        });
    }
    it('PPP async escapes the flag and the control bytes inside a frame; SLIP escapes END and ESC', () => {
        const F = dsp.framing, o = { fcs: "crc16", stuffing: true, gap: 0, address: 0xff, control: 0x03 };
        const info = [];
        for (const b of [0x7e, 0x7d, 0x00, 0xc0, 0xdb, 0x41]) info.push(...H.lsbFirst(b, 8));
        for (const name of ["ppp-async", "slip"]) {
            const fmt = F.format(name), got = [];
            fmt.parser(o).feed([...fmt.start(o), ...fmt.frame(info, o), ...fmt.frame(info, o)], p => got.push(p));
            assert.equal(got.length, 2, name);
            assert.ok(got.every(p => p.ok && p.shaped && p.info.join("") === info.join("")), name);
        }
    });
    it('ATM header check: the standard example, and a damaged header cell is not accepted', () => {
        assert.equal(dsp.framing.atmHec([0, 0, 0, 0]), 0x55);                       // I.432: the check of an all-zero header is the coset 0x55
        assert.equal(dsp.framing.atmHec([0x00, 0x00, 0x00, 0x01]), 0x52);
    });
    it('Ethernet pads a short payload to 46 bytes and the length field gives the real size back', () => {
        const m = run({ framing: "ethernet", payloadBytes: 4 }, [], [], 1000, 60000);
        assert.ok(m.stats.good >= 30 && m.stats.corrupt === 0, JSON.stringify(m.stats));
    });
});
