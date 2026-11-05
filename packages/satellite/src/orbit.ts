// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Satellite ephemerides: where a non-geostationary (or inclined, drifting) satellite is, how fast its range changes,
 * and therefore its look angles and Doppler. Two sources: orbital elements propagated with Kepler motion plus the
 * secular effect of Earth's oblateness (J2), or a table of positions from any better propagator (SGP4, an operator
 * ephemeris). Sources: docs/REFERENCES.md, "Geometry and orbits".
 *
 * Time is Unix time in seconds (UTC; UT1-UTC, under 0.9 s, is ignored).
 */
import { R_EARTH, EarthModel } from "@rsl/rf";
import { lookEcef, Look } from "./look";

/** WGS 84 gravitational parameter, m^3/s^2 */
export const MU_EARTH = 3.986004418e14;
/** second zonal harmonic of Earth's gravity field */
export const J2 = 1.08262668e-3;

type Vec = [number, number, number];

export interface Ephemeris {
    /** Earth-fixed (ECEF) position, m, at Unix time t */
    position(t: number): Vec;
}

/** Greenwich mean sidereal time, radians (Meeus eq. 12.4) */
export function gmstRad(t: number): number {
    const d = t / 86400 + 2440587.5 - 2451545.0, T = d / 36525;
    const deg = 280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - T * T * T / 38710000;
    return (((deg % 360) + 360) % 360) * Math.PI / 180;
}

export interface Elements {
    /** time at which the elements hold, Unix seconds */
    epoch: number;
    semiMajorAxisM: number;
    eccentricity: number;
    inclinationDeg: number;
    /** right ascension of the ascending node */
    raanDeg: number;
    argPerigeeDeg: number;
    meanAnomalyDeg: number;
}

/**
 * Keplerian orbit with first-order secular J2 drift of the node, perigee and mean anomaly. Good for teaching and for
 * geometry over days; it is not SGP4, so do not feed it two-line elements and expect their accuracy (no drag, no
 * periodic terms, no third bodies).
 */
export class KeplerOrbit implements Ephemeris {
    /** secular rates, rad/s */
    readonly meanMotion: number;
    readonly raanRate: number;
    readonly argPerigeeRate: number;

    constructor(readonly elements: Elements, readonly useJ2 = true) {
        const { semiMajorAxisM: a, eccentricity: e, inclinationDeg } = elements;
        if (!(a > 0) || !(e >= 0 && e < 1)) throw new Error("KeplerOrbit: need a > 0 and 0 <= e < 1");
        const n = Math.sqrt(MU_EARTH / a ** 3), p = a * (1 - e * e), ci = Math.cos(inclinationDeg * Math.PI / 180);
        const k = useJ2 ? n * J2 * (R_EARTH / p) ** 2 : 0;
        this.raanRate = -1.5 * k * ci;
        this.argPerigeeRate = 0.75 * k * (5 * ci * ci - 1);
        this.meanMotion = n + 0.75 * k * Math.sqrt(1 - e * e) * (3 * ci * ci - 1);
    }

    /** inertial (equatorial) position, m */
    positionEci(t: number): Vec {
        const el = this.elements, d = Math.PI / 180, dt = t - el.epoch, e = el.eccentricity;
        const M = (el.meanAnomalyDeg * d + this.meanMotion * dt) % (2 * Math.PI);
        let E = e < 0.8 ? M : Math.PI;
        for (let i = 0; i < 50; i++) {                       // Kepler's equation, Newton
            const step = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
            E -= step;
            if (Math.abs(step) < 1e-13) break;
        }
        const x = el.semiMajorAxisM * (Math.cos(E) - e), y = el.semiMajorAxisM * Math.sqrt(1 - e * e) * Math.sin(E);
        const w = el.argPerigeeDeg * d + this.argPerigeeRate * dt, O = el.raanDeg * d + this.raanRate * dt, i = el.inclinationDeg * d;
        const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), ci = Math.cos(i), si = Math.sin(i);
        const px = cw * x - sw * y, py = sw * x + cw * y;   // in the orbit plane, measured from the node
        return [cO * px - sO * ci * py, sO * px + cO * ci * py, si * py];
    }

    position(t: number): Vec {
        const [x, y, z] = this.positionEci(t), g = gmstRad(t), c = Math.cos(g), s = Math.sin(g);
        return [c * x + s * y, -s * x + c * y, z];
    }
}

/**
 * Positions supplied as samples (ECEF, m), interpolated with an 8-point Lagrange polynomial (fewer if the table is
 * shorter). Keep the spacing small compared with the orbit: a minute or less for low orbits.
 */
export class TabulatedEphemeris implements Ephemeris {
    private pts: Array<{ t: number; p: Vec }>;
    constructor(samples: Array<{ t: number; p: Vec }>) {
        if (samples.length < 2) throw new Error("TabulatedEphemeris: need at least two samples");
        this.pts = [...samples].sort((a, b) => a.t - b.t);
        for (let i = 1; i < this.pts.length; i++) if (this.pts[i]!.t === this.pts[i - 1]!.t) throw new Error("TabulatedEphemeris: duplicate time");
    }
    get start() { return this.pts[0]!.t; }
    get end() { return this.pts[this.pts.length - 1]!.t; }

    position(t: number): Vec {
        if (t < this.start || t > this.end) throw new Error(`TabulatedEphemeris: time ${t} outside ${this.start} to ${this.end}`);
        let lo = 0, hi = this.pts.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.pts[m]!.t > t) hi = m; else lo = m; }
        const n = Math.min(8, this.pts.length);
        const first = Math.max(0, Math.min(this.pts.length - n, lo - (n >> 1) + 1));
        const out: Vec = [0, 0, 0];
        for (let i = first; i < first + n; i++) {
            let w = 1;
            for (let j = first; j < first + n; j++) if (j !== i) w *= (t - this.pts[j]!.t) / (this.pts[i]!.t - this.pts[j]!.t);
            for (let k = 0; k < 3; k++) out[k] = out[k]! + w * this.pts[i]!.p[k]!;
        }
        return out;
    }
}

export interface Station { latDeg: number; lonDeg: number; altM?: number; earth?: EarthModel }

/**
 * Look angles, range and range rate (positive = receding, as `FreeSpacePath.rangeRateMps` expects) at time t.
 * The range rate is a central difference over +/- `h` seconds.
 */
export function observe(sat: Ephemeris, station: Station, t: number, h = 0.5): Look & { rangeRateMps: number } {
    const at = (u: number) => lookEcef(station.latDeg, station.lonDeg, sat.position(u), station.altM ?? 0, station.earth ?? "wgs84");
    // at the ends of a table fall back to a one-sided difference
    const safe = (u: number) => { try { return { u, r: at(u).rangeM }; } catch { return undefined; } };
    const now = at(t), a = safe(t - h) ?? { u: t, r: now.rangeM }, b = safe(t + h) ?? { u: t, r: now.rangeM };
    return { ...now, rangeRateMps: b.u === a.u ? 0 : (b.r - a.r) / (b.u - a.u) };
}
