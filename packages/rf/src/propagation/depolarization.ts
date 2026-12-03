// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Meta, ParamSpec, ResponseShaper, withMeta, PsdBand, Domain } from "@rsl/block";
import { needCarrier } from "../core/util";
import { Jones } from "../antennas/polarization";
import { reflection, ground, GROUND_NAMES } from "./ground";
import { faradayRotationRad, ionosphericDelayS } from "./itu";

const C = 299792458;

/** metadata-only stages: they change the wave's polarization (and delay), not the samples */
abstract class PolStage extends Stage {
    static override accepts: Domain[] = ["baseband"];
    protected abstract meta(m: Meta): Meta;
    process1(f: Frame): Frame { return { data: f.data, meta: this.meta(f.meta) }; }
    override psd1(b: PsdBand): PsdBand { return { ...b, meta: this.meta(b.meta) }; }
}

/**
 * Rain and ice depolarization: part of the wave moves to the orthogonal polarization, set by the cross-polarization
 * discrimination (`rainXpdDb` predicts it from the rain attenuation). A receive antenna matched to the other
 * polarization then picks up this share as interference.
 */
export class Depolarizer extends PolStage {
    static override params: ParamSpec[] = [
        { name: "xpdDb", level: "advanced" as const, label: "Cross-polarization discrimination", type: "number", default: 30, unit: "dB", min: 0 },
        { name: "phaseDeg", level: "basic" as const, label: "Phase of the cross component", type: "number", default: 90, unit: "deg" },
    ];
    protected meta(m: Meta): Meta {
        const p = m.pol;
        if (!p) return m;
        const r = 10 ** (-this.num("xpdDb") / 20), a = this.num("phaseDeg") * Math.PI / 180, cr = r * Math.cos(a), ci = r * Math.sin(a);
        const [xr, xi, yr, yi] = p;
        // the unit vector orthogonal to (x, y) is (-y*, x*)
        const qx = [-yr, yi] as const, qy = [xr, -xi] as const;
        const out: Jones = [xr + cr * qx[0] - ci * qx[1], xi + cr * qx[1] + ci * qx[0], yr + cr * qy[0] - ci * qy[1], yi + cr * qy[1] + ci * qy[0]];
        const n = Math.hypot(...out);
        return withMeta(m, { pol: out.map(v => v / n) as Jones });
    }
    describe(): Description {
        return { name: "Depolarization", summary: "Raindrops and ice crystals tilt and distort the polarization, leaking part of the signal into the orthogonal channel.", equations: ["E' = (E + r e^(j phi) E_orth) / sqrt(1 + r^2),  r = 10^(-XPD/20)"], references: ["ITU-R P.618 section 4"] };
    }
}

/** Faraday rotation and excess group delay of the ionosphere, from the total electron content */
export class Ionosphere extends PolStage {
    static override params: ParamSpec[] = [
        { name: "tecu", level: "advanced" as const, label: "Total electron content", type: "number", default: 20, unit: "TECU (1e16 /m^2)", min: 0 },
        { name: "fieldUt", level: "advanced" as const, label: "Magnetic field along the path", type: "number", default: 40, unit: "uT" },
    ];
    /** rotation at a frequency, deg */
    rotationDeg(freqHz: number) { return faradayRotationRad(freqHz, this.num("tecu") * 1e16, this.num("fieldUt") * 1e-6) * 180 / Math.PI; }
    protected meta(m: Meta): Meta {
        const patch: Partial<Meta> = { delay: m.delay + ionosphericDelayS(m.fc, this.num("tecu") * 1e16) };
        if (m.pol) {
            const t = this.rotationDeg(m.fc) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), p = m.pol;
            patch.pol = [c * p[0] - s * p[2], c * p[1] - s * p[3], s * p[0] + c * p[2], s * p[1] + c * p[3]];
        }
        return withMeta(m, patch);
    }
    describe(): Description {
        return { name: "Ionosphere", summary: "Rotates linear polarization (strongly at L band, little above 10 GHz) and adds group delay. Dispersion within the signal and scintillation are not modeled.",
            equations: ["theta = 2.36e-14 B N_T / f_GHz^2  rad", "t = 1.345e-7 N_T / f_Hz^2  s"], references: ["ITU-R P.531-16"] };
    }
}

/**
 * Low-elevation multipath on a satellite path: a reflection from flat ground or water below the antenna arrives
 * slightly later, attenuated by the antenna's off-axis discrimination, and beats with the direct wave.
 */
export class LowElevationMultipath extends Stage {
    static override params: ParamSpec[] = [
        { name: "elevationDeg", level: "basic" as const, label: "Elevation", type: "number", default: 5, unit: "deg", min: 0.1, max: 90 },
        { name: "heightM", level: "advanced" as const, label: "Antenna height above the reflector", type: "number", default: 10, unit: "m", min: 0 },
        { name: "ground", level: "advanced" as const, label: "Reflector", type: "enum", default: "sea", options: GROUND_NAMES },
        { name: "pol", level: "basic" as const, label: "Polarization", type: "enum", default: "horizontal", options: ["horizontal", "vertical"] },
        { name: "discriminationDb", level: "expert" as const, label: "Antenna discrimination against the reflection", type: "number", default: 10, unit: "dB", min: 0 },
        { name: "taps", level: "advanced" as const, label: "FIR taps", type: "int", default: 255, min: 15, max: 4095 },
    ];
    private shaper = new ResponseShaper();
    reset() { this.shaper?.reset(); }
    /** extra delay of the reflection, s */
    get excessDelayS() { return 2 * this.num("heightM") * Math.sin(this.num("elevationDeg") * Math.PI / 180) / C; }
    /** [magnitude, phase] of direct plus reflected wave at frequency f */
    transfer(f: number): [number, number] {
        const r = reflection(ground(String(this.params.ground)), f, this.num("elevationDeg"));
        const g = this.params.pol === "vertical" ? r.v : r.h, a = 10 ** (-this.num("discriminationDb") / 20), ph = -2 * Math.PI * f * this.excessDelayS;
        const re = 1 + a * (g[0] * Math.cos(ph) - g[1] * Math.sin(ph)), im = a * (g[0] * Math.sin(ph) + g[1] * Math.cos(ph));
        return [Math.hypot(re, im), Math.atan2(im, re)];
    }
    private version() { return ["elevationDeg", "heightM", "ground", "pol", "discriminationDb"].map(k => this.params[k]).join("|"); }
    process1(f: Frame): Frame | null { needCarrier("LowElevationMultipath", f.meta.fc); this.shaper.taps = this.num("taps"); return this.shaper.apply(f, x => this.transfer(x)[0], 0, this.version(), x => this.transfer(x)[1]); }
    override psd1(b: PsdBand): PsdBand | null { needCarrier("LowElevationMultipath", b.meta.fc); this.shaper.taps = this.num("taps"); return this.shaper.applyPsd(b, x => this.transfer(x)[0], 0, this.version(), x => this.transfer(x)[1]); }
    describe(): Description {
        return { name: "Low-elevation multipath", summary: "A ground or sea reflection delayed by a few path wavelengths fades some frequencies and boosts others, and moves with elevation.",
            equations: ["H(f) = 1 + a Gamma e^(-j 2 pi f dt),  dt = 2 h sin(el) / c"], references: ["two-ray geometry over flat ground; reflection coefficients as in the ground-reflection path"] };
    }
}
