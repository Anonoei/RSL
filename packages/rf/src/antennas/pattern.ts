// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Reflector antenna radiation pattern: circular-aperture diffraction (nulls and sidelobes), central blockage,
 * surface-error scattering, and the beam squint / cross-polarization of an offset-fed reflector.
 * Sources for every formula and number: docs/REFERENCES.md, "Antennas".
 */
import * as dsp from "@rsl/dsp";
import { Jones, plf } from "./polarization";

const C = 299792458, RAD = Math.PI / 180;

export interface Reflector {
    /** diameter of the circular (projected) aperture, m */
    diameterM: number;
    /** aperture efficiency, excluding blockage and the surface error given separately */
    efficiency: number;
    /** edge illumination below the center, dB: 0 = uniform aperture; parabolic-on-pedestal otherwise */
    edgeTaperDb?: number;
    /** central blockage diameter / dish diameter (center-fed only) */
    blockageRatio?: number;
    /** rms surface error, mm */
    surfaceRmsMm?: number;
    /** correlation distance of the surface errors, m */
    correlationM?: number;
    /** isotropic floor from spillover and far scattering, dBi */
    floorDbi?: number;
    /** offset-fed geometry; omit for an axisymmetric dish */
    offset?: { fOverD: number; feedAngleDeg: number };
}

/** J1(x)/x */
const l1 = (x: number) => (Math.abs(x) < 1e-6 ? 0.5 - x * x / 16 : dsp.special.j1(x) / x);
/** J2(x)/x^2 (series near 0, where the recurrence cancels) */
const l2 = (x: number) => {
    if (Math.abs(x) < 0.1) return 1 / 8 - x * x / 96 + x ** 4 / 3072;
    return (2 * dsp.special.j1(x) / x - dsp.special.j0(x)) / (x * x);
};

/** unnormalized field of the illuminated aperture, minus the blocked center */
function apertureSum(u: number, c: number, b: number): number {
    return c * l1(u) + (1 - c) * 2 * l2(u) - b * b * l1(b * u);
}

/**
 * Normalized far field F(u), F(0) = 1, signed (sidelobes alternate), of a circular aperture with illumination
 * g(r) = C + (1 - C)(1 - r^2), C = 10^(-edgeTaperDb/20), and an opaque central disk of relative diameter `blockage`.
 * u = (pi D / lambda) sin(theta).
 */
export function aperturePattern(u: number, edgeTaperDb = 0, blockage = 0): number {
    const c = 10 ** (-edgeTaperDb / 20);
    return apertureSum(u, c, blockage) / apertureSum(0, c, blockage);
}

/** boresight power factor lost to central blockage: (1 - blocked share of the illumination)^2 */
export function blockageFactor(edgeTaperDb = 0, blockage = 0): number {
    const c = 10 ** (-edgeTaperDb / 20);
    return (apertureSum(0, c, blockage) / apertureSum(0, c, 0)) ** 2;
}

/** Ruze on-axis gain factor exp(-(4 pi eps / lambda)^2) */
export function ruzeFactor(surfaceRmsMm: number, freqHz: number): number {
    return Math.exp(-((4 * Math.PI * surfaceRmsMm * 1e-3 * freqHz / C) ** 2));
}

/** beam squint of each circular hand of an offset reflector, deg: asin(lambda sin(theta0) / (4 pi F)) */
export function beamSquintDeg(r: Reflector, freqHz: number): number {
    if (!r.offset) return 0;
    const lambda = C / freqHz, F = r.offset.fOverD * r.diameterM;
    return Math.asin(lambda * Math.sin(r.offset.feedAngleDeg * RAD) / (4 * Math.PI * F)) / RAD;
}

/**
 * How far an offset dish's face looks below its beam, deg (elevation of the face normal = beam elevation - this).
 * For a section of a paraboloid whose center is seen from the focus at `feedAngleDeg` from the axis it is half that.
 */
export function dishOffsetDeg(feedAngleDeg: number): number { return feedAngleDeg / 2; }
/** the same angle from the rim of an elliptical offset reflector: acos(short axis / long axis) */
export function offsetFromRimDeg(widthM: number, heightM: number): number { return Math.acos(widthM / heightM) / RAD; }

/**
 * Geometry of a symmetric dual reflector: magnification M = |e + 1| / |e - 1| from the subreflector eccentricity
 * (above 1: Cassegrain hyperboloid; below 1: Gregorian ellipsoid), equivalent f/D = M F/D, and the half angle the feed
 * must illuminate.
 */
export function dualReflector(o: { fOverD: number; eccentricity: number }) {
    const e = o.eccentricity;
    if (!(e > 0) || e === 1) throw new Error("dualReflector: eccentricity must be positive and not 1");
    const magnification = Math.abs(e + 1) / Math.abs(e - 1), equivalentFOverD = magnification * o.fOverD;
    return { type: e > 1 ? "cassegrain" : "gregorian", magnification, equivalentFOverD, feedHalfAngleDeg: 2 * Math.atan(1 / (4 * equivalentFOverD)) / RAD };
}

/** full half-power beamwidth of the main lobe, deg */
export function reflectorBeamwidthDeg(r: Reflector, freqHz: number): number {
    const t = r.edgeTaperDb ?? 0, b = r.offset ? 0 : (r.blockageRatio ?? 0);
    let lo = 0, hi = 0;
    while (aperturePattern(hi, t, b) ** 2 > 0.5) hi += 0.1;
    for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (aperturePattern(mid, t, b) ** 2 > 0.5) lo = mid; else hi = mid; }
    const s = lo * C / freqHz / (Math.PI * r.diameterM);
    return 2 * Math.asin(Math.min(1, s)) / RAD;
}

/** The antenna's response toward one direction at one frequency */
export interface Response {
    /** gain (linear) of the diffraction pattern for a wave perfectly matched to `pol` */
    coherentGain: number;
    /** polarization actually radiated (equals reception sensitivity) by the diffraction pattern, unit norm */
    pol: Jones;
    /** scattered (surface error) and floor gain, linear; carries the nominal polarization */
    diffuseGain: number;
    /** nominal (boresight) polarization */
    nominal: Jones;
}

/**
 * Response toward a peer offset from boresight by (`xDeg` right, `yDeg` up), seen from behind the dish looking out.
 * On an offset reflector (feed below) the right-hand circular beam is squinted left and the left-hand beam right;
 * a linear polarization is the sum of the two, which produces the cross-polar lobes either side of boresight.
 */
export function reflectorResponse(r: Reflector, freqHz: number, xDeg: number, yDeg: number, nominal: Jones): Response {
    const lambda = C / freqHz, D = r.diameterM, taper = r.edgeTaperDb ?? 0, block = r.offset ? 0 : (r.blockageRatio ?? 0);
    const g0 = r.efficiency * (Math.PI * D / lambda) ** 2;
    const rms = r.surfaceRmsMm ?? 0, ruze = ruzeFactor(rms, freqHz);
    const peak = g0 * blockageFactor(taper, block) * ruze;

    const theta = Math.hypot(xDeg, yDeg), squint = beamSquintDeg(r, freqHz);
    /** field toward the peer from a beam whose peak is at x = x0 */
    const field = (x0: number) => {
        const t = Math.min(180, Math.hypot(xDeg - x0, yDeg)) * RAD;
        if (t >= Math.PI / 2) return 0;
        return aperturePattern(Math.PI * D / lambda * Math.sin(t), taper, block) * (1 + Math.cos(t)) / 2;
    };
    const fr = field(-squint), fl = squint === 0 ? fr : field(squint);

    // split the nominal polarization into its right and left circular parts, weight each by its beam
    const s = Math.SQRT1_2, [xr, xi, yr, yi] = nominal;
    const ar = [s * (xr - yi), s * (xi + yr)], al = [s * (xr + yi), s * (xi - yr)];
    const e: Jones = [
        s * (fr * ar[0]! + fl * al[0]!), s * (fr * ar[1]! + fl * al[1]!),
        s * (fr * ar[1]! - fl * al[1]!), s * (-fr * ar[0]! + fl * al[0]!),
    ];
    const power = e[0] ** 2 + e[1] ** 2 + e[2] ** 2 + e[3] ** 2;
    const pol = power > 1e-24 ? e.map(v => v / Math.sqrt(power)) as Jones : nominal;

    let scatter = 0;
    if (rms > 0 && theta < 90) {
        const d = r.correlationM ?? 0.05, u = 2 * Math.PI * d / lambda * Math.sin(theta * RAD);
        scatter = (1 - ruze) * (2 * Math.PI * d / lambda) ** 2 * (2 * l1(u)) ** 2;
    }
    const floor = 10 ** ((r.floorDbi ?? -10) / 10);
    return { coherentGain: peak * power, pol, diffuseGain: scatter + floor, nominal };
}

/** power gain (linear), including polarization mismatch, between the antenna and a wave of polarization `wave` */
export function couplingGain(p: Response, wave: Jones): number {
    return p.coherentGain * plf(p.pol, wave) + p.diffuseGain * plf(p.nominal, wave);
}
