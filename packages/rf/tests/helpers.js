// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Shared by the tests that compare the analytic spectrum path with the sample-level engine. */
import assert from 'node:assert/strict';
import * as block from "@rsl/block";

export const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} != ${b} (tol ${tol})`);
const lin = (d) => 10 ** (d / 10);
export const db = (x) => 10 * Math.log10(x);
export const BINS = 512, SLICES = 16;

/** mean density in 16 equal slices of a spectrum segment */
export const slices = (s) => Array.from({ length: SLICES }, (_, i) => {
    const w = BINS / SLICES; let u = 0;
    for (let k = i * w; k < (i + 1) * w; k++) u += lin(s.dbmPerHz[k]);
    return db(u / w);
});

/** run both engines and compare total power, spectral shape (within `range` dB of the peak) and metadata at node `at` */
export function agree(build, at, { power = 0.25, shape = 1, range = 50, samples = 1 << 17 } = {}) {
    const g = new block.Graph();
    build(g);
    const p = g.probe(at, 1 << 17);
    const analytic = g.spectrum(BINS).get(at);
    g.run(samples, 4096);
    const a = block.psdSpectrum(analytic), s = p.spectrum({ nfft: BINS, segments: 200 });
    assert.equal(a.length, s.length, "band count");
    for (const sb of s) {
        const ab = a.find(x => x.label === sb.label && Math.abs(x.fc - sb.fc) < 1);
        assert.ok(ab, `analytic band ${sb.label} at ${sb.fc}`);
        assert.equal(ab.inverted, sb.inverted);
        near(ab.powerDbm, sb.powerDbm, power, `power of ${sb.label ?? at}`);
        const S = slices(sb), A = slices(ab), top = Math.max(...S);
        S.forEach((v, i) => { if (v > top - range) near(A[i], v, shape, `${sb.label ?? at} slice ${i}`); });
        const m = analytic.find(x => x.meta.label === sb.label && Math.abs(x.meta.fc - sb.fc) < 1).meta;
        const sm = p.bands.find(x => x.label === sb.label && Math.abs(x.fc - sb.fc) < 1).meta;
        near(m.noiseTemp, sm.noiseTemp, 0.03 * sm.noiseTemp + 1e-9, "noise temperature");
        near(m.delay, sm.delay, 1e-12, "delay");
    }
    return { analytic, p };
}
