// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";
import * as rf from "@rsl/rf";
import * as modem from "@rsl/modem";
import { chain } from "./chain.js";

/** run, skipping the first frames while the loops settle */
function measure(c, { settle = 15, steps = 40, bits = 4096 } = {}) {
    for (let i = 0; i < settle; i++) c.g.step(bits);
    c.b.ber.clearStats();
    for (let i = 0; i < steps; i++) c.g.step(bits);
    return c.b.ber.stats;
}
const clean = (opts, m) => {
    const s = measure(chain(opts), m);
    assert.ok(s.bits > 20000, `compared ${s.bits} bits`);
    assert.equal(s.errors, 0, `${s.errors} errors in ${s.bits}`);
};

describe("rsl.modem end to end", () => {
    for (const modulation of modem.MODULATIONS) {
        it(`should return the source bits exactly over a clean channel (${modulation})`, () => clean({ link: { modulation } }));
    }
    for (const code of modem.CODES.slice(1)) {
        // the punctured rates take several seconds each; `npm test` leaves them to `npm run test-all`
        const slow = /conv (?!1\/2)/.test(code) ? " [slow]" : "";
        it(`should return the source bits exactly with ${code} and interleaving${slow}`, () => clean({ link: { code, interleaveDepth: 16, crc: true } }));
    }
    for (const type of modem.SCRAMBLERS.slice(1)) {
        it(`should return the source bits exactly with the ${type} scrambler`, () => clean({ scrambler: { type } }));
    }
    it('should recover carrier, phase and clock offsets', () => {
        clean({ channel: { freqOffset: 0.03, phaseDeg: 137, clockPpm: 80, noise: true, esn0Db: 22 } }, { settle: 30 });
        clean({ link: { modulation: "16qam" }, channel: { freqOffset: -0.02, phaseDeg: -71, clockPpm: -40 } }, { settle: 40 });
    });
    it('should resolve every phase ambiguity with the sync word, and fail without it', () => {
        for (const phaseDeg of [90, 180, -90]) {
            clean({ channel: { phaseDeg }, acq: { enabled: false }, carrier: { enabled: false } });
            const s = measure(chain({ channel: { phaseDeg }, acq: { enabled: false }, carrier: { enabled: false }, frameSync: { phase: "off" } }));
            assert.ok(s.bits === 0 || s.errors / s.bits > 0.2, `${phaseDeg}: ${s.errors}/${s.bits}`);
        }
    });
    it('should resolve the ambiguity by differential coding', () => {
        const s = measure(chain({ mapper: { differential: true }, channel: { phaseDeg: 90 }, acq: { enabled: false }, carrier: { enabled: false }, frameSync: { phase: "off" } }));
        assert.ok(s.bits > 20000 && s.errors / s.bits < 0.01, `${s.errors}/${s.bits}`);
    });
    it('should match the theoretical uncoded error rate', () => {
        for (const [modulation, ebn0] of [["qpsk", 6], ["16qam", 10]]) {
            const k = dsp.constellation(modulation).bitsPerSymbol;
            const c = chain({ link: { modulation }, channel: { noise: true, esn0Db: ebn0 + 10 * Math.log10(k) }, carrier: { bandwidth: 0.005 } });
            const s = measure(c, { settle: 30, steps: 200 });
            const want = dsp.metrics.theoryBer(modulation, ebn0), got = s.errors / s.bits;
            assert.ok(got > 0.8 * want && got < 1.5 * want, `${modulation}: ${got} vs ${want}`);
        }
    });
    it('should show coding gain from soft Viterbi decoding, more than from hard decisions [slow]', () => {
        const run = (code, soft = true) => {
            const c = chain({ link: { code }, channel: { noise: true, esn0Db: 4.5 } });
            c.b.dec.set("soft", soft);
            const s = measure(c, { settle: 30, steps: 100 });
            return s.errors / s.bits;
        };
        const none = run("none"), soft = run("conv 1/2"), hard = run("conv 1/2", false);
        assert.ok(none > 0.03, `uncoded ${none}`);
        assert.ok(soft < none / 100, `soft ${soft}`);
        assert.ok(hard > 3 * soft && hard < none, `hard ${hard} soft ${soft}`);
    });
    it('should use the interleaver to survive dropouts [slow]', () => {
        const run = (interleaveDepth) => {
            const s = measure(chain({ link: { code: "conv 1/2", interleaveDepth }, channel: { burstSymbols: 40, burstPeriod: 1816 } }), { settle: 20, steps: 40 });
            return s.errors;
        };
        const off = run(1), on = run(64);
        assert.ok(off > 100, `without ${off}`);
        assert.ok(on < off / 10, `with ${on} vs ${off}`);
    });
    it('should not depend on how the stream is cut into chunks', () => {
        const opts = { link: { code: "conv 3/4", interleaveDepth: 8, modulation: "8psk" }, scrambler: { type: "self-sync v35" },
            channel: { noise: true, esn0Db: 12, freqOffset: 0.01, clockPpm: 20, echoDb: -20, burstSymbols: 5 } };
        const run = (sizes) => {
            const c = chain(opts);
            const probes = Object.fromEntries(c.g.ids().map(id => [id, c.g.probe(id, 1 << 17)]));
            for (const n of sizes) c.g.step(n);
            return probes;
        };
        const total = 60000, split = [];
        const rng = new dsp.RNG(3);
        for (let done = 0; done < total;) { const n = Math.min(total - done, rng.int(1, 3000)); split.push(n); done += n; }
        const a = run([total]), b = run(split);
        for (const id of Object.keys(a)) {
            assert.equal(b[id].count, a[id].count, id);
            const x = a[id].latest(), y = b[id].latest();
            for (let i = 0; i < x.data.length; i++) {
                if (Math.abs(x.data[i] - y.data[i]) > 1e-5) assert.fail(`${id} differs at ${i}: ${x.data[i]} vs ${y.data[i]}`);
            }
        }
        assert.ok(a.dsc.count > 5000);
    });
    it('should refuse data of the wrong kind', () => {
        const g = new block.Graph();
        g.add("src", new modem.BitSource());
        g.add("amp", new rf.Amplifier(), ["src"]);
        assert.throws(() => g.step(16), /takes baseband input, not bits/);
    });
});
