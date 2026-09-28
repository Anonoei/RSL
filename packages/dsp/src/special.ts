// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** modified Bessel function of the first kind, order 0 */
export function i0(x: number): number {
    const q = x * x / 4;
    let term = 1, sum = 1;
    for (let k = 1; k < 500 && term > 1e-17 * sum; k++) { term *= q / (k * k); sum += term; }
    return sum;
}

/** error function (series for small |x|, continued fraction of erfc otherwise) */
export function erf(x: number): number {
    if (x < 0) return -erf(-x);
    if (x < 2.5) {
        let term = x, sum = x;
        for (let n = 1; n < 200; n++) {
            term *= -x * x / n;
            const add = term / (2 * n + 1);
            sum += add;
            if (Math.abs(add) < 1e-17 * Math.abs(sum)) break;
        }
        return 2 / Math.sqrt(Math.PI) * sum;
    }
    return 1 - erfc(x);
}

/** complementary error function, accurate in the far tail (needed for BER curves) */
export function erfc(x: number): number {
    if (x < 0) return 2 - erfc(-x);
    if (x < 2.5) return 1 - erf(x);
    // erfc(x) = exp(-x^2)/sqrt(pi) / (x + (1/2)/(x + 1/(x + (3/2)/(x + ...))))
    let f = x;
    for (let k = 80; k >= 1; k--) f = x + (k / 2) / f;
    return Math.exp(-x * x) / Math.sqrt(Math.PI) / f;
}

/** Gaussian tail probability Q(x) */
export function qfunc(x: number): number { return 0.5 * erfc(x / Math.SQRT2); }

function hankel(nu: number, x: number): number {
    const mu = 4 * nu * nu;
    let P = 1, Q = 0, term = 1;
    for (let k = 1; k < 60; k++) {
        const next = term * (mu - (2 * k - 1) ** 2) / (k * 8 * x);
        if (Math.abs(next) > Math.abs(term) && k > 2) break;
        term = next;
        const r = k % 4;
        if (k % 2) Q += (r === 1 ? 1 : -1) * term; else P += (r === 0 ? 1 : -1) * term;
        if (Math.abs(term) < 1e-17) break;
    }
    const chi = x - (nu / 2 + 0.25) * Math.PI;
    return Math.sqrt(2 / (Math.PI * x)) * (P * Math.cos(chi) - Q * Math.sin(chi));
}
function besselSeries(nu: 0 | 1, x: number): number {
    const q = -x * x / 4;
    let term = nu === 0 ? 1 : x / 2, sum = term;
    for (let k = 1; k < 200; k++) {
        term *= q / (k * (k + nu));
        sum += term;
        if (Math.abs(term) < 1e-17 * Math.abs(sum)) break;
    }
    return sum;
}
/** Bessel function of the first kind, order 0 */
export function j0(x: number): number { x = Math.abs(x); return x < 17 ? besselSeries(0, x) : hankel(0, x); }
/** Bessel function of the first kind, order 1 */
export function j1(x: number): number {
    const s = x < 0 ? -1 : 1; x = Math.abs(x);
    return s * (x < 17 ? besselSeries(1, x) : hankel(1, x));
}
