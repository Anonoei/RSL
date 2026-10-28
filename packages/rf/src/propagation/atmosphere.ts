// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Block, Description, Frame, Scene, withMeta, bandKey, PsdScene, scalePsd, addNoise, Domain } from "@rsl/block";
import { K_B, fromDb, NoiseSource, withNoise } from "../core/util";

/**
 * Atmosphere: gaseous, cloud and rain absorption (each a loss in dB that can be changed between chunks to follow a
 * fade profile), plus amplitude scintillation. Absorption adds thermal noise at the medium temperature, so a rain fade
 * on a downlink also raises the sky noise: T_out = T_in / L + Tm (1 - 1/L).
 * In "sky" mode (default, for paths ahead of a receive dish) that noise is passed to the dish as a sky temperature in
 * the band tags and added at the dish terminals; "direct" adds noise samples here (for use after the antenna).
 */
export class Atmosphere extends Block {
    static override accepts: Domain[] = ["baseband"];
    static override params = [
        { name: "gasDb", level: "basic" as const, label: "Gaseous absorption", type: "number" as const, default: 0.2, unit: "dB", min: 0 },
        { name: "cloudDb", level: "basic" as const, label: "Cloud attenuation", type: "number" as const, default: 0, unit: "dB", min: 0 },
        { name: "rainDb", level: "basic" as const, label: "Rain attenuation", type: "number" as const, default: 0, unit: "dB", min: 0 },
        { name: "scintillationDb", level: "advanced" as const, label: "Scintillation (rms)", type: "number" as const, default: 0, unit: "dB", min: 0 },
        { name: "scintTauS", level: "expert" as const, label: "Scintillation time constant", type: "number" as const, default: 2, unit: "s", min: 1e-6 },
        { name: "mediumTempK", level: "expert" as const, label: "Effective medium temperature", type: "number" as const, default: 275, unit: "K", min: 0 },
        { name: "noiseMode", level: "expert" as const, label: "Absorption noise", type: "enum" as const, default: "sky", options: ["sky", "direct"] },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private src = new NoiseSource();
    private scint = 0;       // AR(1) state, dB
    reset() { this.src.reset(); this.scint = 0; }

    get absorptionDb() { return this.num("gasDb") + this.num("cloudDb") + this.num("rainDb"); }

    process(inputs: Scene[]): Scene {
        const L = fromDb(this.absorptionDb), Tm = this.num("mediumTempK"), sigma = this.num("scintillationDb");
        let series: Float64Array | undefined;
        const out: Frame[] = [];
        for (const f of inputs[0]!) {
            const m = f.meta, n = f.data.size;
            this.checkInput(m.domain);
            let data = f.data.astype(f.data.dtype.complex ? f.data.dtype : "cf32");
            if (sigma > 0) {
                if (!series) {
                    series = new Float64Array(n);
                    const rng = this.src.get(this.num("seed"), "scint");
                    const rho = Math.exp(-1 / (this.num("scintTauS") * m.Fs)), drive = sigma * Math.sqrt(1 - rho * rho);
                    for (let i = 0; i < n; i++) { this.scint = rho * this.scint + drive * rng.normal(); series[i] = this.scint; }
                }
                const y = data.copy();
                for (let i = 0; i < n; i++) { const a = 10 ** (series[i]! / 20); y.data[2 * i] = y.data[2 * i]! * a; y.data[2 * i + 1] = y.data[2 * i + 1]! * a; }
                data = y;
            }
            data = data.div(Math.sqrt(L)).astype("cf32");
            if (this.params.noiseMode === "direct") {
                data = withNoise(data, K_B * Tm * m.Fs * (1 - 1 / L), this.src.get(this.num("seed"), bandKey(m)));
                out.push({ data, meta: withMeta(m, { noiseTemp: m.noiseTemp / L + Tm * (1 - 1 / L) }) });
            } else {
                // sky noise belongs to the receive antenna's temperature (it fills the beam; it is not multiplied by dish gain)
                const sky = ((m.tags.skyTempK as number | undefined) ?? 0) / L + Tm * (1 - 1 / L);
                out.push({ data, meta: withMeta(m, { noiseTemp: m.noiseTemp / L, tags: { ...m.tags, skyTempK: sky } }) });
            }
        }
        return out;
    }
    override psd(inputs: PsdScene[]): PsdScene {
        const L = fromDb(this.absorptionDb), Tm = this.num("mediumTempK"), sigma = this.num("scintillationDb");
        // average power gain of a log-normal fade with `sigma` dB rms
        const scint = Math.exp((sigma * Math.LN10 / 10) ** 2 / 2);
        return inputs[0]!.map(b => {
            const m = b.meta, added = Tm * (1 - 1 / L);
            this.checkInput(m.domain);
            if (this.params.noiseMode === "direct") {
                return addNoise(scalePsd(b, scint / L, withMeta(m, { noiseTemp: m.noiseTemp / L + added })), K_B * added);
            }
            const sky = ((m.tags.skyTempK as number | undefined) ?? 0) / L + added;
            return scalePsd(b, scint / L, withMeta(m, { noiseTemp: m.noiseTemp / L, tags: { ...m.tags, skyTempK: sky } }));
        });
    }
    describe(): Description {
        return {
            name: "Atmosphere",
            summary: "Gas, cloud and rain absorption with matching sky noise, plus amplitude scintillation.",
            equations: ["T_out = T_in / L + T_m (1 - 1/L)", "scintillation: first-order Gauss-Markov, rms sigma, time constant tau"],
            references: ["Attenuation values: ITU-R P.676 (gas), P.840 (cloud), P.618 (rain); enter the predicted dB"],
        };
    }
}
