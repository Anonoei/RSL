// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Description } from "@rsl/block";
import { OverGroundAntenna, OVER_GROUND_PARAMS, Field } from "./over-ground";
import { Jones } from "./polarization";
import { ground, reflection } from "../propagation/ground";

const C = 299792458, RAD = Math.PI / 180;

/** far-field shape of a thin center-fed dipole of electrical half length kl = pi L / lambda with sinusoidal current */
function shape(kl: number, cosTheta: number): number {
    const sin = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
    return sin < 1e-6 ? 0 : (Math.cos(kl * cosTheta) - Math.cos(kl)) / sin;
}

const integrals = new Map<number, number>();
/** integral of shape^2 sin(theta) over 0..pi (Simpson) */
function integral(kl: number): number {
    let v = integrals.get(kl);
    if (v === undefined) {
        const n = 2000, step = Math.PI / n;
        let s = 0;
        for (let i = 0; i <= n; i++) {
            const t = i * step, f = shape(kl, Math.cos(t));
            s += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * f * f * Math.sin(t);
        }
        v = s * step / 3;
        integrals.set(kl, v);
    }
    return v;
}

/**
 * Directivity (linear) of a thin dipole `lengthWavelengths` long, at angle `thetaDeg` from the wire:
 * D = 2 F^2 / integral(F^2 sin theta). 1.5 for a short dipole and 1.64 for a half-wave dipole, broadside.
 */
export function dipoleDirectivity(lengthWavelengths: number, thetaDeg = 90): number {
    const kl = Math.PI * Math.max(lengthWavelengths, 1e-3);
    return 2 * shape(kl, Math.cos(thetaDeg * RAD)) ** 2 / integral(kl);
}

/**
 * Wire antennas: a center-fed dipole (horizontal or vertical) or a vertical monopole fed against the ground.
 * `lengthM` = 0 means resonant at each band's frequency (half a wavelength, or a quarter for the monopole).
 * The monopole sits on the ground: `heightM` is ignored, `ground` = "none" or "perfect" is an ideal ground plane
 * (twice the directivity of the matching dipole, 5.15 dBi for a quarter wave), and real ground multiplies the ideal
 * pattern by (1 + Rv)/2, which removes the low-angle radiation. Radials and their losses go into `efficiency`.
 * Current is taken as sinusoidal; mismatch and feed impedance are not computed.
 */
export class WireAntenna extends OverGroundAntenna {
    static override params = [
        { name: "kind", level: "basic" as const, label: "Antenna", type: "enum" as const, default: "dipole", options: ["dipole", "monopole"] },
        { name: "lengthM", level: "basic" as const, label: "Length (0 = resonant)", type: "number" as const, default: 0, unit: "m", min: 0 },
        { name: "orientation", level: "advanced" as const, label: "Dipole orientation", type: "enum" as const, default: "horizontal", options: ["horizontal", "vertical"] },
        ...OVER_GROUND_PARAMS,
    ];

    private get vertical(): boolean { return this.params.kind === "monopole" || this.params.orientation === "vertical"; }
    protected nominal(): Jones { return this.vertical ? [0, 0, 1, 0] : [1, 0, 0, 0]; }

    /** physical length at a frequency, m */
    lengthAt(freqHz: number): number {
        return this.num("lengthM") || C / freqHz / (this.params.kind === "monopole" ? 4 : 2);
    }

    protected element(freqHz: number, elevationDeg: number, azimuthDeg: number): Field {
        const dipole = this.params.kind === "monopole" ? 2 : 1;             // a monopole and its image
        const wavelengths = dipole * this.lengthAt(freqHz) * freqHz / C;
        const el = elevationDeg * RAD, az = azimuthDeg * RAD;
        // the wire's projections on the horizontal and vertical unit vectors; their length is sin(theta)
        const ph = this.vertical ? 0 : Math.cos(az), pv = this.vertical ? Math.cos(el) : -Math.sin(el) * Math.sin(az);
        const cosTheta = this.vertical ? Math.sin(el) : Math.cos(el) * Math.sin(az);
        const sin = Math.hypot(ph, pv);
        if (sin < 1e-6) return { h: [0, 0], v: [0, 0] };
        const kl = Math.PI * Math.max(wavelengths, 1e-3), a = Math.sqrt(2 / integral(kl)) * shape(kl, cosTheta) / sin;
        return { h: [a * ph, 0], v: [a * pv, 0] };
    }

    protected override field(freqHz: number, elevationDeg: number, azimuthDeg: number): Field {
        if (this.params.kind !== "monopole") return super.field(freqHz, elevationDeg, azimuthDeg);
        if (elevationDeg < 0) return { h: [0, 0], v: [0, 0] };
        const e = this.element(freqHz, elevationDeg, azimuthDeg), name = String(this.params.ground);
        let wr = 1, wi = 0;
        if (name !== "none" && name !== "perfect") {
            const r = reflection(ground(name), freqHz, elevationDeg).v;
            wr = (1 + r[0]) / 2; wi = r[1] / 2;
        }
        const a = Math.SQRT2 * e.v[0];
        return { h: [0, 0], v: [a * wr, a * wi] };
    }

    describe(): Description {
        return {
            name: "Wire antenna",
            summary: "Dipole or monopole with its radiation pattern and, near the ground, the interference between the direct and reflected waves.",
            equations: ["F(theta) = [cos(kL/2 cos theta) - cos(kL/2)] / sin theta", "D = 2 F^2 / integral_0^pi F^2 sin theta d theta",
                "over ground: E = E(psi) + R E(-psi) exp(-j 2 k h sin psi)", "monopole: D = 2 D_dipole(2L), above the horizon"],
            references: ["docs/REFERENCES.md, \"Wire and Yagi antennas\""],
        };
    }
}
