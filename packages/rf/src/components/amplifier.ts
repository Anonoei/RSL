// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, withMeta, bandKey, PsdBand, scalePsd, addNoise, Domain } from "@rsl/block";
import { nonlinearPsd, operatingNoiseGain, RecordCache } from "./nonlinear-psd";
import { K_B, T0, fromDb, dbmToW, NoiseSource, withNoise } from "../core/util";
import { predistortModel, cascadeModels } from "./linearizer";
import { AmModel, NonlinearCore, OperatingGain, linearModel, rappModel, salehModel, cubicModel } from "./nonlinear";

/**
 * Amplifier with gain, noise figure and an AM/AM-AM/PM nonlinearity (models: linear, rapp, saleh, cubic).
 * The nonlinearity runs on an oversampled copy of each band so intermodulation and spectral regrowth appear
 * inside the window. Products outside the window (harmonics) are not simulated.
 *
 * Models:
 *  - rapp:  small-signal `gainDb`, output saturation `psatDbm`, smoothness `smoothness`. No AM/PM. (solid-state PAs)
 *  - saleh: input saturation `satInDbm`, output saturation `psatDbm`; small-signal gain follows. Has AM/PM. (TWTAs)
 *  - cubic: small-signal `gainDb`, output 1 dB compression `p1dbDbm` (amplifier, LNA, driver)
 */
export class Amplifier extends Stage {
    static override accepts: Domain[] = ["baseband"];
    static override params = [
        { name: "model", level: "basic" as const, label: "Nonlinearity", type: "enum" as const, default: "linear", options: ["linear", "rapp", "saleh", "cubic"] },
        { name: "gainDb", level: "basic" as const, label: "Small-signal gain", type: "number" as const, default: 20, unit: "dB" },
        { name: "nfDb", level: "basic" as const, label: "Noise figure", type: "number" as const, default: 3, unit: "dB", min: 0 },
        { name: "psatDbm", level: "basic" as const, label: "Output saturation (Psat)", type: "number" as const, default: 30, unit: "dBm" },
        { name: "satInDbm", level: "advanced" as const, label: "Input at saturation (Saleh)", type: "number" as const, default: 0, unit: "dBm" },
        { name: "smoothness", level: "advanced" as const, label: "Rapp smoothness p", type: "number" as const, default: 2, min: 0.5, max: 20 },
        { name: "p1dbDbm", level: "advanced" as const, label: "Output P1dB (cubic)", type: "number" as const, default: 20, unit: "dBm" },
        { name: "oversample", level: "expert" as const, label: "Oversampling", type: "int" as const, default: 4, min: 1, max: 8 },
        { name: "linearizer", level: "advanced" as const, label: "Predistortion linearizer", type: "bool" as const, default: false },
        { name: "linCeilingDb", level: "expert" as const, label: "Linearizer ceiling below Psat", type: "number" as const, default: 0.1, unit: "dB", min: 0, max: 6 },
        { name: "linGainErrorDb", level: "advanced" as const, label: "Linearizer gain error", type: "number" as const, default: 0, unit: "dB" },
        { name: "linPhaseErrorDeg", level: "advanced" as const, label: "Linearizer phase error", type: "number" as const, default: 0, unit: "deg" },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];

    private src = new NoiseSource();
    private cores = new Map<string, NonlinearCore>();
    private records = new RecordCache();
    private gains = new Map<string, OperatingGain>();
    reset() { this.src.reset(); this.cores.clear(); this.gains.clear(); }
    // (also runs from the base constructor, before the fields exist)
    protected override onParam() { this.gains?.clear(); }

    /** identifies the current curve (for caches) */
    curveKey(): string {
        return ["model", "gainDb", "psatDbm", "satInDbm", "smoothness", "p1dbDbm", "linearizer", "linCeilingDb", "linGainErrorDb", "linPhaseErrorDeg"]
            .map(k => this.params[k]).join("|");
    }
    private linearized: { key: string; curve: AmModel } | undefined;
    /** the AM/AM-AM/PM curve for the current parameters, including the linearizer when switched on */
    curve(): AmModel {
        if (!this.params.linearizer) return this.deviceCurve();
        const key = this.curveKey();
        if (this.linearized?.key !== key) {
            const device = this.deviceCurve();
            const pre = predistortModel(device, { ceilingDb: this.num("linCeilingDb"), gainErrorDb: this.num("linGainErrorDb"), phaseErrorDeg: this.num("linPhaseErrorDeg") });
            this.linearized = { key, curve: cascadeModels(pre, device) };
        }
        return this.linearized.curve;
    }
    /** the amplifier's own curve, without any linearizer */
    deviceCurve(): AmModel {
        const G = Math.sqrt(fromDb(this.num("gainDb")));
        switch (this.params.model) {
            case "rapp": return rappModel(G, Math.sqrt(dbmToW(this.num("psatDbm"))), this.num("smoothness"));
            case "saleh": return salehModel(Math.sqrt(dbmToW(this.num("satInDbm"))), Math.sqrt(dbmToW(this.num("psatDbm"))));
            case "cubic": return cubicModel(G, dbmToW(this.num("p1dbDbm") + 1 - this.num("gainDb")));
            default: return linearModel(G);
        }
    }
    /** small-signal power gain in dB (for Saleh this is set by the saturation points) */
    smallSignalGainDb(): number {
        const a = 1e-9, [out] = this.curve()(a);
        return 20 * Math.log10(out / a);
    }
    /** samples of latency added by the oversampling filters (also recorded in meta.delay) */
    get latencySamples() { return this.linear ? 0 : (this.num("oversample") > 1 ? 16 : 0); }

    /** nothing to compress or rotate */
    private get linear() { return this.params.model === "linear"; }

    /** equivalent input noise temperature of the amplifier, K */
    private get noiseTempK() { return T0 * (fromDb(this.num("nfDb")) - 1); }

    process1(f: Frame): Frame {
        const lin = this.linear, key = bandKey(f.meta);
        let core = this.cores.get(key);
        const os = lin ? 1 : this.num("oversample");
        if (!core || core.os !== os) { core = new NonlinearCore(os); this.cores.set(key, core); }
        const model = this.curve(), Te = this.noiseTempK;
        const x = f.data.dtype.complex ? f.data : f.data.astype("cf32");
        let gain = fromDb(this.smallSignalGainDb());
        if (!lin) {
            let tracker = this.gains.get(key);
            if (!tracker) { tracker = new OperatingGain(); this.gains.set(key, tracker); }
            gain = tracker.update(x, model);
        }
        // the amplifier's own noise is referred to its input, so it is compressed along with everything else
        const noisy = withNoise(x, K_B * Te * f.meta.Fs, this.src.get(this.num("seed"), key));
        const data = core.process(noisy, model, f.meta.inverted ? -1 : 1).astype("cf32");
        return { data, meta: withMeta(f.meta, { noiseTemp: gain * (f.meta.noiseTemp + Te), delay: f.meta.delay + core.latency / f.meta.Fs }) };
    }

    override psd1(b: PsdBand): PsdBand {
        const lin = this.linear, m = b.meta, os = lin ? 1 : this.num("oversample");
        const model = this.curve(), Te = this.noiseTempK, core = new NonlinearCore(os);
        const input = addNoise(b, K_B * Te);
        const cache = { records: this.records, curve: this.curveKey() };
        const gain = lin ? fromDb(this.smallSignalGainDb()) : operatingNoiseGain(input, model, cache);
        const out = lin ? scalePsd(input, gain) : nonlinearPsd(input, model, core, cache);
        const meta = withMeta(m, { noiseTemp: gain * (m.noiseTemp + Te), delay: m.delay + core.latency / m.Fs });
        return { ...out, meta };
    }

    describe(): Description {
        return {
            name: "Amplifier",
            summary: "Gain, noise figure and compression. Rapp (solid-state), Saleh (TWTA, with AM/PM) or cubic (P1dB) models; run oversampled so intermodulation stays in the window.",
            equations: [
                "Rapp: |y| = G|x| / (1 + (G|x|/A_sat)^(2p))^(1/2p)",
                "Saleh: A(r) = a_a r / (1 + b_a r^2),  Phi(r) = a_p r^2 / (1 + b_p r^2)",
                "Cubic: y = G x (1 + c|x|^2),  c set by P1dB",
                "T_out = G_n (T_in + T0 (F - 1)),  G_n = < (A'^2 + (A phi')^2 + (A/r)^2) / 2 >  (small-signal gain when linear)",
            ],
            references: ["Rapp, C. (1991) Effects of HPA-nonlinearity on a 4-DPSK/OFDM signal", "Saleh, A. A. M. (1981) Frequency-independent and frequency-dependent nonlinear models of TWT amplifiers"],
        };
    }
}
