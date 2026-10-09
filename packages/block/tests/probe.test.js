// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ndarray } from "@rsl/ndarray";
import * as block from "@rsl/block";

const sps = 4, cap = 256;
/** a probe fed with a ramp, so that every sample identifies its absolute index */
function fed(total, chunk) {
    const p = new block.Probe(cap);
    for (let pos = 0; pos < total; pos += chunk) {
        const n = Math.min(chunk, total - pos), x = new ndarray(n, { dtype: "cf64" });
        for (let i = 0; i < n; i++) { x.data[2 * i] = pos + i; x.data[2 * i + 1] = -(pos + i); }
        p.push({ data: x, meta: { fc: 0, Fs: 1, inverted: false, pos, sps, delay: 0, noiseTemp: 0, tags: {} } });
    }
    return p;
}
const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

describe("probe views of the ring buffer", () => {
    // not yet full, exactly full, and wrapped at various places
    for (const total of [3, 100, 256, 257, 700, 1001]) {
        const stored = range(Math.max(0, total - cap), total);
        it(`should return the newest samples in order (${total} samples)`, () => {
            const p = fed(total, 90);
            for (const n of [0, 1, 50, 1000]) {
                const x = p.latest(n), want = stored.slice(stored.length - Math.min(n, stored.length));
                assert.deepEqual(Array.from(range(0, x.size), k => x.data[2 * k]), want);
                assert.deepEqual(Array.from(range(0, x.size), k => x.data[2 * k + 1]), want.map(v => -v));
            }
        });
        it(`should take constellation points and eye traces at symbol phase (${total} samples)`, () => {
            const p = fed(total, 90);
            for (let offset = -1; offset < sps + 1; offset++) {
                const symbols = stored.filter(v => ((v - offset) % sps + sps) % sps === 0);
                assert.deepEqual(Array.from(p.constellation({ offset }).i), symbols);
                assert.deepEqual(Array.from(p.constellation({ offset, count: 5 }).q), symbols.slice(-5).map(v => -v));
                const starts = symbols.filter(v => v + 2 * sps <= total);
                const e = p.eye({ spans: 2, offset, traces: 10 });
                assert.deepEqual(e.traces.map(t => Array.from(t.i)), starts.slice(-10).map(s => range(s, s + 2 * sps)));
            }
        });
    }
});
