// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Two-line element sets propagated with SGP4/SDP4, as an `Ephemeris`. */
import { sgp4init, sgp4 } from "./sgp4-core";
import { gmstRad, Ephemeris } from "./orbit";

type Vec = [number, number, number];

const field = (line: string, from: number, to: number) => line.slice(from, to).trim();
/** a TLE "implied decimal point" field such as " 28098-4" = 0.28098e-4 */
function implied(s: string): number {
    const m = /^\s*([+-]?)\s*(\d+)([+-]\d)?\s*$/.exec(s);
    if (!m) throw new Error(`TLE: bad field '${s}'`);
    return (m[1] === "-" ? -1 : 1) * Number(`0.${m[2]}`) * 10 ** Number(m[3] ?? 0);
}
function number(s: string, what: string): number {
    const v = Number(s);
    if (!s || !Number.isFinite(v)) throw new Error(`TLE: bad ${what} '${s}'`);
    return v;
}
/** checksum of a TLE line: digits plus one for each minus sign, modulo 10 */
export function tleChecksum(line: string): number {
    let s = 0;
    for (const c of line.slice(0, 68)) s += c >= "0" && c <= "9" ? Number(c) : c === "-" ? 1 : 0;
    return s % 10;
}

export interface Sgp4Options {
    /** gravity constants; element sets are produced with WGS 72 */
    gravity?: "wgs72" | "wgs84";
    /** "improved" (default) or "afspc" behaviour, as in the reference code */
    mode?: "improved" | "afspc";
}

export class Sgp4Orbit implements Ephemeris {
    /** epoch of the elements, Unix seconds */
    readonly epoch: number;
    readonly catalogNumber: string;
    private rec: any = {};

    constructor(line1: string, line2: string, options: Sgp4Options = {}) {
        if (line1[0] !== "1" || line2[0] !== "2") throw new Error("TLE: expected lines starting with '1' and '2'");
        if (field(line1, 2, 7) !== field(line2, 2, 7)) throw new Error("TLE: the two lines are for different objects");
        this.catalogNumber = field(line1, 2, 7);
        const yy = number(field(line1, 18, 20), "epoch year"), year = yy < 57 ? 2000 + yy : 1900 + yy;
        const day = number(field(line1, 20, 32), "epoch day");
        this.epoch = Date.UTC(year, 0, 1) / 1000 + (day - 1) * 86400;
        const xpdotp = 1440 / (2 * Math.PI), rad = Math.PI / 180;
        const ndot = number(field(line1, 33, 43), "mean motion rate") / (xpdotp * 1440);
        const nddot = implied(line1.slice(44, 52)) / (xpdotp * 1440 * 1440), bstar = implied(line1.slice(53, 61));
        const angle = (a: number, b: number, what: string) => number(field(line2, a, b), what) * rad;
        const inclo = angle(8, 16, "inclination"), nodeo = angle(17, 25, "right ascension"), argpo = angle(34, 42, "argument of perigee");
        const mo = angle(43, 51, "mean anomaly"), ecco = number(`0.${field(line2, 26, 33).replace(/ /g, "0")}`, "eccentricity");
        const no = number(field(line2, 52, 63), "mean motion") / xpdotp;
        const gravity = options.gravity ?? "wgs72";
        // days since 1949 December 31 00:00 UT
        sgp4init(gravity, options.mode === "afspc" ? "a" : "i", this.catalogNumber, this.epoch / 86400 + 2440587.5 - 2433281.5,
            bstar, ndot, nddot, ecco, argpo, inclo, mo, no, nodeo, this.rec);
    }

    /** position (m) and velocity (m/s) in the TEME frame, `minutes` after the element epoch */
    propagate(minutes: number): { position: Vec; velocity: Vec } {
        const r = [0, 0, 0], v = [0, 0, 0];
        sgp4(this.rec, minutes, r, v);
        if (this.rec.error) {
            const why = ["", "mean elements out of range", "mean motion below zero", "perturbed elements out of range", "semi-latus rectum below zero", "", "the satellite has decayed"];
            throw new Error(`SGP4 error ${this.rec.error}: ${why[this.rec.error] ?? "propagation failed"}`);
        }
        return { position: r.map(x => x * 1000) as Vec, velocity: v.map(x => x * 1000) as Vec };
    }

    /** Earth-fixed position, m, at Unix time t (polar motion and UT1-UTC neglected) */
    position(t: number): Vec {
        const [x, y, z] = this.propagate((t - this.epoch) / 60).position, g = gmstRad(t), c = Math.cos(g), s = Math.sin(g);
        return [c * x + s * y, -s * x + c * y, z];
    }
}
