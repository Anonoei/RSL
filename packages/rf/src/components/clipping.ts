// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Converter clipping on the spectrum path: the same limit as the sample engine, applied to a record of the signal (or to
 * Gaussian samples when the band is not one known carrier) and split into a scaled copy and the rest.
 */
import { PsdBand, psdPower, addNoise, scalePsd, withMeta, singleCarrier } from "@rsl/block";
import { RNG, welch } from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";

/**
 * Real samples `r` clamped to +/-`limit` split as gain * r plus the rest (Bussgang): `gain` is the amplitude gain
 * E[r c] / E[r^2] and `distortion` the power E[c^2] - gain^2 E[r^2] of what is left, W.
 */
export function clipStats(samples: Float64Array, limit: number): { gain: number; distortion: number } {
    let rr = 0, rc = 0, cc = 0;
    for (const r of samples) {
        const c = Math.max(-limit, Math.min(limit, r));
        rr += r * r; rc += r * c; cc += c * c;
    }
    if (!(rr > 0)) return { gain: 1, distortion: 0 };
    const gain = rc / rr;
    return { gain, distortion: Math.max(0, (cc - gain * gain * rr) / samples.length) };
}

let normals: Float64Array | undefined;
/** a fixed set of Gaussian samples of unit variance, scaled to `sigma` */
function gaussian(sigma: number): Float64Array {
    if (!normals) {
        const rng = new RNG(97), z = Float64Array.from({ length: 1 << 15 }, () => rng.normal());
        let p = 0;
        for (const v of z) p += v * v;
        normals = z.map(v => v / Math.sqrt(p / z.length));
    }
    return normals.map(v => v * sigma);
}

/** `b` scaled by the clipper's gain, with `white` watts of distortion spread over the window */
function spread(b: PsdBand, gain: number, white: number): PsdBand {
    if (gain === 1 && white === 0) return b;
    const out = scalePsd(b, gain * gain), density = white / b.meta.Fs;
    out.distortion = out.distortion.map(v => v + density);
    if (white > 1e-4 * psdPower(b)) out.meta = withMeta(out.meta, { tags: { ...out.meta.tags, approx: "clipping distortion spread flat" } });
    return out;
}

/** the two rails of an I/Q converter, each clipping at +/-`limit` */
export function clipIq(b: PsdBand, limit: number): PsdBand {
    const p = psdPower(b), record = singleCarrier(b) ? b.shaped ?? b.reference! : undefined;
    if (!record) {
        const s = clipStats(gaussian(Math.sqrt(p / 2)), limit);
        return spread(b, s.gain, 2 * s.distortion);
    }
    const n = record.size, a = Math.sqrt(p);
    const rails = Float64Array.from({ length: 2 * n }, (_, i) => a * record.data[i]!);
    const s = clipStats(rails, limit);
    if (s.gain === 1 && s.distortion === 0) return b;
    const d = ndarray._raw(dt.cf64, [n]);
    for (let i = 0; i < 2 * n; i++) d.data[i] = Math.max(-limit, Math.min(limit, rails[i]!)) - s.gain * rails[i]!;
    const shape = welch(d, { fs: b.meta.Fs, nperseg: Math.min(b.signal.length, n) }).psd;
    const out = scalePsd(b, s.gain * s.gain);
    out.distortion = out.distortion.map((v, k) => v + shape[k]!);
    return out;
}

/** a real signal clipping at +/-`limit`; `record` is the carrier's complex record when the band is that carrier */
export function clipReal(b: PsdBand, limit: number, record?: ndarray): PsdBand {
    const p = psdPower(b);
    let samples: Float64Array;
    if (record) {
        // the carrier turns through every phase: step by the golden angle
        const a = Math.sqrt(2 * p);
        samples = Float64Array.from({ length: record.size }, (_, i) => {
            const t = i * 2.399963229728653;
            return a * (record.data[2 * i]! * Math.cos(t) - record.data[2 * i + 1]! * Math.sin(t));
        });
    } else samples = gaussian(Math.sqrt(p));
    const s = clipStats(samples, limit);
    return spread(b, s.gain, s.distortion);
}

/**
 * A static error (`err` volts at a value) added by a converter on one rail, or on both rails of an I/Q converter, as a
 * scaled copy of the signal and the rest spread as distortion: the Bussgang split of v + err(v).
 */
export function staticNonlinearity(b: PsdBand, err: (v: number) => number, iq: boolean, record?: ndarray): PsdBand {
    const p = psdPower(b);
    let samples: Float64Array;
    if (!record) samples = gaussian(Math.sqrt(iq ? p / 2 : p));
    else if (iq) { const a = Math.sqrt(p); samples = Float64Array.from({ length: 2 * record.size }, (_, i) => a * record.data[i]!); }
    else {
        const a = Math.sqrt(2 * p);
        samples = Float64Array.from({ length: record.size }, (_, i) => {
            const t = i * 2.399963229728653;
            return a * (record.data[2 * i]! * Math.cos(t) - record.data[2 * i + 1]! * Math.sin(t));
        });
    }
    let vv = 0, ve = 0, ee = 0;
    for (const v of samples) { const e = err(v); vv += v * v; ve += v * e; ee += e * e; }
    if (!(vv > 0) || ee === 0) return b;
    const gain = ve / vv, rest = Math.max(0, (ee - gain * gain * vv) / samples.length);
    return spread(b, 1 + gain, iq ? 2 * rest : rest);
}
