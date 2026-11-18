// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
export const C = 299792458;
export const RAD = Math.PI / 180;

export const db = (x: number) => 10 * Math.log10(Math.max(x, 1e-40));
export const undb = (x: number) => 10 ** (x / 10);
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
/** angle in (-180, 180] */
export const wrap180 = (a: number) => a - 360 * Math.ceil((a - 180) / 360);
/** polarization angle (a line, not an arrow) in (-90, 90] */
export const wrapPol = (a: number) => a - 180 * Math.ceil((a - 90) / 180);
