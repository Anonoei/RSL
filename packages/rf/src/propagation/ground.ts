// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Electrical ground constants and plane-wave reflection. Sources: docs/REFERENCES.md, "Ground". */

export interface Ground {
    /** relative permittivity */
    permittivity: number;
    /** conductivity, S/m */
    conductivity: number;
    /** perfectly conducting: the other fields are ignored */
    perfect?: boolean;
}

const g = (conductivity: number, permittivity: number): Ground => ({ conductivity, permittivity });

/**
 * Ground types of the ITU ground-wave curves (Rec. ITU-R P.368). The values are intended for frequencies up to
 * 30 MHz; real constants change with frequency above that (ITU-R P.527).
 */
export const GROUNDS: Record<string, Ground> = {
    "sea": g(5, 80), "sea-low-salinity": g(1, 80), "fresh-water": g(3e-3, 80),
    "land": g(3e-2, 40), "wet-ground": g(1e-2, 30), "land-poor": g(3e-3, 22),
    "medium-dry-ground": g(1e-3, 15), "dry-ground": g(3e-4, 7), "very-dry-ground": g(1e-4, 3),
    "ice-1C": g(3e-5, 3), "ice-10C": g(1e-5, 3),
};
export const GROUND_NAMES = ["perfect", ...Object.keys(GROUNDS)];

export function ground(name: string): Ground {
    if (name === "perfect") return { permittivity: 1, conductivity: 0, perfect: true };
    const found = GROUNDS[name];
    if (!found) throw new Error(`unknown ground '${name}' (one of ${GROUND_NAMES})`);
    return found;
}

/** complex number [re, im] */
export type Complex = [number, number];

const mul = (a: Complex, b: Complex): Complex => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a: Complex, b: Complex): Complex => {
    const d = b[0] * b[0] + b[1] * b[1];
    return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
/** principal square root */
const sqrt = (a: Complex): Complex => {
    const r = Math.hypot(a[0], a[1]);
    return [Math.sqrt((r + a[0]) / 2), (a[1] < 0 ? -1 : 1) * Math.sqrt(Math.max(0, r - a[0]) / 2)];
};

const EPS0 = 8.8541878128e-12;

/**
 * Fresnel reflection coefficients of flat ground at grazing angle `grazingDeg` (from the surface), time factor
 * exp(+jwt). Over a perfect conductor horizontal is -1 and vertical +1; over real ground both tend to -1 at grazing
 * incidence.
 */
export function reflection(surface: Ground, freqHz: number, grazingDeg: number): { h: Complex; v: Complex } {
    if (surface.perfect) return { h: [-1, 0], v: [1, 0] };
    const psi = grazingDeg * Math.PI / 180, s = Math.sin(psi), c = Math.cos(psi);
    const eps: Complex = [surface.permittivity, -surface.conductivity / (2 * Math.PI * freqHz * EPS0)];
    const q = sqrt([eps[0] - c * c, eps[1]]), es = mul(eps, [s, 0]);
    return {
        h: div([s - q[0], -q[1]], [s + q[0], q[1]]),
        v: div([es[0] - q[0], es[1] - q[1]], [es[0] + q[0], es[1] + q[1]]),
    };
}
