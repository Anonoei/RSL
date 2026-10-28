// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Jones-vector polarization. Both ends of a link express their vectors in one transverse frame: x horizontal,
 * y vertical, seen along the propagation direction (references: docs/REFERENCES.md, "Polarization").
 */

/** [exRe, exIm, eyRe, eyIm] */
export type Jones = [number, number, number, number];

/**
 * Jones vector of a polarization ellipse.
 * kind: linear (tilt measured from x toward y), rhcp, lhcp (IEEE handedness, exp(+jwt));
 * for circular, axialRatioDb > 0 gives an elliptical wave.
 */
export function jones(kind: string, tiltDeg = 0, axialRatioDb = 0): Jones {
    const t = tiltDeg * Math.PI / 180;
    let eps = 0;
    if (kind === "rhcp" || kind === "lhcp") {
        const r = 10 ** (axialRatioDb / 20);
        eps = (kind === "rhcp" ? -1 : 1) * Math.atan(1 / r);
    }
    const ce = Math.cos(eps), se = Math.sin(eps);
    return [Math.cos(t) * ce, -Math.sin(t) * se, Math.sin(t) * ce, Math.cos(t) * se];
}
/** polarization loss factor |E_rx^H E_tx|^2: 1 for a match, cos^2(dtheta) for linear, 0.5 for linear into circular */
export function plf(rx: Jones, tx: Jones): number {
    const re = rx[0] * tx[0] + rx[1] * tx[1] + rx[2] * tx[2] + rx[3] * tx[3];
    const im = rx[0] * tx[1] - rx[1] * tx[0] + rx[2] * tx[3] - rx[3] * tx[2];
    return re * re + im * im;
}
/** cross-polarization discrimination of an elliptical wave with the given axial ratio, dB */
export function xpdFromAxialRatio(axialRatioDb: number): number {
    const r = 10 ** (axialRatioDb / 20);
    return 20 * Math.log10((r + 1) / (r - 1));
}

