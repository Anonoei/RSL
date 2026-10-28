// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Irregular Terrain Model (Longley-Rice), point-to-point and area prediction modes.
 *
 * This is a TypeScript port, made 2026-11-25, of the C++ reference implementation of the National Telecommunications
 * and Information Administration (NTIA), https://github.com/NTIA/itm. NTIA software is not subject to copyright in the
 * United States and is provided as is; it is gratefully acknowledged here. Changes: language, naming, a reduced set of
 * entry points and warnings. Verified against the reference's test cases (tests/itm.test.js).
 */

export type ItmClimate = "equatorial" | "continental-subtropical" | "maritime-subtropical" | "desert"
    | "continental-temperate" | "maritime-temperate-land" | "maritime-temperate-sea";
const CLIMATES: ItmClimate[] = ["equatorial", "continental-subtropical", "maritime-subtropical", "desert",
    "continental-temperate", "maritime-temperate-land", "maritime-temperate-sea"];
export type ItmSiting = "random" | "careful" | "very-careful";

export interface ItmCommon {
    txHeightM: number; rxHeightM: number;
    freqHz: number;
    polarization?: "horizontal" | "vertical";
    /** relative permittivity and conductivity (S/m) of the ground */
    permittivity?: number; conductivity?: number;
    /** sea-level surface refractivity, N-units */
    n0?: number;
    climate?: ItmClimate;
    /** variability mode 0 to 3 (single message, accidental, mobile, broadcast), plus 10 and/or 20 */
    mdvar?: number;
    /** percentages of time, locations and situations for which the loss is not exceeded */
    time?: number; location?: number; situation?: number;
}
export interface ItmResult {
    /** basic transmission loss, dB */
    lossDb: number;
    mode: "line-of-sight" | "diffraction" | "troposcatter";
    /** reference attenuation and free-space loss, dB */
    attenuationDb: number; freeSpaceDb: number;
    /** terrain irregularity, m */
    deltaH: number;
    /** conditions near or beyond the model's limits */
    warnings: string[];
}

type Pair = [number, number];
interface Cx { re: number; im: number }

const A0 = 6370e3, A9000 = 9000e3, THIRD = 1 / 3;
const dim = (x: number, y: number) => (x > y ? x - y : 0);
const abs = (z: Cx) => Math.hypot(z.re, z.im);
const cdiv = (a: Cx, b: Cx): Cx => { const d = b.re * b.re + b.im * b.im; return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d }; };
const csqrt = (z: Cx): Cx => { const r = abs(z); return { re: Math.sqrt((r + z.re) / 2), im: (z.im < 0 ? -1 : 1) * Math.sqrt(Math.max(0, r - z.re) / 2) }; };

interface Terrain {
    zg: Cx; gammaE: number; ns: number;
    thetaHzn: Pair; dHzn: Pair; he: Pair; h: Pair; deltaH: number; d: number;
}

function initialize(fMhz: number, hSys: number, n0: number, vertical: boolean, eps: number, sigma: number) {
    const ns = hSys === 0 ? n0 : n0 * Math.exp(-hSys / 9460);
    const gammaE = 157e-9 * (1 - 0.04665 * Math.exp(ns / 179.3));
    const er: Cx = { re: eps, im: 18000 * sigma / fMhz };
    let zg = csqrt({ re: er.re - 1, im: er.im });
    if (vertical) zg = cdiv(zg, er);
    return { zg, gammaE, ns };
}

// ---- terrain analysis: pfl = [number of intervals, spacing (m), heights ...] --------------------------------------
function findHorizons(pfl: ArrayLike<number>, ae: number, h: Pair): { theta: Pair; dist: Pair } {
    const np = Math.trunc(pfl[0]!), xi = pfl[1]!, d = pfl[0]! * pfl[1]!, ztx = pfl[2]! + h[0], zrx = pfl[np + 2]! + h[1];
    const theta: Pair = [(zrx - ztx) / d - d / (2 * ae), -(zrx - ztx) / d - d / (2 * ae)], dist: Pair = [d, d];
    let dtx = 0, drx = d;
    for (let i = 1; i < np; i++) {
        dtx += xi; drx -= xi;
        const t = (pfl[i + 2]! - ztx) / dtx - dtx / (2 * ae), r = -(zrx - pfl[i + 2]!) / drx - drx / (2 * ae);
        if (t > theta[0]) { theta[0] = t; dist[0] = dtx; }
        if (r > theta[1]) { theta[1] = r; dist[1] = drx; }
    }
    return { theta, dist };
}

function leastSquares(pfl: ArrayLike<number>, dStart: number, dEnd: number): Pair {
    const np = Math.trunc(pfl[0]!);
    let iStart = Math.trunc(dim(dStart / pfl[1]!, 0)), iEnd = np - Math.trunc(dim(np, dEnd / pfl[1]!));
    if (iEnd <= iStart) { iStart = Math.trunc(dim(iStart, 1)); iEnd = np - Math.trunc(dim(np, iEnd + 1)); }
    const length = iEnd - iStart;
    let mid = -0.5 * length;
    const midEnd = iEnd + mid;
    let sum = 0.5 * (pfl[iStart + 2]! + pfl[iEnd + 2]!), scaled = 0.5 * (pfl[iStart + 2]! - pfl[iEnd + 2]!) * mid;
    for (let i = 2; i <= length; i++) { iStart++; mid++; sum += pfl[iStart + 2]!; scaled += pfl[iStart + 2]! * mid; }
    sum /= length; scaled = scaled * 12 / ((length * length + 2) * length);
    return [sum - scaled * midEnd, sum + scaled * (np - midEnd)];
}

function deltaHOf(pfl: ArrayLike<number>, dStart: number, dEnd: number): number {
    const np = Math.trunc(pfl[0]!);
    let xStart = dStart / pfl[1]!, xEnd = dEnd / pfl[1]!;
    if (xEnd - xStart < 2) return 0;
    const p10 = Math.min(Math.max(4, Math.trunc(0.1 * (xEnd - xStart + 8))), 25), n = 10 * p10 - 5, p90 = n - p10, nps = n - 1;
    const s = new Float64Array(n + 2);
    s[0] = nps; s[1] = 1;
    xEnd = (xEnd - xStart) / nps;
    let i = Math.trunc(xStart);
    xStart -= Math.fround(i + 1);
    for (let j = 0; j < n; j++) {
        while (xStart > 0 && i + 1 < np) { xStart--; i++; }
        s[j + 2] = pfl[i + 3]! + (pfl[i + 3]! - pfl[i + 2]!) * xStart;
        xStart += xEnd;
    }
    let [y1, y2] = leastSquares(s, 0, nps);
    y2 = (y2 - y1) / nps;
    const diffs: number[] = [];
    for (let j = 0; j < n; j++) { diffs.push(s[j + 2]! - y1); y1 += y2; }
    diffs.sort((a, b) => b - a);
    return (diffs[p10 - 1]! - diffs[p90]!) / (1 - 0.8 * Math.exp(-(dEnd - dStart) / 50e3));
}

function quickPfl(pfl: ArrayLike<number>, gammaE: number, h: Pair) {
    const d = pfl[0]! * pfl[1]!, np = Math.trunc(pfl[0]!), ae = 1 / gammaE;
    const { theta, dist } = findHorizons(pfl, ae, h);
    const start = Math.min(15 * h[0], 0.1 * dist[0]), end = d - Math.min(15 * h[1], 0.1 * dist[1]);
    const deltaH = deltaHOf(pfl, start, end), he: Pair = [0, 0];
    if (dist[0] + dist[1] > 1.5 * d) {
        const [a, b] = leastSquares(pfl, start, end);
        he[0] = h[0] + dim(pfl[2]!, a); he[1] = h[1] + dim(pfl[np + 2]!, b);
        const horizon = (i: 0 | 1) => Math.sqrt(2 * he[i] * ae) * Math.exp(-0.07 * Math.sqrt(deltaH / Math.max(he[i], 5)));
        dist[0] = horizon(0); dist[1] = horizon(1);
        const combined = dist[0] + dist[1];
        if (combined <= d) {
            const q = (d / combined) ** 2;
            for (const i of [0, 1] as const) { he[i] *= q; dist[i] = horizon(i); }
        }
        for (const i of [0, 1] as const) {
            const q = Math.sqrt(2 * he[i] * ae);
            theta[i] = (0.65 * deltaH * (q / dist[i] - 1) - 2 * he[i]) / q;
        }
    } else {
        const [a] = leastSquares(pfl, start, 0.9 * dist[0]);
        he[0] = h[0] + dim(pfl[2]!, a);
        const [, b] = leastSquares(pfl, d - 0.9 * dist[1], end);
        he[1] = h[1] + dim(pfl[np + 2]!, b);
    }
    return { thetaHzn: theta, dHzn: dist, he, deltaH, d };
}

function initializeArea(siting: [ItmSiting, ItmSiting], gammaE: number, deltaH: number, h: Pair) {
    const he: Pair = [0, 0], dHzn: Pair = [0, 0], thetaHzn: Pair = [0, 0];
    for (const i of [0, 1] as const) {
        if (siting[i] === "random") he[i] = h[i];
        else {
            let B = siting[i] === "careful" ? 4 : 9;
            if (h[i] < 5) B *= Math.sin(0.1 * Math.PI * h[i]);
            he[i] = h[i] + (1 + B) * Math.exp(-Math.min(20, 2 * h[i] / Math.max(1e-3, deltaH)));
        }
        const dLs = Math.sqrt(2 * he[i] / gammaE);
        dHzn[i] = dLs * Math.exp(-0.07 * Math.sqrt(deltaH / Math.max(he[i], 5)));
        thetaHzn[i] = (0.65 * deltaH * (dLs / dHzn[i] - 1) - 2 * he[i]) / dLs;
    }
    return { he, dHzn, thetaHzn };
}

// ---- reference attenuation -----------------------------------------------------------------------------------------
const roughness = (d: number, deltaH: number) => deltaH * (1 - 0.8 * Math.exp(-d / 50e3));
const sigmaH = (deltaH: number) => 0.78 * deltaH * Math.exp(-0.5 * deltaH ** 0.25);
const fresnel = (v2: number) => (v2 < 5.76 ? 6.02 + 9.11 * Math.sqrt(v2) - 1.27 * v2 : 12.953 + 10 * Math.log10(v2));

function knifeEdge(d: number, f: number, ae: number, thetaLos: number, dHzn: Pair) {
    const theta = d / ae - thetaLos, nlos = d - (dHzn[0] + dHzn[1]);
    const v = (dh: number) => 0.0795775 * (f / 47.7) * theta ** 2 * dh * nlos / (nlos + dh);
    return fresnel(v(dHzn[0])) + fresnel(v(dHzn[1]));
}

function heightFunction(x: number, K: number): number {
    if (x < 200) {
        const w = -Math.log(K);
        if (K < 1e-5 || x * w ** 3 > 5495) return x > 1 ? 17.372 * Math.log(x) - 117 : -117;
        return 2.5e-5 * x ** 2 / K - 8.686 * w - 15;
    }
    let r = 0.05751 * x - 4.343 * Math.log(x);
    if (x < 2000) { const w = 0.0134 * x * Math.exp(-0.005 * x); r = (1 - w) * r + w * (17.372 * Math.log(x) - 117); }
    return r;
}

function smoothEarth(d: number, f: number, ae: number, thetaLos: number, dHzn: Pair, he: Pair, zg: Cx) {
    const theta = d / ae - thetaLos, dML = dHzn[0] + dHzn[1];
    const a = [(d - dML) / (d / ae - thetaLos), 0.5 * dHzn[0] ** 2 / he[0], 0.5 * dHzn[1] ** 2 / he[1]];
    const km = [a[0]! * theta / 1000, dHzn[0] / 1000, dHzn[1] / 1000];
    const C0 = a.map(v => ((4 / 3) * A0 / v) ** THIRD), K = C0.map(c => 0.017778 * c * f ** -THIRD / abs(zg)), B0 = K.map(k => 1.607 - k);
    const x = [0, 0, 0];
    x[1] = B0[1]! * C0[1]! ** 2 * f ** THIRD * km[1]!;
    x[2] = B0[2]! * C0[2]! ** 2 * f ** THIRD * km[2]!;
    x[0] = B0[0]! * C0[0]! ** 2 * f ** THIRD * km[0]! + x[1] + x[2];
    const G = 0.05751 * x[0] - 10 * Math.log10(x[0]);
    return G - heightFunction(x[1], K[1]!) - heightFunction(x[2], K[2]!) - 20;
}

function diffraction(d: number, t: Terrain, f: number, thetaLos: number, dsML: number, p2p: boolean) {
    const ae = 1 / t.gammaE;
    const Ak = knifeEdge(d, f, ae, thetaLos, t.dHzn), Ase = smoothEarth(d, f, ae, thetaLos, t.dHzn, t.he, t.zg);
    const clutter = Math.min(15, 5 * Math.log10(1 + 1e-5 * t.h[0] * t.h[1] * f * sigmaH(roughness(dsML, t.deltaH))));
    const dh = roughness(d, t.deltaH);
    let q = t.h[0] * t.h[1];
    const qk = t.he[0] * t.he[1] - q;
    if (p2p) q += 10;
    const term = Math.sqrt(1 + qk / q), dML = t.dHzn[0] + t.dHzn[1];
    q = (term + (-thetaLos * ae + dML) / d) * Math.min(dh * f / 47.7, 6283.2);
    const w = 25.1 / (25.1 + Math.sqrt(q));
    return w * Ase + (1 - w) * Ak + clutter;
}

function lineOfSight(d: number, t: Terrain, Md: number, Ad0: number, dsML: number, f: number) {
    const sigma = sigmaH(roughness(d, t.deltaH)), wn = f / 47.7, sum = t.he[0] + t.he[1];
    const sinPsi = sum / Math.sqrt(d * d + sum * sum);
    const frac = cdiv({ re: sinPsi - t.zg.re, im: -t.zg.im }, { re: sinPsi + t.zg.re, im: t.zg.im });
    const damp = Math.exp(-Math.min(10, wn * sigma * sinPsi));
    let re = frac.re * damp, im = frac.im * damp;
    const q = re * re + im * im;
    if (q < 0.25 || q < sinPsi) { const k = Math.sqrt(sinPsi / q); re *= k; im *= k; }
    let phi = wn * 2 * t.he[0] * t.he[1] / d;
    if (phi > Math.PI / 2) phi = Math.PI - (Math.PI / 2) ** 2 / phi;
    const rr = Math.cos(phi) + re, ri = -Math.sin(phi) + im;
    const At = -10 * Math.log10(rr * rr + ri * ri), Ad = Md * d + Ad0;
    const w = 1 / (1 + f * t.deltaH / Math.max(10e3, dsML));
    return w * At + (1 - w) * Ad;
}

function h0Curve(j: number, r: number) {
    const a = [25, 80, 177, 395, 705], b = [24, 45, 68, 80, 105];
    return 10 * Math.log10(1 + a[j]! * (1 / r) ** 4 + b[j]! * (1 / r) ** 2);
}
function h0Function(r: number, etaS: number) {
    const e = Math.min(Math.max(etaS, 1), 5), i = Math.trunc(e), q = e - i, base = h0Curve(i - 1, r);
    return q !== 0 ? (1 - q) * base + q * h0Curve(i, r) : base;
}
const fFunction = (td: number) => {
    const i = td <= 10e3 ? 0 : td <= 70e3 ? 1 : 2;
    return [133.4, 104.6, 71.8][i]! + [0.332e-3, 0.212e-3, 0.157e-3][i]! * td + [-10, -2.5, 5][i]! * Math.log10(td);
};

/** `memo.h0` carries the frequency-gain function from one call to the next, as in the reference */
function troposcatter(d: number, t: Terrain, f: number, thetaLos: number, memo: { h0: number }) {
    const ae = 1 / t.gammaE, wn = f / 47.7;
    let H0: number;
    if (memo.h0 > 15) H0 = memo.h0;
    else {
        let ad = t.dHzn[0] - t.dHzn[1], rr = t.he[1] / t.he[0];
        if (ad < 0) { ad = -ad; rr = 1 / rr; }
        const theta = t.thetaHzn[0] + t.thetaHzn[1] + d / ae, r1 = 2 * wn * theta * t.he[0], r2 = 2 * wn * theta * t.he[1];
        if (r1 < 0.2 && r2 < 0.2) return 1001;
        let s = (d - ad) / (d + ad);
        const q = Math.min(Math.max(0.1, rr / s), 10);
        s = Math.max(0.1, s);
        const h0m = (d - ad) * (d + ad) * theta * 0.25 / d;
        const etaS = (h0m / 1.7556e3) * (1 + (0.031 - t.ns * 2.32e-3 + t.ns ** 2 * 5.67e-6) * Math.exp(-(Math.min(1.7, h0m / 8e3) ** 6)));
        const H00 = (h0Function(r1, etaS) + h0Function(r2, etaS)) / 2;
        const dH0 = Math.min(H00, 6 * (0.6 - Math.log10(Math.max(etaS, 1))) * Math.log10(s) * Math.log10(q));
        H0 = Math.max(H00 + dH0, 0);
        if (etaS < 1) H0 = etaS * H0 + (1 - etaS) * 10 * Math.log10(((1 + Math.SQRT2 / r1) * (1 + Math.SQRT2 / r2)) ** 2 * (r1 + r2) / (r1 + r2 + 2 * Math.SQRT2));
        if (H0 > 15 && memo.h0 >= 0) H0 = memo.h0;
    }
    memo.h0 = H0;
    const th = d / ae - thetaLos;
    return fFunction(th * d) + 10 * Math.log10(wn * 47.7 * th ** 4) - 0.1 * (t.ns - 301) * Math.exp(-th * d / 40e3) + H0;
}

function referenceAttenuation(t: Terrain, f: number, p2p: boolean, warn: Set<string>) {
    const ae = 1 / t.gammaE, d = t.d;
    const dS: Pair = [Math.sqrt(2 * t.he[0] * ae), Math.sqrt(2 * t.he[1] * ae)], dsML = dS[0] + dS[1], dML = t.dHzn[0] + t.dHzn[1];
    const thetaLos = -Math.max(t.thetaHzn[0] + t.thetaHzn[1], -dML / ae);
    for (const i of [0, 1] as const) {
        const end = i ? "receive" : "transmit";
        if (Math.abs(t.thetaHzn[i]) > 200e-3) warn.add(`large ${end} horizon angle`);
        if (t.dHzn[i] < 0.1 * dS[i] || t.dHzn[i] > 3 * dS[i]) warn.add(`unusual ${end} horizon distance`);
    }
    if (t.ns < 150 || t.ns > 400) throw new Error(`ITM: surface refractivity ${t.ns.toFixed(0)} is outside 150 to 400`);
    if (t.ns < 250) warn.add("small surface refractivity");
    if (ae < 4000000 || ae > 13333333) throw new Error("ITM: effective Earth radius out of range");
    if (t.zg.re <= Math.abs(t.zg.im)) throw new Error("ITM: ground impedance out of range");
    const scale = (ae ** 2 / f) ** THIRD;
    const d3 = Math.max(dsML, dML + 5 * scale), d4 = d3 + 10 * scale;
    const A3 = diffraction(d3, t, f, thetaLos, dsML, p2p), A4 = diffraction(d4, t, f, thetaLos, dsML, p2p);
    const Md = (A4 - A3) / (d4 - d3), Ad0 = A3 - Md * d3;
    if (d < Math.abs(t.he[0] - t.he[1]) / 200e-3 || d < 1e3) warn.add("path very short for the model");
    if (d > 1000e3) warn.add("path very long for the model");
    let A: number, mode: ItmResult["mode"];
    if (d < dsML) {
        const AsML = dsML * Md + Ad0;
        let d0 = 0.04 * f * t.he[0] * t.he[1], d1: number;
        if (Ad0 >= 0) { d0 = Math.min(d0, 0.5 * dML); d1 = d0 + 0.25 * (dML - d0); }
        else d1 = Math.max(-Ad0 / Md, 0.25 * dML);
        const A1 = lineOfSight(d1, t, Md, Ad0, dsML, f);
        let flag = false, k1 = 0, k2 = 0;
        if (d0 < d1) {
            const Aat0 = lineOfSight(d0, t, Md, Ad0, dsML, f), q = Math.log(dsML / d0);
            k2 = Math.max(0, ((dsML - d0) * (A1 - Aat0) - (d1 - d0) * (AsML - Aat0)) / ((dsML - d0) * Math.log(d1 / d0) - (d1 - d0) * q));
            flag = Ad0 > 0 || k2 > 0;
            if (flag) {
                k1 = (AsML - Aat0 - k2 * q) / (dsML - d0);
                if (k1 < 0) { k1 = 0; k2 = dim(AsML, Aat0) / q; if (k2 === 0) k1 = Md; }
            }
        }
        if (!flag) { k1 = dim(AsML, A1) / (dsML - d1); k2 = 0; if (k1 === 0) k1 = Md; }
        const Ao = AsML - k1 * dsML - k2 * Math.log(dsML);
        A = Ao + k1 * d + k2 * Math.log(d); mode = "line-of-sight";
    } else {
        const d5 = dML + 200e3, d6 = dML + 400e3, memo = { h0: -1 };
        const A6 = troposcatter(d6, t, f, thetaLos, memo), A5 = troposcatter(d5, t, f, thetaLos, memo);
        let Ms: number, As0: number, dx: number;
        if (A5 < 1000) {
            Ms = (A6 - A5) / 200e3;
            dx = Math.max(dsML, dML + 1.088 * scale * Math.log(f), (A5 - Ad0 - Ms * d5) / (Md - Ms));
            As0 = (Md - Ms) * dx + Ad0;
        } else { Ms = Md; As0 = Ad0; dx = 10e6; }
        if (d > dx) { A = Ms * d + As0; mode = "troposcatter"; }
        else { A = Md * d + Ad0; mode = "diffraction"; }
    }
    return { A: Math.max(A, 0), mode };
}

// ---- statistics ----------------------------------------------------------------------------------------------------
function inverseQ(q: number) {
    const x = q > 0.5 ? 1 - q : q, T = Math.sqrt(-2 * Math.log(x));
    const z = ((0.010328 * T + 0.802853) * T + 2.515516) / (((0.001308 * T + 0.189269) * T + 1.432788) * T + 1);
    return q > 0.5 ? -(T - z) : T - z;
}
const curve = (c1: number, c2: number, x1: number, x2: number, x3: number, de: number) =>
    (c1 + c2 / (1 + ((de - x2) / x3) ** 2)) * (de / x1) ** 2 / (1 + (de / x1) ** 2);

// tables of the reference implementation, one column per climate
const ALL_YEAR = [
    [-9.67, -0.62, 1.26, -9.21, -0.62, -0.39, 3.15], [12.7, 9.19, 15.5, 9.05, 9.19, 2.86, 857.9],
    [144.9e3, 228.9e3, 262.6e3, 84.1e3, 228.9e3, 141.7e3, 2222e3], [190.3e3, 205.2e3, 185.2e3, 101.1e3, 205.2e3, 315.9e3, 164.8e3],
    [133.8e3, 143.6e3, 99.8e3, 98.6e3, 143.6e3, 167.4e3, 116.3e3],
];
const MINUS = [[2.13, 2.66, 6.11, 1.98, 2.68, 6.86, 8.51], [159.5, 7.67, 6.65, 13.11, 7.16, 10.38, 169.8],
    [762.2e3, 100.4e3, 138.2e3, 139.1e3, 93.7e3, 187.8e3, 609.8e3], [123.6e3, 172.5e3, 242.2e3, 132.7e3, 186.8e3, 169.6e3, 119.9e3],
    [94.5e3, 136.4e3, 178.6e3, 193.5e3, 133.5e3, 108.9e3, 106.6e3]];
const PLUS = [[2.11, 6.87, 10.08, 3.68, 4.75, 8.58, 8.43], [102.3, 15.53, 9.60, 159.3, 8.12, 13.97, 8.19],
    [636.9e3, 138.7e3, 165.3e3, 464.4e3, 93.2e3, 216.0e3, 136.2e3], [134.8e3, 143.7e3, 225.7e3, 93.1e3, 135.9e3, 152.0e3, 188.5e3],
    [95.6e3, 98.6e3, 129.7e3, 94.2e3, 113.4e3, 122.7e3, 122.9e3]];
const CD = [1.224, 0.801, 1.380, 1.000, 1.224, 1.518, 1.518], ZD = [1.282, 2.161, 1.282, 20.0, 1.282, 1.282, 1.282];
const BFM = [[1, 1, 1, 1, 0.92, 1, 1], [0, 0, 0, 0, 0.25, 0, 0], [0, 0, 0, 0, 1.77, 0, 0]];
const BFP = [[1, 0.93, 1, 0.93, 0.93, 1, 1], [0, 0.31, 0, 0.19, 0.31, 0, 0], [0, 2, 0, 1.79, 2, 0, 0]];

function variability(o: Required<Pick<ItmCommon, "time" | "location" | "situation" | "mdvar">>, climate: number, t: Terrain, f: number, Aref: number, warn: Set<string>) {
    let zT = inverseQ(o.time / 100), zL = inverseQ(o.location / 100);
    const zS = inverseQ(o.situation / 100), c = climate, wn = f / 47.7;
    const dex = Math.sqrt(2 * A9000 * t.he[0]) + Math.sqrt(2 * A9000 * t.he[1]) + (575.7e12 / wn) ** THIRD;
    const de = t.d < dex ? 130e3 * t.d / dex : 130e3 + t.d - dex;
    let mode = o.mdvar;
    const plus20 = mode >= 20;
    if (plus20) mode -= 20;
    const sigmaS = plus20 ? 0 : 5 + 3 * Math.exp(-de / 100e3);
    const plus10 = mode >= 10;
    if (plus10) mode -= 10;
    const col = (table: number[][]) => table.map(r => r[c]!) as [number, number, number, number, number];
    const median = curve(...col(ALL_YEAR), de);
    if (mode === 0) { zT = zS; zL = zS; } else if (mode === 1) zL = zS; else if (mode === 2) zL = zT;
    if (Math.abs(zT) > 3.1 || Math.abs(zL) > 3.1 || Math.abs(zS) > 3.1) warn.add("percentages far in the tail of the distribution");
    const dh = roughness(t.d, t.deltaH), sigmaL = plus10 ? 0 : 10 * wn * dh / (wn * dh + 13), YL = sigmaL * zL, q = Math.log(0.133 * wn);
    const gMinus = BFM[0]![c]! + BFM[1]![c]! / ((BFM[2]![c]! * q) ** 2 + 1), gPlus = BFP[0]![c]! + BFP[1]![c]! / ((BFP[2]![c]! * q) ** 2 + 1);
    const sMinus = curve(...col(MINUS), de) * gMinus, sPlus = curve(...col(PLUS), de) * gPlus;
    const sTD = CD[c]! * sPlus, tgtd = (sPlus - sTD) * ZD[c]!;
    const sigmaT = zT < 0 ? sMinus : zT <= ZD[c]! ? sPlus : sTD + tgtd / zT, YT = sigmaT * zT;
    const YS2 = sigmaS ** 2 + YT ** 2 / (7.8 + zS ** 2) + YL ** 2 / (24 + zS ** 2);
    let YR: number, YS: number;
    if (mode === 0) { YR = 0; YS = Math.sqrt(sigmaT ** 2 + sigmaL ** 2 + YS2) * zS; }
    else if (mode === 1) { YR = YT; YS = Math.sqrt(sigmaL ** 2 + YS2) * zS; }
    else if (mode === 2) { YR = Math.sqrt(sigmaT ** 2 + sigmaL ** 2) * zT; YS = Math.sqrt(YS2) * zS; }
    else { YR = YT + YL; YS = Math.sqrt(YS2) * zS; }
    const r = Aref - median - YR - YS;
    return r < 0 ? r * (29 - r) / (29 - 10 * r) : r;
}

// ---- entry points --------------------------------------------------------------------------------------------------
function settings(i: ItmCommon, warn: Set<string>) {
    const o = { polarization: "vertical", permittivity: 15, conductivity: 0.008, n0: 301, climate: "continental-temperate" as ItmClimate,
        mdvar: 12, time: 50, location: 50, situation: 50, ...i };
    const f = i.freqHz / 1e6, climate = CLIMATES.indexOf(o.climate), bad = (what: string) => { throw new Error(`ITM: ${what} out of range`); };
    for (const h of [i.txHeightM, i.rxHeightM]) { if (h < 0.5 || h > 3000) bad("antenna height"); if (h < 1 || h > 1000) warn.add("antenna height near its limits"); }
    if (climate < 0) bad("climate");
    if (o.n0 < 250 || o.n0 > 400) bad("refractivity N0");
    if (f < 20 || f > 20000) bad("frequency");
    if (f < 40 || f > 10000) warn.add("frequency near its limits");
    if (o.permittivity < 1) bad("permittivity");
    if (!(o.conductivity > 0)) bad("conductivity");
    if (!(o.mdvar >= 0 && o.mdvar <= 33 && o.mdvar % 10 <= 3)) bad("variability mode");
    for (const p of [o.time, o.location, o.situation]) if (!(p > 0 && p < 100)) bad("percentage");
    return { o, f, climate };
}

function finish(i: ItmCommon, t: Terrain, p2p: boolean, warn: Set<string>): ItmResult {
    const { o, f, climate } = settings(i, warn);
    const { A, mode } = referenceAttenuation(t, f, p2p, warn);
    const fs = 32.45 + 20 * Math.log10(f) + 20 * Math.log10(t.d / 1000);
    return { lossDb: fs + variability(o, climate, t, f, A, warn), mode, attenuationDb: A, freeSpaceDb: fs, deltaH: t.deltaH, warnings: [...warn] };
}

/** Point-to-point loss over a terrain profile of equally spaced heights (m above sea level), transmitter to receiver */
export function itmPointToPoint(i: ItmCommon & { heightsM: ArrayLike<number>; spacingM: number }): ItmResult {
    const warn = new Set<string>(), { o, f } = settings(i, warn), np = i.heightsM.length - 1;
    if (np < 2 || !(i.spacingM > 0)) throw new Error("ITM: the profile needs at least three heights and a positive spacing");
    const pfl = [np, i.spacingM, ...Array.from(i.heightsM)];
    const p10 = Math.trunc(0.1 * np);
    let hSys = 0;
    for (let k = p10; k <= np - p10; k++) hSys += pfl[k + 2]!;
    hSys /= np - 2 * p10 + 1;
    const ground = initialize(f, hSys, o.n0, o.polarization === "vertical", o.permittivity, o.conductivity);
    const h: Pair = [i.txHeightM, i.rxHeightM];
    return finish(i, { ...ground, h, ...quickPfl(pfl, ground.gammaE, h) }, true, warn);
}

/** Area prediction: loss at a distance over terrain described only by its irregularity `deltaHM` */
export function itmArea(i: ItmCommon & { distanceM: number; deltaHM: number; txSiting?: ItmSiting; rxSiting?: ItmSiting }): ItmResult {
    const warn = new Set<string>(), { o, f } = settings(i, warn);
    if (!(i.distanceM > 0) || !(i.deltaHM >= 0)) throw new Error("ITM: distance must be positive and delta h non-negative");
    const ground = initialize(f, 0, o.n0, o.polarization === "vertical", o.permittivity, o.conductivity);
    const h: Pair = [i.txHeightM, i.rxHeightM];
    const area = initializeArea([i.txSiting ?? "random", i.rxSiting ?? "random"], ground.gammaE, i.deltaHM, h);
    return finish(i, { ...ground, h, ...area, deltaH: i.deltaHM, d: i.distanceM }, false, warn);
}
