// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Paths along the ground: horizon, ground reflection, terrain. Sources: docs/REFERENCES.md, "Terrestrial paths". */
import { Stage, Description, Frame, Meta, withMeta, bandKey, PsdBand, scalePsd, firPower } from "@rsl/block";
import { needCarrier } from "../core/util";
import { ndarray, dt } from "@rsl/ndarray";
import { fspl } from "../analysis/linkbudget";
import { DelayLine, delayTaps, DELAY_BULK } from "../core/delay";
import { GROUND_NAMES, ground, reflection } from "./ground";
import { R_MEAN } from "./geodesy";

const C = 299792458;

/** distance to the radio horizon from height h over an Earth of effective radius k R (k = 4/3: standard air), m */
export function radioHorizonM(heightM: number, k = 4 / 3): number {
    return Math.sqrt(2 * k * R_MEAN * heightM);
}

/**
 * Fresnel diffraction parameter of a knife edge `heightM` above (negative: below) the straight line between the ends,
 * at distances d1 and d2 from them (ITU-R P.526 eq. 26)
 */
export function knifeEdgeV(heightM: number, d1M: number, d2M: number, freqHz: number): number {
    return heightM * Math.sqrt(2 * freqHz / C * (1 / d1M + 1 / d2M));
}
/** loss added to free space by a knife edge (ITU-R P.526 eq. 31), dB */
export function knifeEdgeLossDb(v: number): number {
    return v > -0.78 ? 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1) : 0;
}

/** terrain height at a distance along the path */
export interface ProfilePoint { distanceM: number; heightM: number }

/**
 * Diffraction loss over a terrain profile from its dominant edge (the point with the largest Fresnel parameter),
 * with the Earth bulge d1 d2 / (2 k R) added to the terrain. The profile runs from the transmitter's ground to the
 * receiver's; antenna heights are above those two points. One edge only: several comparable ridges lose more.
 */
export function terrainDiffraction(profile: ProfilePoint[], txHeightM: number, rxHeightM: number, freqHz: number, k = 4 / 3) {
    if (profile.length < 3) throw new Error("terrain profile needs at least three points");
    const first = profile[0]!, last = profile[profile.length - 1]!;
    const total = last.distanceM - first.distanceM, a = first.heightM + txHeightM, b = last.heightM + rxHeightM;
    let v = -Infinity, edge = first;
    for (const p of profile.slice(1, -1)) {
        const d1 = p.distanceM - first.distanceM, d2 = total - d1;
        if (!(d1 > 0 && d2 > 0)) throw new Error("terrain profile distances must increase");
        const above = p.heightM + d1 * d2 / (2 * k * R_MEAN) - (a + (b - a) * d1 / total);
        const here = knifeEdgeV(above, d1, d2, freqHz);
        if (here > v) { v = here; edge = p; }
    }
    return { v, lossDb: knifeEdgeLossDb(v), edge, distanceM: total };
}

export type HataArea = "urban-large" | "urban" | "suburban" | "open";
export interface HataInputs { freqHz: number; distanceM: number; baseHeightM: number; mobileHeightM: number; area: HataArea }

/** whether the inputs lie in the range Hata fitted: 150-1500 MHz, 1-20 km, base 30-200 m, mobile 1-10 m */
export function hataValid(i: HataInputs): boolean {
    return i.freqHz >= 150e6 && i.freqHz <= 1500e6 && i.distanceM >= 1e3 && i.distanceM <= 20e3
        && i.baseHeightM >= 30 && i.baseHeightM <= 200 && i.mobileHeightM >= 1 && i.mobileHeightM <= 10;
}

/** Okumura-Hata median path loss (total, including spreading), dB. Check `hataValid`: outside it this extrapolates. */
export function hataLossDb(i: HataInputs): number {
    const f = i.freqHz / 1e6, lf = Math.log10(f), lb = Math.log10(i.baseHeightM), hm = i.mobileHeightM;
    const a = i.area !== "urban-large" ? (1.1 * lf - 0.7) * hm - (1.56 * lf - 0.8)
        : f <= 300 ? 8.29 * Math.log10(1.54 * hm) ** 2 - 1.1 : 3.2 * Math.log10(11.75 * hm) ** 2 - 4.97;
    const urban = 69.55 + 26.16 * lf - 13.82 * lb - a + (44.9 - 6.55 * lb) * Math.log10(i.distanceM / 1e3);
    if (i.area === "suburban") return urban - 2 * Math.log10(f / 28) ** 2 - 5.4;
    if (i.area === "open") return urban - 4.78 * lf ** 2 + 18.33 * lf - 40.94;
    return urban;
}

/**
 * A terrestrial path as a loss that does not vary with time:
 *  - "knife-edge": free space plus diffraction over one obstacle, given either by the parameters or by `profile`
 *    (assigned in code; it then replaces the distance and obstacle parameters);
 *  - "hata": the Okumura-Hata empirical median loss; bands outside its fitted range are tagged `approx`.
 */
export class TerrainPath extends Stage {
    static override params = [
        { name: "model", level: "basic" as const, label: "Model", type: "enum" as const, default: "knife-edge", options: ["knife-edge", "hata"] },
        { name: "distanceM", level: "basic" as const, label: "Distance", type: "number" as const, default: 10e3, unit: "m", min: 1 },
        { name: "obstacleHeightM", level: "advanced" as const, label: "Obstacle above the line of sight (knife-edge)", type: "number" as const, default: -100, unit: "m" },
        { name: "obstacleDistanceM", level: "advanced" as const, label: "Obstacle distance from the transmitter (knife-edge)", type: "number" as const, default: 5e3, unit: "m", min: 1 },
        { name: "txHeightM", level: "advanced" as const, label: "Transmit / base height", type: "number" as const, default: 30, unit: "m", min: 0.1 },
        { name: "rxHeightM", level: "advanced" as const, label: "Receive / mobile height", type: "number" as const, default: 2, unit: "m", min: 0.1 },
        { name: "area", level: "expert" as const, label: "Area (hata)", type: "enum" as const, default: "urban", options: ["urban-large", "urban", "suburban", "open"] },
    ];
    profile?: ProfilePoint[];

    private get length(): number {
        const p = this.profile;
        return p && this.params.model === "knife-edge" ? p[p.length - 1]!.distanceM - p[0]!.distanceM : this.num("distanceM");
    }
    private hata(freqHz: number): HataInputs {
        return { freqHz, distanceM: this.num("distanceM"), baseHeightM: this.num("txHeightM"), mobileHeightM: this.num("rxHeightM"), area: this.params.area as HataArea };
    }
    /** total path loss at a frequency, dB */
    lossDb(freqHz: number): number {
        const f = Math.abs(freqHz);
        if (this.params.model === "hata") return hataLossDb(this.hata(f));
        if (this.profile) return fspl(this.length, f) + terrainDiffraction(this.profile, this.num("txHeightM"), this.num("rxHeightM"), f).lossDb;
        const d = this.num("distanceM"), d1 = this.num("obstacleDistanceM");
        if (d1 >= d) throw new Error("TerrainPath: the obstacle must be closer than the receiver");
        return fspl(d, f) + knifeEdgeLossDb(knifeEdgeV(this.num("obstacleHeightM"), d1, d - d1, f));
    }
    private meta(m: Meta, L: number): Meta {
        needCarrier("TerrainPath", m.fc);
        const out = withMeta(m, { delay: m.delay + this.length / C, noiseTemp: m.noiseTemp / L });
        if (this.params.model === "hata" && !hataValid(this.hata(Math.abs(m.fc)))) out.tags.approx = true;
        return out;
    }
    process1(f: Frame): Frame {
        const L = 10 ** (this.lossDb(f.meta.fc) / 10);
        return { data: f.data.mul(1 / Math.sqrt(L)).astype(f.data.dtype.complex ? f.data.dtype : "cf32"), meta: this.meta(f.meta, L) };
    }
    override psd1(b: PsdBand): PsdBand {
        const L = 10 ** (this.lossDb(b.meta.fc) / 10);
        return scalePsd(b, 1 / L, this.meta(b.meta, L));
    }
    describe(): Description {
        return {
            name: "Terrain path",
            summary: "Path loss over terrain: knife-edge diffraction, or the empirical Okumura-Hata median.",
            equations: ["v = h sqrt(2 (1/d1 + 1/d2) / lambda)", "J(v) = 6.9 + 20 log10(sqrt((v-0.1)^2 + 1) + v - 0.1),  v > -0.78",
                "Hata: L = 69.55 + 26.16 log f - 13.82 log hb - a(hm) + (44.9 - 6.55 log hb) log d"],
            references: ["ITU-R P.526-15 section 4.1", "M. Hata, 1980"],
        };
    }
}

/**
 * Direct ray plus one ray reflected from flat ground. Their path difference turns into a phase (at each band's center
 * frequency) and a delay (across the band), so the model gives both the fading with distance and height and the
 * frequency selectivity of a long reflection. Far away the loss tends to (h_t h_r / d^2)^2. The sample stream is
 * delayed by DELAY_BULK samples, included in `meta.delay`. Flat Earth: use it well inside the radio horizon.
 */
export class TwoRayPath extends Stage {
    static override params = [
        { name: "distanceM", level: "basic" as const, label: "Ground distance", type: "number" as const, default: 5e3, unit: "m", min: 1 },
        { name: "txHeightM", level: "advanced" as const, label: "Transmit height", type: "number" as const, default: 30, unit: "m", min: 0 },
        { name: "rxHeightM", level: "advanced" as const, label: "Receive height", type: "number" as const, default: 2, unit: "m", min: 0 },
        { name: "ground", level: "advanced" as const, label: "Ground", type: "enum" as const, default: "medium-dry-ground", options: GROUND_NAMES },
        { name: "polarization", level: "advanced" as const, label: "Polarization (auto = from the wave)", type: "enum" as const, default: "auto", options: ["auto", "horizontal", "vertical"] },
    ];
    private lines = new Map<string, { direct: DelayLine; bounced: DelayLine }>();
    reset() { this.lines.clear(); }

    /** the two rays at a frequency: lengths, the direct ray's amplitude and the reflected one relative to it */
    rays(freqHz: number, wavePol?: Meta["pol"]) {
        const f = Math.abs(freqHz), d = this.num("distanceM"), ht = this.num("txHeightM"), hr = this.num("rxHeightM");
        const direct = Math.hypot(d, ht - hr), bounced = Math.hypot(d, ht + hr);
        const grazing = Math.atan2(ht + hr, d) * 180 / Math.PI;
        let pol = this.params.polarization;
        if (pol === "auto") pol = wavePol && Math.hypot(wavePol[2], wavePol[3]) > Math.hypot(wavePol[0], wavePol[1]) ? "vertical" : "horizontal";
        const r = reflection(ground(String(this.params.ground)), f, grazing)[pol === "vertical" ? "v" : "h"];
        const extra = (bounced - direct) / C, phase = -2 * Math.PI * f * extra, k = direct / bounced;
        const c = Math.cos(phase), s = Math.sin(phase);
        return {
            directM: direct, bouncedM: bounced, extraDelayS: extra,
            amplitude: C / f / (4 * Math.PI * direct),
            relative: [k * (r[0] * c - r[1] * s), k * (r[0] * s + r[1] * c)] as [number, number],
        };
    }
    /** path loss at a single frequency, dB */
    lossDb(freqHz: number, wavePol?: Meta["pol"]): number {
        const r = this.rays(freqHz, wavePol);
        return -20 * Math.log10(r.amplitude * Math.hypot(1 + r.relative[0], r.relative[1]));
    }

    private meta(m: Meta): Meta {
        const gain = 10 ** (-this.lossDb(m.fc, m.pol) / 10);
        const delay = m.delay + this.rays(m.fc, m.pol).directM / C + DELAY_BULK / m.Fs;
        return withMeta(m, { delay, noiseTemp: m.noiseTemp * gain });
    }
    /** coefficient of the reflected ray as it applies to the samples (conjugated for an inverted band) */
    private coefficient(m: Meta) {
        needCarrier("TwoRayPath", m.fc);
        const r = this.rays(m.fc, m.pol);
        return { a: r.amplitude, re: r.relative[0], im: m.inverted ? -r.relative[1] : r.relative[1], lag: r.extraDelayS * m.Fs };
    }

    process1(f: Frame): Frame {
        const m = f.meta, c = this.coefficient(m);
        let l = this.lines.get(bandKey(m));
        if (!l) {
            l = { direct: new DelayLine(0), bounced: new DelayLine(c.lag) };
            this.lines.set(bandKey(m), l);
        }
        l.bounced.delay = c.lag;
        const x = f.data.dtype.complex ? f.data : f.data.astype("cf32");
        const u = l.direct.process(x), v = l.bounced.process(x), y = ndarray._raw(dt.cf32, [x.size]);
        for (let i = 0; i < x.size; i++) {
            const vr = v.data[2 * i]!, vi = v.data[2 * i + 1]!;
            y.data[2 * i] = c.a * (u.data[2 * i]! + c.re * vr - c.im * vi);
            y.data[2 * i + 1] = c.a * (u.data[2 * i + 1]! + c.re * vi + c.im * vr);
        }
        return { data: y, meta: this.meta(m) };
    }
    override psd1(b: PsdBand): PsdBand {
        const m = b.meta, c = this.coefficient(m), u = delayTaps(0), v = delayTaps(c.lag);
        const re = new Float64Array(Math.max(u.length, v.length)), im = new Float64Array(re.length);
        u.forEach((t, i) => { re[i] = c.a * t; });
        v.forEach((t, i) => { re[i] = re[i]! + c.a * c.re * t; im[i] = c.a * c.im * t; });
        return scalePsd(b, firPower(re, im, b.signal.length), this.meta(m));
    }
    describe(): Description {
        return {
            name: "Two-ray ground reflection",
            summary: "Direct and ground-reflected waves add, giving peaks and nulls with distance, height and frequency.",
            equations: ["H(f) = lambda/(4 pi d_d) [1 + (d_d/d_r) R exp(-j 2 pi f (d_r - d_d)/c)]", "far field: L = 40 log10 d - 20 log10 (h_t h_r)"],
            references: ["Plane-earth two-ray model with Fresnel reflection coefficients"],
        };
    }
}
