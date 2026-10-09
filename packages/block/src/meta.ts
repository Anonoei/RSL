// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import type { ndarray } from "@rsl/ndarray";

/** One carrier inside the simulated bandwidth (offset from `fc`). */
export interface Carrier {
    /** center offset from Meta.fc, Hz */
    offset: number;
    symbolRate?: number;
    modulation?: string;
    label?: string;
}

/**
 * What the items of a buffer are. 'baseband' = complex IQ waveform, 'real-if' = real-valued samples at an IF,
 * 'bits' = 0/1 values (u8), 'soft' = log-likelihood ratios (f32, positive = 0), 'symbols' = one complex value per symbol.
 */
export type Domain = "baseband" | "real-if" | "bits" | "soft" | "symbols";

/**
 * Side-band information that travels with every buffer.
 *
 * Conventions:
 *  - `data` is complex baseband, scaled so that |x|^2 is power in watts.
 *  - The true RF frequency of baseband frequency f is `fc + f`, or `fc - f` when `inverted`.
 *    `inverted` is a lazy conjugate: the physical complex envelope about `fc` is conj(data).
 */
export interface Meta {
    /** sample rate, Hz (items per second in the bit, soft and symbol domains) */
    Fs: number;
    /** absolute RF center frequency, Hz */
    fc: number;
    /** absolute index of the first sample of this buffer in the stream */
    pos: number;
    /** symbol rate, baud (when the signal is a single modulated carrier) */
    symbolRate?: number;
    /** samples per symbol */
    sps?: number;
    /** cumulative system noise temperature referred to this point, K (for link-budget cross-checks) */
    noiseTemp: number;
    /** spectrum is mirrored (odd number of high-side LO conversions) */
    inverted: boolean;
    /** kind of data in the buffer, see `Domain` */
    domain: Domain;
    /** propagation delay accumulated so far, seconds (metadata only, samples are not shifted) */
    delay: number;
    /** polarization as a Jones vector [exRe, exIm, eyRe, eyIm] (unit norm), if defined */
    pol?: [number, number, number, number];
    carriers?: Carrier[];
    /** what this band is, e.g. "sum", "diff", "LO leak" (for display and selection) */
    label?: string;
    tags: Record<string, unknown>;
}

export interface Frame {
    data: ndarray;
    meta: Meta;
}

export function makeMeta(m: Partial<Meta> & { Fs: number }): Meta {
    return { fc: 0, pos: 0, noiseTemp: 0, inverted: false, domain: "baseband", delay: 0, tags: {}, ...m };
}

/** shallow copy with overrides; tags are copied so blocks can annotate safely */
export function withMeta(meta: Meta, patch: Partial<Meta> = {}): Meta {
    return { ...meta, tags: { ...meta.tags }, ...patch };
}

/** absolute RF frequency of a baseband frequency */
export function rfFreq(meta: Meta, f: number): number {
    return meta.inverted ? meta.fc - f : meta.fc + f;
}

/** One band is a Frame; a Scene is every band alive at one point in the chain (non-overlapping windows of RF spectrum). */
export type Scene = Frame[];
