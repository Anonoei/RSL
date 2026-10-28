// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ndarray } from "@rsl/ndarray";
import * as dsp from "@rsl/dsp";
import * as rf from "@rsl/rf";

describe("nonlinearity oversampling", () => {
    for (const os of [2, 3, 4, 8]) {
        it(`should equal filtering the zero-stuffed signal, for any chunking (x${os})`, () => {
            const amp = new rf.Amplifier({ model: "saleh", oversample: os, nfDb: 0, satInDbm: 30, psatDbm: 30 });
            const model = amp.curve(), n = 400;
            const x = new ndarray(n, { dtype: "cf64" });
            for (let i = 0; i < 2 * n; i++) x.data[i] = Math.sin(1.3 * i) * 0.8;
            // reference: the same filters run as ordinary FIRs at the high rate
            const h = dsp.firwin(16 * os + 1, 1 / os, { window: ["kaiser", 8] });
            const up = new dsp.FIR(h.mul(os)), down = new dsp.FIR(h);
            const z = new ndarray(n * os, { dtype: "cf64" });
            for (let i = 0; i < n; i++) { z.data[2 * i * os] = x.data[2 * i]; z.data[2 * i * os + 1] = x.data[2 * i + 1]; }
            const hi = up.process(z);
            for (let i = 0; i < hi.size; i++) {
                const re = hi.data[2 * i], im = hi.data[2 * i + 1], a = Math.hypot(re, im);
                if (!a) continue;
                const [m, ph] = model(a), k = m / a;
                hi.data[2 * i] = k * (re * Math.cos(ph) - im * Math.sin(ph)); hi.data[2 * i + 1] = k * (re * Math.sin(ph) + im * Math.cos(ph));
            }
            const lo = down.process(hi);
            const core = new rf.NonlinearCore(os);
            for (let at = 0, k = 0; at < n; k++) {
                const len = Math.min([1, 5, 0, 16, 120][k % 5], n - at), chunk = new ndarray(len, { dtype: "cf64" });
                chunk.data.set(x.data.subarray(2 * at, 2 * (at + len)));
                const y = core.process(chunk, model, 1);
                assert.equal(y.size, len);
                for (let i = 0; i < 2 * len; i++) {
                    const want = lo.data[2 * os * (at + (i >> 1)) + (i & 1)];
                    assert.ok(Math.abs(y.data[i] - want) < 1e-12, `sample ${at + (i >> 1)}`);
                }
                at += len;
            }
        });
    }
});
