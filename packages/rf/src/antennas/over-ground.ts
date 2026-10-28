// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Description } from "@rsl/block";
import { AntennaBase, Toward } from "./base";
import { Jones, plf } from "./polarization";
import { Complex, GROUND_NAMES, ground, reflection } from "../propagation/ground";
import { atmosphericNoise, ATMOSPHERIC_NOISE_MAX_HZ } from "../propagation/atmospheric-noise";
import { NOISE_ENVIRONMENTS, NoiseEnvironment, externalNoiseTempK, externalNoiseExtrapolated } from "../propagation/external-noise";
import { T0 } from "../core/util";

const C = 299792458, RAD = Math.PI / 180;

/** field amplitudes (square root of power gain) in the horizontal and vertical directions of the link frame */
export interface Field { h: Complex; v: Complex }

/** parameters shared by antennas used near the ground */
export const OVER_GROUND_PARAMS = [
    { name: "role", level: "basic" as const, label: "Role", type: "enum" as const, default: "tx", options: ["tx", "rx"] },
    { name: "elevationDeg", level: "basic" as const, label: "Elevation of the peer above the horizon", type: "number" as const, default: 0, unit: "deg", min: -90, max: 90 },
    { name: "azimuthDeg", level: "basic" as const, label: "Azimuth of the peer from broadside / boresight", type: "number" as const, default: 0, unit: "deg", min: -180, max: 180 },
    { name: "heightM", level: "advanced" as const, label: "Height above ground", type: "number" as const, default: 10, unit: "m", min: 0 },
    { name: "ground", level: "advanced" as const, label: "Ground (none = free space)", type: "enum" as const, default: "none", options: ["none", ...GROUND_NAMES] },
    { name: "efficiency", level: "advanced" as const, label: "Radiation efficiency", type: "number" as const, default: 1, min: 0.001, max: 1 },
    { name: "noiseEnvironment", level: "advanced" as const, label: "External noise (rx)", type: "enum" as const, default: "none", options: ["none", ...NOISE_ENVIRONMENTS] },
    { name: "atmosphericNoise", level: "expert" as const, label: "Add atmospheric noise, below 30 MHz (rx)", type: "bool" as const, default: false },
    { name: "siteLatDeg", level: "expert" as const, label: "Atmospheric noise: latitude", type: "number" as const, default: 45, unit: "deg", min: -90, max: 90 },
    { name: "siteLonDeg", level: "expert" as const, label: "Atmospheric noise: longitude (east)", type: "number" as const, default: 0, unit: "deg", min: -180, max: 180 },
    { name: "month", level: "expert" as const, label: "Atmospheric noise: month", type: "int" as const, default: 1, min: 1, max: 12 },
    { name: "utcHour", level: "expert" as const, label: "Atmospheric noise: hour (UTC)", type: "number" as const, default: 0, unit: "h", min: 0, max: 24 },
    { name: "antennaTempK", level: "advanced" as const, label: "Antenna temperature if no external noise model (rx)", type: "number" as const, default: 290, unit: "K", min: 0 },
    { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
];

const times = (a: Complex, b: Complex): Complex => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];

/**
 * An antenna that may stand above flat ground. The pattern is the free-space field plus the field reflected from the
 * ground (image theory with Fresnel coefficients), seen far away:
 * E = E(psi) + R E(-psi) exp(-j 2 k h sin psi). The ground's effect on the feed impedance is ignored, so gain over
 * ground is approximate for heights below about half a wavelength. Nothing is radiated below the horizon.
 * With `ground` set, do not also model the same reflection with `TwoRayPath`.
 */
export abstract class OverGroundAntenna extends AntennaBase {
    /** free-space field toward elevation and azimuth, with polarization used for the transmitted wave */
    protected abstract element(freqHz: number, elevationDeg: number, azimuthDeg: number): Field;
    /** polarization to report where the antenna radiates nothing */
    protected abstract nominal(): Jones;

    /** the total field, ground reflection included */
    protected field(freqHz: number, elevationDeg: number, azimuthDeg: number): Field {
        const direct = this.element(freqHz, elevationDeg, azimuthDeg), name = String(this.params.ground);
        if (name === "none") return direct;
        if (elevationDeg < 0) return { h: [0, 0], v: [0, 0] };
        const image = this.element(freqHz, -elevationDeg, azimuthDeg);
        const r = reflection(ground(name), freqHz, elevationDeg);
        const phase = -4 * Math.PI * freqHz / C * this.num("heightM") * Math.sin(elevationDeg * RAD);
        const shift: Complex = [Math.cos(phase), Math.sin(phase)];
        const h = times(times(r.h, image.h), shift), v = times(times(r.v, image.v), shift);
        return { h: [direct.h[0] + h[0], direct.h[1] + h[1]], v: [direct.v[0] + v[0], direct.v[1] + v[1]] };
    }

    /** gain and polarization toward a peer (defaults: the pointing parameters) */
    toward(freqHz: number, elevationDeg: number = this.num("elevationDeg"), azimuthDeg: number = this.num("azimuthDeg")): Toward {
        const e = this.field(Math.abs(freqHz), elevationDeg, azimuthDeg);
        const power = e.h[0] ** 2 + e.h[1] ** 2 + e.v[0] ** 2 + e.v[1] ** 2;
        const pol: Jones = power > 1e-24 ? [e.h[0], e.h[1], e.v[0], e.v[1]].map(x => x / Math.sqrt(power)) as Jones : this.nominal();
        const gain = this.num("efficiency") * power;
        return { gain, pol, coupling: (wave: Jones) => gain * plf(pol, wave) };
    }
    /** gain in dBi toward a peer, for the antenna's own polarization */
    gainDbi(freqHz: number, elevationDeg?: number, azimuthDeg?: number): number {
        return 10 * Math.log10(this.toward(freqHz, elevationDeg, azimuthDeg).gain);
    }

    /** external (or fixed) antenna temperature plus sky temperature, seen through the antenna's losses */
    protected receiveTempK(freqHz: number, skyK: number): number {
        const env = String(this.params.noiseEnvironment), eta = this.num("efficiency");
        let outside = env === "none" ? this.num("antennaTempK") : externalNoiseTempK(env as NoiseEnvironment, Math.abs(freqHz));
        // lightning noise adds to the rest as power, and is gone above 30 MHz
        if (this.params.atmosphericNoise && Math.abs(freqHz) <= ATMOSPHERIC_NOISE_MAX_HZ) {
            const fam = atmosphericNoise({ latDeg: this.num("siteLatDeg"), lonDeg: this.num("siteLonDeg"), month: this.num("month"), utcHour: this.num("utcHour"), freqHz: Math.abs(freqHz) }).famDb;
            outside += T0 * 10 ** (fam / 10);
        }
        return eta * (outside + skyK) + (1 - eta) * T0;
    }
    /** received bands are tagged `approx` when the external noise estimate is extrapolated */
    protected override extrapolated(freqHz: number): boolean {
        const env = String(this.params.noiseEnvironment);
        return env !== "none" && externalNoiseExtrapolated(env as NoiseEnvironment, Math.abs(freqHz));
    }
    abstract override describe(): Description;
}
