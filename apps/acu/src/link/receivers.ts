// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Spectrum analyzer, narrow-band power meter (beacon receiver) and carrier quality figures. */
import { RNG } from "@rsl/dsp";
import { Component, Port, Received } from "./downlink";
import { channelShape } from "./transponder-state";
import { db } from "../util";

/** share of a raised-cosine spectrum (unit power) between 0 and f >= 0 */
function rcHalf(f: number, rs: number, a: number): number {
    const lo = (1 - a) * rs / 2, hi = (1 + a) * rs / 2;
    if (f <= lo) return f / rs;
    if (f >= hi) return 0.5;
    const d = f - lo;
    return lo / rs + (d + (a * rs / Math.PI) * Math.sin(Math.PI * d / (a * rs))) / (2 * rs);
}
const rcCdf = (f: number, rs: number, a: number) => Math.sign(f) * rcHalf(Math.abs(f), rs, a);

/** watts from one component inside [lo, hi] (RF Hz) at a port */
export function powerIn(c: Component, port: Port, lo: number, hi: number): number {
    const p = port === "X" ? c.x : c.y, s = c.shape;
    if (s.type === "line") return c.freqHz >= lo && c.freqHz < hi ? p : 0;
    if (s.type === "rrc") return p * Math.max(0, rcCdf(hi - c.freqHz, s.symbolRate, s.rolloff) - rcCdf(lo - c.freqHz, s.symbolRate, s.rolloff));
    if (s.type === "bins") {
        const origin = c.freqHz + s.startHz, n = s.share.length;
        const first = Math.max(0, Math.floor((lo - origin) / s.stepHz)), last = Math.min(n - 1, Math.floor((hi - origin) / s.stepHz));
        let sum = 0;
        for (let k = first; k <= last; k++)
            sum += s.share[k]! * Math.max(0, Math.min(hi, origin + (k + 1) * s.stepHz) - Math.max(lo, origin + k * s.stepHz)) / s.stepHz;
        return p * sum;
    }
    // channel: density times the filter shape, integrated by midpoint rule
    const reach = s.bandwidthHz, a = Math.max(lo, c.freqHz - reach), b = Math.min(hi, c.freqHz + reach);
    if (b <= a) return 0;
    const n = Math.min(64, Math.max(1, Math.ceil((b - a) / (s.bandwidthHz / 32))));
    let sum = 0;
    for (let i = 0; i < n; i++) sum += channelShape(a + (i + 0.5) * (b - a) / n - c.freqHz, s.bandwidthHz);
    return p * sum * (b - a) / n;
}

/** total watts (signals and noise) in a band, without measurement noise */
export function bandPower(r: Received, port: Port, centerHz: number, bandwidthHz: number): number {
    const lo = centerHz - bandwidthHz / 2, hi = centerHz + bandwidthHz / 2;
    let s = r.noise * bandwidthHz;
    for (const c of r.components) s += powerIn(c, port, lo, hi);
    return s;
}

/** one power reading in dBm with the fluctuation of integrating noise-like power for B tau */
export function noisyDbm(watts: number, bandwidthHz: number, tauS: number, rng: RNG): number {
    return db(watts) + 30 + rng.normal() * 4.343 / Math.sqrt(Math.max(1, bandwidthHz * tauS));
}

export interface SpectrumSettings {
    port: Port;
    centerHz: number;
    spanHz: number;
    points: number;
    rbwHz: number;
    /** number of independent looks averaged per point (video bandwidth / trace averaging) */
    averages: number;
}

/** trace in dBm per resolution bandwidth. Lines narrower than a point are held so they are never skipped. */
export function spectrum(r: Received, s: SpectrumSettings, rng?: RNG): { freq: Float64Array; dbm: Float64Array } {
    const n = s.points, step = s.spanHz / (n - 1), start = s.centerHz - s.spanHz / 2;
    const freq = Float64Array.from({ length: n }, (_, i) => start + i * step);
    const w = new Float64Array(n).fill(r.noise * s.rbwHz);
    const half = s.rbwHz / 2, lineWidth = Math.max(s.rbwHz, step);
    for (const c of r.components) {
        const shape = c.shape, p = s.port === "X" ? c.x : c.y;
        const reach = (shape.type === "line" ? 3 * lineWidth : shape.type === "rrc" ? shape.symbolRate
            : shape.type === "bins" ? -shape.startHz : shape.bandwidthHz) + half;
        const i0 = Math.max(0, Math.ceil((c.freqHz - reach - start) / step)), i1 = Math.min(n - 1, Math.floor((c.freqHz + reach - start) / step));
        for (let i = i0; i <= i1; i++) {
            const f = freq[i]!;
            if (shape.type === "line") w[i] = w[i]! + p * Math.exp(-4 * Math.LN2 * ((f - c.freqHz) / lineWidth) ** 2);
            else w[i] = w[i]! + powerIn(c, s.port, f - half, f + half);
        }
    }
    const k = Math.max(1, Math.round(s.averages));
    const dbm = w.map(v => {
        if (!rng) return db(v) + 30;
        let g = 0;
        if (k <= 8) { for (let j = 0; j < k; j++) g -= Math.log(1 - rng.uniform()); g /= k; }
        else g = Math.max(0.05, 1 + rng.normal() / Math.sqrt(k));
        return db(v * g) + 30;
    });
    return { freq, dbm };
}

export interface Quality {
    carrierDbm: number;
    /** carrier to station noise density, dBHz */
    cn0DbHz: number;
    /** downlink thermal C/N in the noise bandwidth, dB */
    cnDownDb: number;
    /** against the relayed uplink noise */
    cnUpDb: number;
    /** against the same satellite's other polarization */
    cxpiDb: number;
    /** against other satellites */
    casiDb: number;
    /** against other signals on the same polarization of the same satellite (e.g. your carrier on top of this one) */
    cciDb: number;
    /** against the intermodulation of the transponder (and of our transmitter) */
    cimDb: number;
    /** everything combined; in a bandwidth equal to the symbol rate this is also Es/(N0 + I0) */
    cnTotalDb: number;
    /** rise of the transponder noise pedestal above the station noise floor, dB */
    pedestalDb: number;
}

/**
 * Figures for one wanted component as a matched receiver sees it: all of its power, against noise and interference in
 * a bandwidth equal to its symbol rate (1 kHz for a line).
 */
export function quality(r: Received, wanted: Component, port: Port): Quality {
    const bw = wanted.shape.type === "rrc" ? wanted.shape.symbolRate : 1e3;
    const lo = wanted.freqHz - bw / 2, hi = wanted.freqHz + bw / 2;
    const c = port === "X" ? wanted.x : wanted.y, n = r.noise * bw;
    let up = 0, xpi = 0, asi = 0, cci = 0, im = 0;
    for (const o of r.components) {
        if (o === wanted) continue;
        const p = powerIn(o, port, lo, hi);
        if (o.satId !== wanted.satId) asi += p;
        else if (o.kind === "relay" && o.pol === wanted.pol) up += p;
        else if (o.pol !== wanted.pol) xpi += p;
        else if (o.kind === "intermod") im += p;
        else cci += p;
    }
    const ratio = (x: number) => (x > 0 ? db(c / x) : Infinity);
    const total = ratio(n + up + xpi + asi + cci + im);
    return { carrierDbm: db(c) + 30, cn0DbHz: db(c / r.noise), cnDownDb: ratio(n), cnUpDb: ratio(up), cxpiDb: ratio(xpi), casiDb: ratio(asi),
        cciDb: ratio(cci), cimDb: ratio(im), cnTotalDb: total, pedestalDb: db(1 + up / n) };
}
