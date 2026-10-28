// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Terrestrial prediction methods: ground permittivity (P.527), smooth-Earth and terrain-profile diffraction (P.526),
 * troposcatter (P.617) and sporadic E (P.534).
 */
import { Stage, Description, Frame, Meta, withMeta, PsdBand, scalePsd, ParamSpec } from "@rsl/block";
import { needCarrier } from "../core/util";
import { fspl } from "../analysis/linkbudget";
import { Ground, GROUND_NAMES, ground } from "./ground";
import { knifeEdgeLossDb, ProfilePoint } from "./terrestrial";

const C = 299792458, R_KM = 6371, EPS0 = 8.8541878128e-12;

// ---- P.527-6 ----------------------------------------------------------------
/** conductivity equivalent to an imaginary relative permittivity */
const sigma = (im: number, freqHz: number) => im * 2 * Math.PI * freqHz * EPS0;

function debye(tempC: number) {
    const th = 300 / (tempC + 273.15) - 1, es = 77.66 + 103.3 * th;
    const f1 = 20.20 - 146.4 * th + 316 * th * th;
    return { es, e1: 0.0671 * es, einf: 3.52 - 7.52 * th, f1, f2: 39.8 * f1 };
}
const relax = (f: number, a: number, b: number, c: number, f1: number, f2: number) => ({
    re: (a - b) / (1 + (f / f1) ** 2) + (b - c) / (1 + (f / f2) ** 2) + c,
    im: (f / f1) * (a - b) / (1 + (f / f1) ** 2) + (f / f2) * (b - c) / (1 + (f / f2) ** 2),
});

/** pure or sea water: permittivity and conductivity at a frequency, temperature (C) and salinity (g/kg) */
export function waterGround(freqHz: number, tempC = 20, salinity = 35): Ground & { ionicSm: number } {
    const f = freqHz / 1e9, T = tempC, S = salinity, d = debye(T);
    const es = d.es * Math.exp(-3.33330e-3 * S + 4.74868e-6 * S * S);
    const f1 = d.f1 * (1 + S * (2.3232e-3 - 7.9208e-5 * T + 3.6764e-6 * T * T + 3.5594e-7 * T ** 3 + 8.9795e-9 * T ** 4));
    const e1 = d.e1 * Math.exp(-6.28908e-3 * S + 1.76032e-4 * S * S - 9.22144e-5 * T * S);
    const f2 = d.f2 * (1 + S * (-1.99723e-2 + 1.81176e-4 * T)), einf = d.einf * (1 + S * (-2.04265e-3 + 1.57883e-4 * T));
    let ionic = 0;
    if (S > 0) {
        const s35 = 2.903602 + 8.607e-2 * T + 4.738817e-4 * T * T - 2.991e-6 * T ** 3 + 4.3047e-9 * T ** 4;
        const R15 = S * (37.5109 + 5.45216 * S + 1.4409e-2 * S * S) / (1004.75 + 182.283 * S + S * S);
        const a0 = (6.9431 + 3.2841 * S - 9.9486e-2 * S * S) / (84.850 + 69.024 * S + S * S), a1 = 49.843 - 0.2276 * S + 0.198e-2 * S * S;
        ionic = s35 * R15 * (1 + a0 * (T - 15) / (a1 + T));
    }
    const r = relax(f, es, e1, einf, f1, f2), im = r.im + 18 * ionic / f;
    return { permittivity: r.re, conductivity: sigma(im, freqHz), ionicSm: ionic };
}

/** moist soil from its texture (percent sand and clay) and volumetric water content; densities in g/cm^3 */
export function soilGround(freqHz: number, o: { sandPct: number; clayPct: number; moisture: number; tempC?: number; bulkDensity?: number; particleDensity?: number }): Ground {
    const f = freqHz / 1e9, mv = Math.max(o.moisture, 1e-4), rs = o.particleDensity ?? 2.65, rb = o.bulkDensity ?? 1.5, d = debye(o.tempC ?? 20), alpha = 0.65;
    const s1 = 0.0467 + 0.2204 * rb - 0.004111 * o.sandPct - 0.006614 * o.clayPct;
    const s2 = -1.645 + 1.939 * rb - 0.0225622 * o.sandPct + 0.01594 * o.clayPct;
    const sr = (f / 1.35) * (s1 - s2) / (1 + (f / 1.35) ** 2), si = s2 + (s1 - s2) / (1 + (f / 1.35) ** 2);
    const w = relax(f, d.es, d.e1, d.einf, d.f1, d.f2), k = 18 * (rs - rb) / (f * rs * mv);
    const fwRe = w.re + sr * k, fwIm = w.im + si * k;
    const esm = (1.01 + 0.44 * rs) ** 2 - 0.062, b1 = 1.2748 - 0.00519 * o.sandPct - 0.00152 * o.clayPct, b2 = 1.33797 - 0.00603 * o.sandPct - 0.00166 * o.clayPct;
    const re = (1 + rb / rs * (esm ** alpha - 1) + mv ** b1 * Math.max(fwRe, 0) ** alpha - mv) ** (1 / alpha);
    const im = (mv ** b2 * Math.max(fwIm, 0) ** alpha) ** (1 / alpha);
    return { permittivity: re, conductivity: sigma(im, freqHz) };
}

// ---- P.526-16 section 3: smooth spherical Earth -----------------------------
export interface SmoothEarthInputs {
    freqHz: number; distanceM: number; txHeightM: number; rxHeightM: number;
    ground?: Ground; polarization?: "horizontal" | "vertical";
    /** effective Earth radius factor */
    k?: number;
}
/** first term of the residue series: loss relative to free space, dB (valid well beyond the horizon) */
function residue(i: SmoothEarthInputs, aeKm: number): number {
    const g = i.ground ?? ground("land"), f = i.freqHz / 1e6, vertical = (i.polarization ?? "vertical") === "vertical";
    let K = 0.001, beta = 1;
    if (!g.perfect) {
        const s = 18000 * g.conductivity / f;
        const KH = 0.36 * (aeKm * f) ** (-1 / 3) * ((g.permittivity - 1) ** 2 + s * s) ** -0.25;
        K = vertical ? KH * Math.sqrt(g.permittivity ** 2 + s * s) : KH;
        beta = (1 + 1.6 * K * K + 0.67 * K ** 4) / (1 + 4.5 * K * K + 1.53 * K ** 4);
    }
    const X = 2.188 * beta * f ** (1 / 3) * aeKm ** (-2 / 3) * i.distanceM / 1000;
    const F = X >= 1.6 ? 11 + 10 * Math.log10(X) - 17.6 * X : -20 * Math.log10(X) - 5.6488 * X ** 1.425;
    const G = (h: number) => {
        // B = beta Y, with Y = 9.575e-3 beta f^(2/3) ae^(-1/3) h
        const B = beta * 9.575e-3 * beta * f ** (2 / 3) * aeKm ** (-1 / 3) * h;
        const v = B > 2 ? 17.6 * Math.sqrt(B - 1.1) - 5 * Math.log10(B - 1.1) - 8 : 20 * Math.log10(B + 0.1 * B ** 3 || 1e-30);
        return Math.max(v, 2 + 20 * Math.log10(K));
    };
    return -(F + G(i.txHeightM) + G(i.rxHeightM));
}
/**
 * Diffraction loss over a smooth spherical Earth at any distance (P.526-16 section 3.2, stated for 10 MHz and above),
 * dB relative to free space. Below 10 MHz over sea with vertical polarization the series is inaccurate close in: the
 * Recommendation points to the LFMF-SmoothEarth program, which is not implemented.
 */
export function smoothEarthLossDb(i: SmoothEarthInputs): number {
    const aeKm = (i.k ?? 4 / 3) * R_KM, ae = aeKm * 1000, d = i.distanceM, h1 = Math.max(i.txHeightM, 0.01), h2 = Math.max(i.rxHeightM, 0.01);
    const lambda = C / i.freqHz;
    if (d >= Math.sqrt(2 * ae) * (Math.sqrt(h1) + Math.sqrt(h2))) return Math.max(0, residue(i, aeKm));
    const c = (h1 - h2) / (h1 + h2), m = d * d / (4 * ae * (h1 + h2));
    const b = 2 * Math.sqrt((m + 1) / (3 * m)) * Math.cos(Math.PI / 3 + Math.acos(3 * c / 2 * Math.sqrt(3 * m / (m + 1) ** 3)) / 3);
    const d1 = d / 2 * (1 + b), d2 = d - d1;
    const clearance = ((h1 - d1 * d1 / (2 * ae)) * d2 + (h2 - d2 * d2 / (2 * ae)) * d1) / d, required = 0.552 * Math.sqrt(d1 * d2 * lambda / d);
    if (clearance > required) return 0;
    const aem = 0.5 * (d / (Math.sqrt(h1) + Math.sqrt(h2))) ** 2, Ah = residue(i, aem / 1000);
    return Ah < 0 ? 0 : (1 - clearance / required) * Ah;
}

/**
 * Norton's surface wave over flat ground for antennas on the ground with vertical polarization: loss relative to the
 * field over a perfect conductor, dB (the usual numerical-distance approximation).
 */
export function surfaceWaveLossDb(freqHz: number, distanceM: number, g: Ground): number {
    if (g.perfect) return 0;
    const x = g.conductivity / (2 * Math.PI * freqHz * EPS0);
    const b2 = Math.atan2(g.permittivity + 1, x), b1 = Math.atan2(g.permittivity, x), b = 2 * b2 - b1;
    const lambda = C / freqHz, p = Math.PI * distanceM / (lambda * x) * Math.cos(b2) ** 2 / Math.cos(b1);
    const A = (2 + 0.3 * p) / (2 + p + 0.6 * p * p) - Math.sqrt(p / 2) * Math.exp(-0.6 * p) * Math.sin(b);
    return -20 * Math.log10(Math.max(Math.abs(A), 1e-12));
}

/**
 * Ground-wave loss relative to the field over a flat perfect conductor, dB, for vertical antennas at ground level:
 * the flat-Earth surface wave close in, the diffraction series over the curved Earth far out (whichever loses more).
 * An approximation to the ITU-R P.368 curves, not the P.368 program.
 */
export function groundWaveLossDb(freqHz: number, distanceM: number, g: Ground): number {
    const near = surfaceWaveLossDb(freqHz, distanceM, g);
    // curvature matters beyond roughly 80 km / f^(1/3) (f in MHz)
    const flat = 80e3 / (freqHz / 1e6) ** (1 / 3);
    if (distanceM <= flat) return near;
    const at = (d: number) => residue({ freqHz, distanceM: d, txHeightM: 0, rxHeightM: 0, ground: g, polarization: "vertical" }, 4 / 3 * R_KM);
    // continue from the flat-Earth value at the changeover with the slope of the curved-Earth series
    return surfaceWaveLossDb(freqHz, flat, g) + Math.max(0, at(distanceM) - at(flat));
}

// ---- P.526-16 section 4.5: general terrain profile (multiple edges) ---------
function bullington(profile: ProfilePoint[], hts: number, hrs: number, lambda: number, ae: number): number {
    const d = profile[profile.length - 1]!.distanceM / 1000, inner = profile.slice(1, -1), Ce = 1 / ae;
    const pts = inner.map(p => ({ di: p.distanceM / 1000, h: p.heightM }));
    const bulge = (di: number) => 500 * Ce * di * (d - di);
    const nu = (di: number, h: number) => (h + bulge(di) - (hts * (d - di) + hrs * di) / d) * Math.sqrt(0.002 * d / (lambda * di * (d - di)));
    const Stim = Math.max(...pts.map(p => (p.h + bulge(p.di) - hts) / p.di)), Str = (hrs - hts) / d;
    let Luc: number;
    if (Stim < Str) Luc = knifeEdgeLossDb(Math.max(...pts.map(p => nu(p.di, p.h))));
    else {
        const Srim = Math.max(...pts.map(p => (p.h + bulge(p.di) - hrs) / (d - p.di))), db = (hrs - hts + Srim * d) / (Stim + Srim);
        Luc = knifeEdgeLossDb((hts + Stim * db - (hts * (d - db) + hrs * db) / d) * Math.sqrt(0.002 * d / (lambda * db * (d - db))));
    }
    return Luc + (1 - Math.exp(-Luc / 6)) * (10 + 0.02 * d);
}

/**
 * Diffraction loss over any terrain profile, any number of obstacles (P.526-16 section 4.5, the Bullington
 * construction blended with the smooth-Earth method), dB. The profile starts at distance 0 under the transmitter and
 * ends under the receiver, heights above sea level; antenna heights are above ground.
 */
export function profileDiffractionDb(profile: ProfilePoint[], txHeightM: number, rxHeightM: number, freqHz: number,
        o: { k?: number; ground?: Ground; polarization?: "horizontal" | "vertical" } = {}): number {
    if (profile.length < 3 || profile[0]!.distanceM !== 0) throw new Error("profile needs at least three points starting at distance 0");
    const ae = (o.k ?? 4 / 3) * R_KM, lambda = C / freqHz, n = profile.length;
    const first = profile[0]!, last = profile[n - 1]!, d = last.distanceM / 1000;
    const hts = first.heightM + txHeightM, hrs = last.heightM + rxHeightM;
    const Lba = bullington(profile, hts, hrs, lambda, ae);
    // a smooth surface fitted to the terrain
    let v1 = 0, v2 = 0;
    for (let i = 1; i < n; i++) {
        const a = profile[i - 1]!, b = profile[i]!, da = a.distanceM / 1000, db = b.distanceM / 1000;
        v1 += (db - da) * (b.heightM + a.heightM);
        v2 += (db - da) * (b.heightM * (2 * db + da) + a.heightM * (db + 2 * da));
    }
    let hstp = (2 * v1 * d - v2) / (d * d), hsrp = (v2 - v1 * d) / (d * d);
    let hobs = -Infinity, at = -Infinity, ar = -Infinity;
    for (const p of profile.slice(1, -1)) {
        const di = p.distanceM / 1000, h = p.heightM - (hts * (d - di) + hrs * di) / d;
        hobs = Math.max(hobs, h); at = Math.max(at, h / di); ar = Math.max(ar, h / (d - di));
    }
    if (hobs > 0) { hstp -= hobs * at / (at + ar); hsrp -= hobs * ar / (at + ar); }
    const hte = hts - Math.min(hstp, first.heightM), hre = hrs - Math.min(hsrp, last.heightM);
    const Lbs = bullington(profile.map(p => ({ distanceM: p.distanceM, heightM: 0 })), hte, hre, lambda, ae);
    const smooth: SmoothEarthInputs = { freqHz, distanceM: last.distanceM, txHeightM: hte, rxHeightM: hre };
    if (o.k !== undefined) smooth.k = o.k;
    if (o.ground) smooth.ground = o.ground;
    smooth.polarization = o.polarization ?? "horizontal";
    return Lba + Math.max(smoothEarthLossDb(smooth) - Lbs, 0);
}

// ---- P.617-6 troposcatter ----------------------------------------------------
export interface TroposcatterInputs {
    freqHz: number; distanceM: number;
    txGainDbi: number; rxGainDbi: number;
    /** horizon elevation angles, mrad */
    txHorizonMrad?: number; rxHorizonMrad?: number;
    /** antenna altitudes and ground height above sea level, m */
    txAltitudeM?: number; rxAltitudeM?: number; groundM?: number;
    /** sea-level refractivity N0 and lapse in the lowest kilometre dN (maps of P.617; mid-latitude defaults) */
    n0?: number; dN?: number;
    /** time percentage the loss is not exceeded */
    percent?: number;
    k?: number;
}
/** median-hour transmission loss of a troposcatter path (including free space and antenna coupling loss), dB */
export function troposcatterLossDb(i: TroposcatterInputs): number {
    const d = i.distanceM / 1000, f = i.freqHz / 1e6, k = i.k ?? 4 / 3, a = 6370, p = i.percent ?? 50;
    const tt = i.txHorizonMrad ?? 0, tr = i.rxHorizonMrad ?? 0, theta = d * 1000 / (k * a) + tt + tr;
    const n0 = i.n0 ?? 325, dN = i.dN ?? 40, hb = 7.35;
    const ht = (i.txAltitudeM ?? 10) / 1000, hr = (i.rxAltitudeM ?? 10) / 1000, hs = (i.groundM ?? 0) / 1000;
    const Lc = 0.07 * Math.exp(0.055 * (i.txGainDbi + i.rxGainDbi));
    const beta = d / (2 * k * a) + tr / 1000 + (hr - ht) / d, th = theta / 1000;
    const leg = d * Math.sin(beta) / Math.sin(th), h0 = ht + leg * (leg / (2 * k * a) + Math.sin(tt / 1000));
    const F = 0.18 * n0 * Math.exp(-hs / hb) - 0.23 * dN, y = 0.035 * n0 * Math.exp(-h0 / hb);
    const Y = p < 50 ? y * (-Math.log10(p / 50)) ** 0.67 : -y * (-Math.log10((100 - p) / 50)) ** 0.67;
    return F + 22 * Math.log10(f) + 17.5 * Math.log10(theta * theta + 7 * theta + 4) + 17 * Math.log10(d) + Lc - Y;
}

// ---- P.534-6 sporadic E ------------------------------------------------------
/**
 * Sporadic-E propagation at VHF: slant length and loss between isotropic antennas, dB, for a layer of critical
 * frequency `foEsHz` (one hop up to 2600 km, two hops to 4000 km).
 */
export function sporadicE(freqHz: number, distanceM: number, foEsHz: number) {
    const d = distanceM / 1000, f = freqHz / 1e6, R0 = 8500, h = 120;
    const one = (x: number) => 40 / (1 + x / 130 + (x / 250) ** 2) + 0.2 * (x / 2600) ** 2 * (f / (foEsHz / 1e6)) + Math.exp((x - 1660) / 280);
    const hops = d <= 2600 ? 1 : 2;
    const gamma = hops === 1 ? one(d) : 2.6 * one(d / 2);
    const half = d / hops;
    const lengthKm = hops * 2 * Math.sqrt(R0 ** 2 + (R0 + h) ** 2 - 2 * R0 * (R0 + h) * Math.cos(half / (2 * R0)));
    // E = 104.8 - 20 log l - gamma (dBuV/m for 1 kW isotropic) is free space over the slant length, less gamma
    const l = hops === 1 ? lengthKm : 2 * Math.sqrt(R0 ** 2 + (R0 + h) ** 2 - 2 * R0 * (R0 + h) * Math.cos(d / (2 * R0)));
    const valid = d <= 4000 && (hops === 1 ? f / (foEsHz / 1e6) >= 1 && f / (foEsHz / 1e6) <= 8 : f / (foEsHz / 1e6) >= 2 && f / (foEsHz / 1e6) <= 5.5);
    return { lengthM: l * 1000, hops, ionosphericDb: gamma, lossDb: fspl(l * 1000, freqHz) + gamma, valid };
}

// ---- a block over the terrestrial methods -----------------------------------
/** A terrestrial path whose loss follows the ground-wave, smooth-Earth, troposcatter or sporadic-E method */
export class LongPath extends Stage {
    static override params: ParamSpec[] = [
        { name: "model", level: "basic" as const, label: "Model", type: "enum", default: "ground-wave", options: ["ground-wave", "smooth-earth", "troposcatter", "sporadic-e"] },
        { name: "distanceM", level: "basic" as const, label: "Distance", type: "number", default: 100e3, unit: "m", min: 1 },
        { name: "txHeightM", level: "advanced" as const, label: "Transmit antenna height", type: "number", default: 10, unit: "m", min: 0 },
        { name: "rxHeightM", level: "advanced" as const, label: "Receive antenna height", type: "number", default: 10, unit: "m", min: 0 },
        { name: "ground", level: "advanced" as const, label: "Ground", type: "enum", default: "land", options: GROUND_NAMES },
        { name: "polarization", level: "advanced" as const, label: "Polarization", type: "enum", default: "vertical", options: ["vertical", "horizontal"] },
        { name: "antennaGainDbi", level: "expert" as const, label: "Gain of each antenna (troposcatter coupling loss)", type: "number", default: 20, unit: "dBi" },
        { name: "foEsHz", level: "expert" as const, label: "Sporadic-E critical frequency", type: "number", default: 10e6, unit: "Hz", min: 1e6 },
        { name: "percent", level: "advanced" as const, label: "Time not exceeded (troposcatter)", type: "number", default: 50, unit: "%", min: 0.001, max: 99.999 },
    ];
    /** loss between isotropic antennas, dB */
    lossDb(freqHz: number): number {
        const f = Math.abs(freqHz), d = this.num("distanceM"), g = ground(String(this.params.ground));
        switch (this.params.model) {
            // antenna gains over ground already include the doubling of a vertical antenna's field
            case "ground-wave": return fspl(d, f) + groundWaveLossDb(f, d, g);
            case "smooth-earth": return fspl(d, f) + smoothEarthLossDb({ freqHz: f, distanceM: d, txHeightM: this.num("txHeightM"), rxHeightM: this.num("rxHeightM"), ground: g, polarization: this.params.polarization as "vertical" });
            case "troposcatter": return troposcatterLossDb({ freqHz: f, distanceM: d, txGainDbi: this.num("antennaGainDbi"), rxGainDbi: this.num("antennaGainDbi"), txAltitudeM: this.num("txHeightM"), rxAltitudeM: this.num("rxHeightM"), percent: this.num("percent") });
            default: return sporadicE(f, d, this.num("foEsHz")).lossDb;
        }
    }
    private meta(m: Meta, L: number): Meta {
        needCarrier("LongPath", m.fc);
        const length = this.params.model === "sporadic-e" ? sporadicE(Math.abs(m.fc), this.num("distanceM"), this.num("foEsHz")).lengthM : this.num("distanceM");
        const out = withMeta(m, { delay: m.delay + length / C, noiseTemp: m.noiseTemp / L });
        if (this.params.model === "sporadic-e" && !sporadicE(Math.abs(m.fc), this.num("distanceM"), this.num("foEsHz")).valid) out.tags.approx = true;
        return out;
    }
    process1(f: Frame): Frame {
        const L = 10 ** (this.lossDb(f.meta.fc) / 10);
        return { data: f.data.mul(1 / Math.sqrt(L)).astype(f.data.dtype.complex ? f.data.dtype : "cf32"), meta: this.meta(f.meta, L) };
    }
    override psd1(b: PsdBand): PsdBand { const L = 10 ** (this.lossDb(b.meta.fc) / 10); return scalePsd(b, 1 / L, this.meta(b.meta, L)); }
    describe(): Description {
        return { name: "Long terrestrial path", summary: "Ground wave, diffraction over the curved Earth, tropospheric scatter or sporadic E. Median loss only: fading is not simulated.",
            references: ["ITU-R P.526-16 sections 3 and 4.5", "ITU-R P.617-6", "ITU-R P.534-6", "Norton surface-wave approximation"] };
    }
}
