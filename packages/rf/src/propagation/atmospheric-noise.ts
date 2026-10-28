// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Atmospheric radio noise (lightning), ITU-R P.372 section 4: the median Fam at a place, month, time of day and frequency,
 * from the Fourier series of the maps at 1 MHz (Figs. 15a to 38a; six four-hour local time blocks, per month) and the
 * frequency curves (Figs. 15b to 38b), as in the harmonized coefficient files of the ITU-R reference implementation. The
 * series are those of Report 322 (Lucas and Harper, NBS Technical Note 318). Valid from 10 kHz to 30 MHz.
 */
import { FAKP, FAKP_SCALE, NOISE_OTHER } from "./noise-data";

const BLOCK = 16 * 29;
const decoded = new Map<number, Int16Array>();
function fakp(month: number): Int16Array {
    let a = decoded.get(month);
    if (!a) {
        const bin = atob(FAKP[month]!), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        a = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length >> 1);
        decoded.set(month, a);
    }
    return a;
}

/** Fam at one time block, dB above kT0b: at 1 MHz from the Fourier series, then along the frequency curve */
function famBlock(month: number, block: number, latRad: number, lonRad: number, mhz: number): { fa: number; du: number; dl: number } {
    const f = fakp(month), o = NOISE_OTHER[month]!, base = block * BLOCK;
    const q0 = lonRad < 0 ? (lonRad + 2 * Math.PI) / 2 : lonRad / 2;
    const zz: number[] = [];
    for (let j = 0; j < 29; j++) {
        let r = 0;
        for (let k = 0; k < 15; k++) r += Math.sin((k + 1) * q0) * f[base + k * 29 + j]! / FAKP_SCALE;
        zz.push(r + f[base + 15 * 29 + j]! / FAKP_SCALE);
    }
    const q = latRad + Math.PI / 2;
    let r = 0;
    for (let j = 0; j < 29; j++) r += Math.sin((j + 1) * q) * zz[j]!;
    const fakabp = o.slice(0, 12), dud = o.slice(12, 312), fam = o.slice(312);
    const fam1 = r + fakabp[block * 2]! + fakabp[block * 2 + 1]! * q;
    const i = latRad < 0 ? block + 6 : block;
    const u = [-0.75, (8 * 2 ** Math.log10(mhz) - 11) / 4];
    let cz = 0, pz = 0, px = 0;
    for (let k = 0; k < 2; k++) {
        pz = u[k]! * fam[i * 14]! + fam[i * 14 + 1]!;
        px = u[k]! * fam[i * 14 + 7]! + fam[i * 14 + 8]!;
        for (let j = 2; j < 7; j++) { pz = u[k]! * pz + fam[i * 14 + j]!; px = u[k]! * px + fam[i * 14 + j + 7]!; }
        if (k === 0) cz = fam1 * (2 - pz) - px;
    }
    const fa = cz * pz + px, x = Math.log10(Math.min(mhz, 20)), v: number[] = [];
    for (let j = 0; j < 4; j++) {
        let y = dud[(j * 12 + i) * 5]!;
        for (let k = 1; k < 5; k++) y = y * x + dud[(j * 12 + i) * 5 + k]!;
        v.push(y);
    }
    return { fa, du: v[0]!, dl: v[1]! };
}

/** frequency above which atmospheric noise is not modelled (it is negligible there), Hz */
export const ATMOSPHERIC_NOISE_MAX_HZ = 30e6;

/**
 * Median atmospheric noise Fam (dB above kT0b), with the upper and lower decile deviations Du and Dl (dB), for a receiver at
 * `latDeg`, `lonDeg` (east positive) in `month` (1 to 12) at `utcHour` (0 to 24). Interpolated between the two four-hour
 * local-time blocks that the hour lies between, as in the reference implementation.
 */
export function atmosphericNoise(o: { latDeg: number; lonDeg: number; month: number; utcHour: number; freqHz: number }): { famDb: number; duDb: number; dlDb: number } {
    const month = Math.max(0, Math.min(11, Math.round(o.month) - 1)), mhz = Math.max(0.01, Math.min(30, o.freqHz / 1e6));
    const lat = o.latDeg * Math.PI / 180, lon = o.lonDeg * Math.PI / 180;
    // the reference program steps by whole hours; the fraction is kept here, so the noise changes smoothly
    const lmt = (((o.utcHour + o.lonDeg / 15) % 24) + 24) % 24;
    const now = Math.min(5, Math.floor(lmt / 4)), adj = (now + 1) % 6, slp = (lmt % 4) / 4;
    const a = famBlock(month, now, lat, lon, mhz), b = famBlock(month, adj, lat, lon, mhz);
    const mix = (x: number, y: number) => 10 * Math.log10(10 ** (x / 10) + (10 ** (y / 10) - 10 ** (x / 10)) * slp);
    return { famDb: mix(a.fa, b.fa), duDb: mix(a.du, b.du), dlDb: mix(a.dl, b.dl) };
}
