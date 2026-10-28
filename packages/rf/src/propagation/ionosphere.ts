// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** HF skywave geometry, maximum usable frequency and absorption. Sources: docs/REFERENCES.md, "HF skywave". */
import { Stage, Description, Frame, Meta, withMeta, PsdBand, scalePsd } from "@rsl/block";
import { needCarrier } from "../core/util";
import { fspl } from "../analysis/linkbudget";
import { R_MEAN } from "./geodesy";

const C = 299792458, RAD = Math.PI / 180;

export interface Hop {
    /** take-off (and arrival) elevation, deg */
    elevationDeg: number;
    /** total ray length over all hops, m */
    pathM: number;
    /** angle from the vertical at the reflection height, deg */
    incidenceDeg: number;
    /** angle from the vertical at 100 km, where the absorption happens, deg */
    incidence100Deg: number;
    /** false when the ground distance cannot be covered in this many hops (the ray would leave below the horizon) */
    feasible: boolean;
}

/** geometry of `hops` equal mirror reflections at virtual height h over a spherical Earth */
export function skywaveHop(distanceM: number, virtualHeightM: number, hops = 1): Hop {
    const half = distanceM / (2 * hops * R_MEAN), top = R_MEAN + virtualHeightM;
    const elevation = Math.atan2(Math.cos(half) - R_MEAN / top, Math.sin(half));
    const leg = Math.sqrt(R_MEAN ** 2 + top ** 2 - 2 * R_MEAN * top * Math.cos(half));
    const incidence = (radius: number) => Math.asin(Math.min(1, R_MEAN * Math.cos(elevation) / radius)) / RAD;
    return {
        elevationDeg: elevation / RAD, pathM: 2 * hops * leg, incidenceDeg: incidence(top),
        incidence100Deg: incidence(R_MEAN + 100e3), feasible: elevation >= 0,
    };
}

/** maximum usable frequency from the layer's critical frequency (secant law: MUF = fo sec(incidence)), Hz */
export function mufHz(criticalHz: number, incidenceDeg: number): number {
    return criticalHz / Math.cos(incidenceDeg * RAD);
}

export interface AbsorptionInputs {
    freqHz: number;
    /** angle from the vertical at 100 km */
    incidence100Deg: number;
    /** smoothed sunspot number */
    sunspot: number;
    /** solar zenith angle at the reflection area */
    zenithDeg: number;
    /** electron gyrofrequency term, Hz */
    gyroHz?: number;
}

/** night-time floor of the absorption index: the value ITU-R P.533 uses for its day-night factor (see below) */
const NIGHT_INDEX = 0.02;

/**
 * D-region absorption of one hop, dB, in the George-Bradley form
 * L = 677.2 I sec(i) / ((f + fH)^1.98 + 10.2), I = (1 + 0.0037 R) cos(0.881 chi)^1.3, frequencies in MHz.
 * This is the CCIR field-strength method of 1970 (after Lucas and Haydon), stated for f + fH of 3 MHz or more. Its
 * source does not apply it for an index below 0.1; here the index is held at 0.02 at night, so night absorption is
 * lower than that limit would give. The current ITU-R method (P.533) replaces this with mapped absorption factors.
 * A monthly-median style estimate: treat it as indicative (see docs/REFERENCES.md).
 */
export function absorptionDb(i: AbsorptionInputs): number {
    const f = (i.freqHz + (i.gyroHz ?? 1.4e6)) / 1e6;
    const sun = Math.max(0, Math.cos(0.881 * Math.min(180, Math.abs(i.zenithDeg)) * RAD));
    const index = Math.max(NIGHT_INDEX, (1 + 0.0037 * i.sunspot) * sun ** 1.3);
    return 677.2 * index / Math.cos(i.incidence100Deg * RAD) / (f ** 1.98 + 10.2);
}

/**
 * Skywave path: spreading over the ray length, D-region absorption and ground-reflection loss between hops. A band
 * whose frequency is above the maximum usable frequency, or a distance too long for the number of hops, is removed
 * from the scene (the wave escapes into space). Fading, multipath and Doppler belong to `HfChannel`.
 * The antennas' take-off angle is `hop().elevationDeg`.
 */
export class SkywavePath extends Stage {
    static override params = [
        { name: "distanceM", level: "basic" as const, label: "Ground distance", type: "number" as const, default: 1500e3, unit: "m", min: 1 },
        { name: "virtualHeightM", level: "advanced" as const, label: "Virtual reflection height", type: "number" as const, default: 300e3, unit: "m", min: 80e3 },
        { name: "hops", level: "advanced" as const, label: "Hops", type: "int" as const, default: 1, min: 1, max: 8 },
        { name: "foF2Hz", level: "advanced" as const, label: "Layer critical frequency", type: "number" as const, default: 7e6, unit: "Hz", min: 1e5 },
        { name: "sunspot", level: "expert" as const, label: "Smoothed sunspot number", type: "number" as const, default: 70, min: 0 },
        { name: "zenithDeg", level: "expert" as const, label: "Solar zenith angle (over 102 = night)", type: "number" as const, default: 50, unit: "deg", min: 0, max: 180 },
        { name: "groundLossDb", level: "expert" as const, label: "Loss per intermediate ground reflection", type: "number" as const, default: 3, unit: "dB", min: 0 },
    ];
    hop(): Hop { return skywaveHop(this.num("distanceM"), this.num("virtualHeightM"), this.num("hops")); }
    mufHz(): number { return mufHz(this.num("foF2Hz"), this.hop().incidenceDeg); }
    /** whether a frequency is carried by this path */
    open(freqHz: number): boolean { return this.hop().feasible && Math.abs(freqHz) <= this.mufHz(); }
    /** total path loss at a frequency, dB (meaningful when `open`) */
    lossDb(freqHz: number): number {
        const h = this.hop(), n = this.num("hops"), f = Math.abs(freqHz);
        const absorbed = absorptionDb({ freqHz: f, incidence100Deg: h.incidence100Deg, sunspot: this.num("sunspot"), zenithDeg: this.num("zenithDeg") });
        return fspl(h.pathM, f) + n * absorbed + (n - 1) * this.num("groundLossDb");
    }
    private meta(m: Meta, L: number): Meta {
        return withMeta(m, { delay: m.delay + this.hop().pathM / C, noiseTemp: m.noiseTemp / L });
    }
    process1(f: Frame): Frame | null {
        needCarrier("SkywavePath", f.meta.fc);
        if (!this.open(f.meta.fc)) return null;
        const L = 10 ** (this.lossDb(f.meta.fc) / 10);
        return { data: f.data.mul(1 / Math.sqrt(L)).astype(f.data.dtype.complex ? f.data.dtype : "cf32"), meta: this.meta(f.meta, L) };
    }
    override psd1(b: PsdBand): PsdBand | null {
        needCarrier("SkywavePath", b.meta.fc);
        if (!this.open(b.meta.fc)) return null;
        const L = 10 ** (this.lossDb(b.meta.fc) / 10);
        return scalePsd(b, 1 / L, this.meta(b.meta, L));
    }
    describe(): Description {
        return {
            name: "HF skywave path",
            summary: "Reflection from the ionosphere: spreading loss, daytime absorption and the maximum usable frequency.",
            equations: ["tan(elevation) = (cos a - R/(R+h)) / sin a,  a = d / (2 n R)", "MUF = foF2 sec(i)",
                "A = 677.2 I sec(i100) / ((f + fH)^1.98 + 10.2) per hop"],
            references: ["docs/REFERENCES.md, \"HF skywave\""],
        };
    }
}
