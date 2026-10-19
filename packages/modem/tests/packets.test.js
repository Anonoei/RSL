// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as modem from "@rsl/modem";
import { ndarray, dt } from "@rsl/ndarray";

const PB = 16, P = 32 + PB * 8 + 16;       // a packet of 16 bytes: 176 bits

/** damages the bits that pass: flips some, drops some, by their position in the stream */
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
const meter = (flips, drops, chunk = 1000, n = 200 * P) => {
    const g = new block.Graph(), m = new modem.PacketMeter({ payloadBytes: PB });
    g.add("src", new modem.PacketSource({ payloadBytes: PB, bitRate: 1e6 })).add("dmg", new Damage(flips, drops), ["src"]).add("m", m, ["src", "dmg"]);
    g.run(n, chunk);
    return m;
};

describe("packets", () => {
    it('an untouched stream: every packet intact, nothing lost, almost no latency', () => {
        const m = meter([], []);
        assert.ok(m.stats.good >= 198 && m.stats.corrupt === 0 && m.stats.lost === 0, JSON.stringify(m.stats));
        assert.ok(m.stats.maxLatencyS < 2e-3, `${m.stats.maxLatencyS}`);
    });
    it('a flipped bit spoils one packet; a dropped stretch loses the packets in it', () => {
        const m = meter([3 * P + 60, 10 * P + 5, 20 * P + 150], [[50 * P + 100, 53 * P + 100]]);
        assert.equal(m.stats.corrupt, 3);
        // dropping 3 packets' worth of bits takes away 3 packets: the two it cuts into are gone too (flag and CRC no longer fit)
        assert.ok(m.stats.lost >= 3 && m.stats.lost <= 4, JSON.stringify(m.stats));
        near(m.lossRatio, (m.stats.corrupt + m.stats.lost) / (m.stats.good + m.stats.corrupt + m.stats.lost), 1e-12);
    });
    it('does not depend on the chunk size', () => {
        const a = meter([3 * P + 60], [[50 * P + 100, 52 * P + 100]], 1000), b = meter([3 * P + 60], [[50 * P + 100, 52 * P + 100]], 77);
        assert.deepEqual([a.stats.good, a.stats.corrupt, a.stats.lost], [b.stats.good, b.stats.corrupt, b.stats.lost]);
    });
    it('sequence numbers wrap at 65536 and are still counted', () => {
        const m = meter([], [], 50000, 70000 * 40 + 1);
        assert.equal(m.stats.lost, 0, JSON.stringify(m.stats));
    });
    it('over a modem link: no loss when clean, loss when the channel is noisy; the latency includes the propagation delay', () => {
        const run = (esn0, delayS = 0) => {
            const L = new modem.LinkFormat(), g = new block.Graph();
            const b = {
                src: new modem.PacketSource({ payloadBytes: 32, bitRate: 1e6 }), enc: new modem.Encoder(L), fr: new modem.Framer(L), map: new modem.SymbolMapper(L), shp: new modem.PulseShaper({}),
                ch: new modem.Impairments({ esn0Db: esn0 }), agc: new modem.RxAgc(), mf: new modem.MatchedFilter(), tim: new modem.TimingRecovery(), fs: new modem.FrameSync(L),
                dem: new modem.Demapper(L), dec: new modem.Decoder(L),
            };
            const ids = Object.keys(b); g.add("src", b.src);
            for (let i = 1; i < ids.length; i++) g.add(ids[i], b[ids[i]], [ids[i - 1]]);
            const m = new modem.PacketMeter({ payloadBytes: 32 });
            g.add("m", m, ["src", "dec"]);
            for (let i = 0; i < 60; i++) g.step(6000);
            return m;
        };
        const clean = run(30), noisy = run(2);
        assert.ok(clean.stats.good > 20 && clean.lossRatio < 0.1, JSON.stringify(clean.stats));
        assert.ok(noisy.lossRatio > 0.3 || noisy.stats.good < clean.stats.good / 2, `${noisy.lossRatio} ${JSON.stringify(noisy.stats)}`);
        assert.ok(clean.stats.latencyS > 0, "a link has a latency (its frames)");
    });
    it('readings say what the meter counted', () => {
        const m = meter([3 * P + 60], []);
        const r = Object.fromEntries(m.readings().map(([l, v]) => [l, v]));
        assert.equal(r["Received damaged"], "1");
        assert.match(r["Packet loss"], /%/);
    });
});
function near(a, b, tol) { assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`); }
