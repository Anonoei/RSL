// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Description } from "@rsl/block";
import { OverGroundAntenna, OVER_GROUND_PARAMS, Field } from "./over-ground";
import { Jones, jones } from "./polarization";

/**
 * Yagi-Uda (or any end-fire beam) described by its data sheet: forward gain, half-power beamwidths and front-to-back
 * ratio. The main lobe falls off as 12 [(az/BW_az)^2 + (el/BW_el)^2] dB and is floored at the front-to-back ratio.
 * It is a parametric pattern, not a solution of the element currents: real side lobes and nulls differ, and the
 * data do not follow frequency. `eBeamwidthDeg` is measured in the plane of the elements.
 */
export class YagiAntenna extends OverGroundAntenna {
    static override params = [
        { name: "gainDbi", level: "basic" as const, label: "Forward gain", type: "number" as const, default: 12, unit: "dBi", min: 0 },
        { name: "eBeamwidthDeg", level: "advanced" as const, label: "E-plane beamwidth", type: "number" as const, default: 40, unit: "deg", min: 1, max: 360 },
        { name: "hBeamwidthDeg", level: "advanced" as const, label: "H-plane beamwidth", type: "number" as const, default: 48, unit: "deg", min: 1, max: 360 },
        { name: "frontToBackDb", level: "advanced" as const, label: "Front-to-back ratio", type: "number" as const, default: 20, unit: "dB", min: 0 },
        { name: "pol", level: "basic" as const, label: "Polarization", type: "enum" as const, default: "linear", options: ["linear", "rhcp", "lhcp"] },
        { name: "tiltDeg", level: "basic" as const, label: "Element tilt (0 = horizontal, 90 = vertical)", type: "number" as const, default: 0, unit: "deg" },
        { name: "axialRatioDb", level: "advanced" as const, label: "Axial ratio (circular)", type: "number" as const, default: 1, unit: "dB", min: 0 },
        ...OVER_GROUND_PARAMS,
    ];

    protected nominal(): Jones { return jones(String(this.params.pol), this.num("tiltDeg"), this.num("axialRatioDb")); }

    /** pattern below the forward gain, dB */
    rolloffDb(elevationDeg: number, azimuthDeg: number): number {
        const t = this.num("tiltDeg") * Math.PI / 180, c = Math.cos(t) ** 2, s = Math.sin(t) ** 2;
        const e = this.num("eBeamwidthDeg"), h = this.num("hBeamwidthDeg");
        const bwAz = c * e + s * h, bwEl = c * h + s * e;
        return Math.min(12 * ((azimuthDeg / bwAz) ** 2 + (elevationDeg / bwEl) ** 2), this.num("frontToBackDb"));
    }

    protected element(_freqHz: number, elevationDeg: number, azimuthDeg: number): Field {
        const a = 10 ** ((this.num("gainDbi") - this.rolloffDb(elevationDeg, azimuthDeg)) / 20), p = this.nominal();
        return { h: [a * p[0], a * p[1]], v: [a * p[2], a * p[3]] };
    }

    describe(): Description {
        return {
            name: "Yagi antenna",
            summary: "A directional beam described by gain, beamwidths and front-to-back ratio, optionally above ground.",
            equations: ["G(az, el) = G0 - min(12 [(az/BW_az)^2 + (el/BW_el)^2], F/B) dB"],
            references: ["Parametric pattern; take the numbers from the antenna's data sheet"],
        };
    }
}
