// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Meta, withMeta, PsdBand } from "@rsl/block";
import { AntennaBase } from "./base";
import { sunNoiseTempK } from "../analysis/interference";
import { Jones, jones, plf } from "./polarization";
import { Reflector, reflectorResponse, reflectorBeamwidthDeg, beamSquintDeg, couplingGain, dishOffsetDeg } from "./pattern";

const C = 299792458;

/** parabolic dish gain (linear): eta (pi D / lambda)^2 */
export function dishGain(diameterM: number, freqHz: number, efficiency: number): number {
    return efficiency * (Math.PI * diameterM * freqHz / C) ** 2;
}
/**
 * rule-of-thumb half-power beamwidth in degrees, 70 lambda / D (the factor runs from about 58 for a uniform aperture
 * to 70 and more for a strongly tapered one; `reflectorBeamwidthDeg` computes it from the illumination)
 */
export function hpbwDeg(diameterM: number, freqHz: number): number { return 70 * (C / freqHz) / diameterM; }
/** gain lost to a pointing error: 12 (theta / theta_3dB)^2 dB (main lobe) */
export function pointingLossDb(offsetDeg: number, hpbw: number): number { return 12 * (offsetDeg / hpbw) ** 2; }
/**
 * ITU-R S.465-6 reference sidelobe pattern, dBi: 32 - 25 log10(phi) from phi_min to 48 deg, -10 dBi beyond. Inside
 * phi_min, where the Recommendation defines nothing, it is held at its phi_min value. phi_min is 1 deg unless
 * D/lambda is given: max(1, 100 lambda/D) for D/lambda >= 50, else max(2, 114 (D/lambda)^-1.09).
 */
export function sidelobeEnvelopeDbi(offAxisDeg: number, dOverLambda?: number): number {
    const a = Math.abs(offAxisDeg);
    const min = dOverLambda === undefined ? 1 : dOverLambda >= 50 ? Math.max(1, 100 / dOverLambda) : Math.max(2, 114 * dOverLambda ** -1.09);
    if (a > 48) return -10;
    return 32 - 25 * Math.log10(Math.max(a, min));
}
/** envelope model of the gain toward an off-axis angle (dBi): main-lobe roll-off, floored by the S.465 pattern */
export function dishPatternDbi(diameterM: number, freqHz: number, efficiency: number, offAxisDeg: number): number {
    const g0 = 10 * Math.log10(dishGain(diameterM, freqHz, efficiency));
    const side = sidelobeEnvelopeDbi(offAxisDeg, diameterM * freqHz / C);
    return Math.max(g0 - pointingLossDb(offAxisDeg, hpbwDeg(diameterM, freqHz)), Math.min(g0, side));
}

/**
 * Dish antenna (transmit and receive behaviour: `AntennaBase`). The receive noise temperature is the antenna's own
 * (spillover) plus the sky temperature reported by the path.
 *
 * `pattern`:
 *  - "aperture": diffraction pattern of the illuminated aperture (nulls, sidelobes), with blockage, surface error and,
 *    for offset optics, beam squint and cross-polarization. Use it for pointing and peaking. The default 16 dB edge
 *    taper matches published commercial dishes (first sidelobe near -24 dB); 0 dB gives a uniform aperture
 *    (-17.6 dB, narrower beam).
 *  - "envelope": smooth main lobe floored by the ITU-R S.465 regulatory pattern. Use it for interference estimates;
 *    it has no nulls and ignores the optics parameters.
 */
export class Antenna extends AntennaBase {
    static override params = [
        { name: "role", level: "basic" as const, label: "Role", type: "enum" as const, default: "tx", options: ["tx", "rx"] },
        { name: "diameterM", level: "basic" as const, label: "Diameter", type: "number" as const, default: 1.8, unit: "m", min: 0.05 },
        { name: "efficiency", level: "advanced" as const, label: "Aperture efficiency", type: "number" as const, default: 0.65, min: 0.05, max: 1 },
        { name: "pointingErrorDeg", level: "basic" as const, label: "Pointing error", type: "number" as const, default: 0, unit: "deg", min: 0 },
        { name: "pointingDirectionDeg", level: "advanced" as const, label: "Direction of the peer from boresight (0 = right, 90 = up)", type: "number" as const, default: 0, unit: "deg" },
        { name: "pattern", level: "basic" as const, label: "Pattern model", type: "enum" as const, default: "aperture", options: ["aperture", "envelope"] },
        { name: "optics", level: "advanced" as const, label: "Optics", type: "enum" as const, default: "center-fed", options: ["center-fed", "offset", "cassegrain", "gregorian-offset"] },
        { name: "subreflectorRatio", level: "expert" as const, label: "Subreflector diameter ratio (cassegrain)", type: "number" as const, default: 0.1, min: 0, max: 0.4, step: 0.01 },
        { name: "edgeTaperDb", level: "expert" as const, label: "Edge illumination taper (0 = uniform)", type: "number" as const, default: 16, unit: "dB", min: 0, max: 30 },
        { name: "blockageRatio", level: "expert" as const, label: "Blockage diameter ratio (center-fed)", type: "number" as const, default: 0, min: 0, max: 0.5 },
        { name: "surfaceRmsMm", level: "advanced" as const, label: "Surface error (rms)", type: "number" as const, default: 0, unit: "mm", min: 0 },
        { name: "correlationM", level: "expert" as const, label: "Surface-error correlation distance", type: "number" as const, default: 0.05, unit: "m", min: 0.001 },
        { name: "floorDbi", level: "expert" as const, label: "Far sidelobe floor", type: "number" as const, default: -10, unit: "dBi" },
        { name: "fOverD", level: "expert" as const, label: "Focal length / diameter (offset)", type: "number" as const, default: 0.6, min: 0.2, max: 2 },
        { name: "feedAngleDeg", level: "advanced" as const, label: "Feed angle from the parabola axis (offset)", type: "number" as const, default: 40, unit: "deg", min: 0, max: 90 },
        { name: "pol", level: "basic" as const, label: "Polarization", type: "enum" as const, default: "linear", options: ["linear", "rhcp", "lhcp"] },
        { name: "tiltDeg", level: "basic" as const, label: "Linear tilt / ellipse orientation", type: "number" as const, default: 0, unit: "deg" },
        { name: "axialRatioDb", level: "advanced" as const, label: "Axial ratio (circular)", type: "number" as const, default: 1, unit: "dB", min: 0 },
        { name: "antennaTempK", level: "advanced" as const, label: "Antenna noise temperature (rx)", type: "number" as const, default: 50, unit: "K", min: 0 },
        { name: "spillover", level: "expert" as const, label: "Feed spillover: share of the feed power that misses the reflector (loses gain; adds ground noise in rx)", type: "number" as const, default: 0, min: 0, max: 0.5, step: 0.01 },
        { name: "groundTempK", level: "advanced" as const, label: "Ground temperature", type: "number" as const, default: 290, unit: "K", min: 0 },
        { name: "sunSeparationDeg", level: "advanced" as const, label: "Sun, angle from the satellite (180 = away)", type: "number" as const, default: 180, unit: "deg", min: 0, max: 180 },
        { name: "noiseless", level: "expert" as const, label: "No receive noise (for a second path into the same antenna)", type: "bool" as const, default: false },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    /** the reflector described by the current parameters */
    get reflector(): Reflector {
        const r: Reflector = {
            diameterM: this.num("diameterM"), efficiency: this.num("efficiency"), edgeTaperDb: this.num("edgeTaperDb"),
            blockageRatio: this.num("blockageRatio"), surfaceRmsMm: this.num("surfaceRmsMm"),
            correlationM: this.num("correlationM"), floorDbi: this.num("floorDbi"),
        };
        if (this.params.optics === "offset") r.offset = { fOverD: this.num("fOverD"), feedAngleDeg: this.num("feedAngleDeg") };
        // a subreflector on the axis blocks the aperture; a dual-offset (Mizuguchi) Gregorian has neither blockage nor squint
        if (this.params.optics === "cassegrain") r.blockageRatio = Math.max(this.num("blockageRatio"), this.num("subreflectorRatio"));
        if (this.params.optics === "gregorian-offset") r.blockageRatio = 0;
        return r;
    }
    get jones(): Jones { return jones(String(this.params.pol), this.num("tiltDeg"), this.num("axialRatioDb")); }

    /** boresight gain in dBi at a frequency, before blockage, surface error and squint */
    gainDbi(freqHz: number): number { return 10 * Math.log10((1 - this.num("spillover")) * dishGain(this.num("diameterM"), freqHz, this.num("efficiency"))); }
    /** full half-power beamwidth of the selected pattern, deg */
    beamwidthDeg(freqHz: number): number {
        return this.params.pattern === "envelope" ? hpbwDeg(this.num("diameterM"), freqHz) : reflectorBeamwidthDeg(this.reflector, freqHz);
    }
    /** beam squint of each circular hand, deg (0 unless offset optics) */
    squintDeg(freqHz: number): number { return this.params.pattern === "envelope" ? 0 : beamSquintDeg(this.reflector, freqHz); }
    /** how far an offset dish's face looks below its beam, deg (0 for center-fed) */
    get faceOffsetDeg(): number { return this.params.optics === "offset" ? dishOffsetDeg(this.num("feedAngleDeg")) : 0; }

    /**
     * Gain (linear) and polarization toward a peer `offAxisDeg` from boresight in the direction `directionDeg`
     * (defaults: the pointing parameters). `wave` is the incoming polarization when receiving.
     */
    toward(freqHz: number, offAxisDeg: number = this.num("pointingErrorDeg"), directionDeg: number = this.num("pointingDirectionDeg")) {
        const nominal = this.jones;
        // the share of the feed's power that misses the reflector is neither radiated nor received (by reciprocity)
        const keep = 1 - this.num("spillover");
        if (this.params.pattern === "envelope") {
            const g = keep * 10 ** (dishPatternDbi(this.num("diameterM"), freqHz, this.num("efficiency"), offAxisDeg) / 10);
            return { gain: g, pol: nominal, coupling: (wave: Jones) => g * plf(nominal, wave) };
        }
        const d = directionDeg * Math.PI / 180;
        const r = reflectorResponse(this.reflector, freqHz, offAxisDeg * Math.cos(d), offAxisDeg * Math.sin(d), nominal);
        const gain = keep * (r.coherentGain + r.diffuseGain);
        return { gain, pol: r.coherentGain > r.diffuseGain ? r.pol : nominal, coupling: (wave: Jones) => keep * couplingGain(r, wave) };
    }
    protected receiveTempK(freqHz: number, skyK: number): number {
        if (this.params.noiseless) return 0;
        const sep = this.num("sunSeparationDeg");
        const sun = sep < 10 ? sunNoiseTempK(freqHz, this.beamwidthDeg(freqHz), sep) : 0;
        // the share of the feed pattern that misses the reflector sees warm ground instead of sky
        const s = this.num("spillover");
        // with a subreflector the feed looks toward the reflector's axis, so what spills past it sees mostly sky
        const spillTemp = this.params.optics === "cassegrain" || this.params.optics === "gregorian-offset" ? skyK : this.num("groundTempK");
        return this.num("antennaTempK") + (1 - s) * skyK + s * spillTemp + sun;
    }

    /** co-polar gain in dBi toward a peer (the antenna's own polarization) */
    effectiveGainDbi(freqHz: number, offAxisDeg?: number, directionDeg?: number): number {
        return 10 * Math.log10(this.toward(freqHz, offAxisDeg, directionDeg).coupling(this.jones));
    }

    describe(): Description {
        return {
            name: "Dish antenna",
            summary: "Gain from diameter and efficiency, a diffraction pattern with nulls and sidelobes (or a regulatory envelope), offset-feed squint and cross-polarization, and polarization coupling. Transmit expresses power as EIRP; receive adds antenna noise.",
            equations: ["G = eta (pi D f / c)^2", "F(u) = [C J1(u)/u + (1-C) 2 J2(u)/u^2] / [C/2 + (1-C)/4],  u = (pi D / lambda) sin theta",
                "Ruze: G = G_0 e^(-d^2) + (1 - e^(-d^2)) (2 pi c/lambda)^2 [2 J1(v)/v]^2,  d = 4 pi eps / lambda",
                "squint = asin(lambda sin theta_0 / (4 pi F))", "PLF = |E_rx^H E_tx|^2", "XPD = 20 log10((r+1)/(r-1)),  r = axial ratio"],
            references: ["docs/REFERENCES.md", "ITU-R S.465-6", "ITU Handbook on Satellite Communications (2002), App. 2.1"],
        };
    }
}

/**
 * Rotates the polarization of the wave in the link frame, from x toward y (e.g. Faraday rotation).
 * For the geometric skew at a satellite ground station see `stationFeedTilt` in `@rsl/satellite`.
 */
export class PolRotation extends Stage {
    static override params = [{ name: "rotationDeg", level: "basic" as const, label: "Rotation", type: "number" as const, default: 0, unit: "deg" }];
    private meta(m: Meta): Meta {
        const p = m.pol;
        if (!p) return m;
        const t = this.num("rotationDeg") * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
        const rot: Jones = [c * p[0] - s * p[2], c * p[1] - s * p[3], s * p[0] + c * p[2], s * p[1] + c * p[3]];
        return withMeta(m, { pol: rot });
    }
    process1(f: Frame): Frame { return { data: f.data, meta: this.meta(f.meta) }; }
    override psd1(b: PsdBand): PsdBand { return { ...b, meta: this.meta(b.meta) }; }
    describe(): Description {
        return { name: "Polarization rotation", summary: "Rotates the wave's polarization ellipse about the propagation axis.", equations: ["E' = R(theta) E"] };
    }
}
