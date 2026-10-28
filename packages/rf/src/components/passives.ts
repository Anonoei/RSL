// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Meta, withMeta, bandKey, thermalDensity, ResponseShaper, PsdBand, scalePsd, addNoise } from "@rsl/block";
import { fromDb, NoiseSource, withNoise } from "../core/util";
import { CABLES, CableType, cableDbPer100ft } from "./cables";

/**
 * Adds thermal noise k*T*B across the window (B = Fs) and records the temperature in `meta.noiseTemp`.
 * Use it as the antenna / sky noise or as the system noise at the start of a chain.
 */
export class ThermalNoise extends Stage {
    static override params = [
        { name: "tempK", level: "advanced" as const, label: "Noise temperature", type: "number" as const, default: 290, unit: "K", min: 0 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private src = new NoiseSource();
    reset() { this.src.reset(); }
    process1(f: Frame): Frame {
        const T = this.num("tempK");
        const data = withNoise(f.data, thermalDensity(f.meta, T) * f.meta.Fs, this.src.get(this.num("seed"), bandKey(f.meta)));
        return { data, meta: withMeta(f.meta, { noiseTemp: f.meta.noiseTemp + T }) };
    }
    override psd1(b: PsdBand): PsdBand {
        const T = this.num("tempK");
        return addNoise({ ...b, meta: withMeta(b.meta, { noiseTemp: b.meta.noiseTemp + T }) }, thermalDensity(b.meta, T));
    }
    describe(): Description {
        return { name: "Thermal noise", summary: "Adds white noise of power k T B, where B is the simulated bandwidth.", equations: ["N = k T B", "k = 1.380649e-23 J/K"] };
    }
}

/** Noise added by a lossy passive device at physical temperature Tp: output = in/L + kTp B (1 - 1/L) */
function passive(f: Frame, loss: number, tempK: number, rng: ReturnType<NoiseSource["get"]>): Frame {
    const scaled = f.data.div(Math.sqrt(loss)).astype(f.data.dtype);
    const data = withNoise(scaled, thermalDensity(f.meta, tempK * (1 - 1 / loss)) * f.meta.Fs, rng);
    return { data, meta: withMeta(f.meta, { noiseTemp: f.meta.noiseTemp / loss + tempK * (1 - 1 / loss) }) };
}

/** Attenuator / ideal lossy passive element (also a stand-in for waveguide, switches, rotary joints) */
export class Attenuator extends Stage {
    static override params = [
        { name: "lossDb", level: "basic" as const, label: "Loss", type: "number" as const, default: 3, unit: "dB", min: 0 },
        { name: "physTempK", level: "advanced" as const, label: "Physical temperature", type: "number" as const, default: 290, unit: "K", min: 0 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private src = new NoiseSource();
    reset() { this.src.reset(); }
    process1(f: Frame): Frame { return passive(f, fromDb(this.num("lossDb")), this.num("physTempK"), this.src.get(this.num("seed"), bandKey(f.meta))); }
    override psd1(b: PsdBand): PsdBand {
        const L = fromDb(this.num("lossDb")), T = this.num("physTempK") * (1 - 1 / L);
        return addNoise(scalePsd(b, 1 / L, withMeta(b.meta, { noiseTemp: b.meta.noiseTemp / L + T })), thermalDensity(b.meta, T));
    }
    describe(): Description {
        return { name: "Attenuator", summary: "A matched lossy element. Reduces the signal and adds thermal noise so that its output noise approaches kTp.",
            equations: ["T_out = T_in / L + Tp (1 - 1/L)", "F = 1 + (L - 1) Tp / T0"] };
    }
}

/**
 * Coaxial cable. Pick a `type` (manufacturer attenuation data) or "custom", where the loss follows skin effect
 * (proportional to sqrt f) plus dielectric loss (proportional to f) from one reference point. The response is applied
 * across each band (tilt), the noise at the band center loss, and the transit time is added to `meta.delay`.
 * Connectors and mismatch ripple are not included (add an `Attenuator` for connector loss).
 */
export class Cable extends Stage {
    static override params = [
        { name: "type", level: "basic" as const, label: "Cable type", type: "enum" as const, default: "custom", options: ["custom", ...Object.keys(CABLES)] },
        { name: "lengthFt", level: "basic" as const, label: "Length", type: "number" as const, default: 100, unit: "ft", min: 0 },
        { name: "lossDb100ft", level: "expert" as const, label: "Loss per 100 ft at reference (custom)", type: "number" as const, default: 3.9, unit: "dB", min: 0 },
        { name: "refHz", level: "advanced" as const, label: "Reference frequency (custom)", type: "number" as const, default: 900e6, unit: "Hz", min: 1 },
        { name: "skinFraction", level: "expert" as const, label: "Skin-effect share of the loss at reference (custom)", type: "number" as const, default: 0.94, min: 0, max: 1 },
        { name: "velocityFactor", level: "expert" as const, label: "Velocity factor (custom)", type: "number" as const, default: 0.84, min: 0.3, max: 1 },
        { name: "physTempK", level: "advanced" as const, label: "Physical temperature", type: "number" as const, default: 290, unit: "K", min: 0 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private src = new NoiseSource();
    private shaper = new ResponseShaper(127);
    reset() { this.src.reset(); this.shaper.reset(); }

    /** the selected catalogue entry, or undefined for a custom cable */
    get cableType(): CableType | undefined { return CABLES[String(this.params.type)]; }

    /** loss in dB at absolute frequency f */
    lossDb(f: number): number {
        const t = this.cableType, hundreds = this.num("lengthFt") / 100;
        if (t) return cableDbPer100ft(t, f) * hundreds;
        const r = Math.abs(f) / this.num("refHz"), s = this.num("skinFraction");
        return this.num("lossDb100ft") * hundreds * (s * Math.sqrt(r) + (1 - s) * r);
    }
    /** one-way transit time, s */
    get delayS(): number {
        const vf = this.cableType?.velocityFactor ?? this.num("velocityFactor");
        return this.num("lengthFt") * 0.3048 / (299792458 * vf);
    }

    private response = (x: number) => 10 ** (-this.lossDb(x) / 20);
    private get version() { return ["type", "lengthFt", "lossDb100ft", "refHz", "skinFraction"].map(k => this.params[k]).join("|"); }
    /** metadata after the cable, and the density of the noise it adds (W/Hz) */
    private after(m: Meta): { meta: Meta; noise: number } {
        // a real signal fills 0 to Fs/2: take the middle of it
        const L = fromDb(this.lossDb(m.domain === "real-if" ? m.Fs / 4 : m.fc)), Tp = this.num("physTempK"), added = Tp * (1 - 1 / L);
        return { meta: withMeta(m, { noiseTemp: m.noiseTemp / L + added, delay: m.delay + this.delayS }), noise: thermalDensity(m, added) };
    }

    process1(f: Frame): Frame | null {
        const shaped = this.shaper.apply(f, this.response, 0, this.version);
        if (!shaped) return null;
        const { meta, noise } = this.after(shaped.meta);
        meta.noiseTemp = this.after(f.meta).meta.noiseTemp;
        return { data: withNoise(shaped.data, noise * f.meta.Fs, this.src.get(this.num("seed"), bandKey(f.meta))), meta };
    }
    override psd1(b: PsdBand): PsdBand | null {
        const shaped = this.shaper.applyPsd(b, this.response, 0, this.version);
        if (!shaped) return null;
        const { meta, noise } = this.after(shaped.meta);
        meta.noiseTemp = this.after(b.meta).meta.noiseTemp;
        return addNoise({ ...shaped, meta }, noise);
    }
    describe(): Description {
        return { name: "Coaxial cable", summary: "Frequency-dependent loss (skin effect plus dielectric) with matching thermal noise and transit delay.",
            equations: ["A(f) = (len/100 ft) (k1 sqrt(f_MHz) + k2 f_MHz)  dB", "tau = len / (c VF)"],
            references: ["docs/REFERENCES.md, Cables"] };
    }
}
