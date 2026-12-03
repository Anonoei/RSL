// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Passive microwave parts. Every lossy part adds thermal noise: T_out = T_in / L + T_p (1 - 1/L).
 */
import { Block, Stage, Description, Frame, Scene, Meta, ParamSpec, ResponseShaper, withMeta, bandKey, thermalDensity, combine, combinePsd,
    PsdBand, PsdScene, scalePsd, addNoise } from "@rsl/block";
import { fromDb, toDb, NoiseSource, withNoise } from "../core/util";

const C = 299792458;
const SEED: ParamSpec = { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int", default: 0, min: 0 };
const TEMP: ParamSpec = { name: "physTempK", level: "advanced" as const, label: "Physical temperature", type: "number", default: 290, unit: "K", min: 0 };

/** a stage that is a flat loss at physical temperature `physTempK` */
abstract class FlatLoss extends Stage {
    private src = new NoiseSource();
    reset() { this.src.reset(); }
    /** total loss through the used port, dB */
    abstract lossDb(): number;
    private after(m: Meta) {
        const L = fromDb(this.lossDb()), added = this.num("physTempK") * (1 - 1 / L);
        return { L, noise: thermalDensity(m, added), meta: withMeta(m, { noiseTemp: m.noiseTemp / L + added }) };
    }
    process1(f: Frame): Frame {
        const a = this.after(f.meta), y = f.data.mul(1 / Math.sqrt(a.L)).astype(f.data.dtype);
        return { data: withNoise(y, a.noise * f.meta.Fs, this.src.get(this.num("seed"), bandKey(f.meta))), meta: a.meta };
    }
    override psd1(b: PsdBand): PsdBand { const a = this.after(b.meta); return addNoise(scalePsd(b, 1 / a.L, a.meta), a.noise); }
}

/** Directional coupler: add one instance for each port that is used (through path, or the coupled sample / monitor port) */
export class Coupler extends FlatLoss {
    static override params: ParamSpec[] = [
        { name: "port", level: "advanced" as const, label: "Output port", type: "enum", default: "through", options: ["through", "coupled"] },
        { name: "couplingDb", level: "basic" as const, label: "Coupling", type: "number", default: 20, unit: "dB", min: 3 },
        { name: "excessDb", level: "advanced" as const, label: "Excess loss", type: "number", default: 0.1, unit: "dB", min: 0 },
        TEMP, SEED,
    ];
    lossDb() {
        const k = fromDb(-this.num("couplingDb"));
        return (this.params.port === "coupled" ? this.num("couplingDb") : -toDb(1 - k)) + this.num("excessDb");
    }
    describe(): Description {
        return { name: "Directional coupler", summary: "Taps off a small fraction of the power for monitoring. The through path loses that power plus its own insertion loss. Directivity (leakage of the reverse wave) is not modeled.",
            equations: ["coupled: L = C + L_excess", "through: L = -10 log10(1 - 10^(-C/10)) + L_excess"] };
    }
}

/** One output of an N-way power divider */
export class Splitter extends FlatLoss {
    static override params: ParamSpec[] = [
        { name: "ways", level: "basic" as const, label: "Ways", type: "int", default: 2, min: 2, max: 64 },
        { name: "excessDb", level: "advanced" as const, label: "Excess loss", type: "number", default: 0.3, unit: "dB", min: 0 },
        TEMP, SEED,
    ];
    lossDb() { return toDb(this.num("ways")) + this.num("excessDb"); }
    describe(): Description {
        return { name: "Splitter", summary: "Divides the power equally between its outputs (one is followed here).", equations: ["L = 10 log10 N + L_excess"] };
    }
}

/** N-way matched power combiner: each input arrives with 1/N of its power (uncorrelated signals) plus excess loss */
export class PowerCombiner extends Block {
    static override minIn = 2;
    static override maxIn = 64;
    static override params: ParamSpec[] = [
        { name: "excessDb", level: "advanced" as const, label: "Excess loss", type: "number", default: 0.3, unit: "dB", min: 0 },
        TEMP, SEED,
    ];
    private src = new NoiseSource();
    reset() { this.src.reset(); }
    private after(m: Meta, temps: number) {
        const Le = fromDb(this.num("excessDb")), added = this.num("physTempK") * (1 - 1 / Le);
        // `temps` is the sum of the input noise temperatures; an unused or absent port is a load at the physical temperature
        return { noise: thermalDensity(m, added), meta: withMeta(m, { noiseTemp: temps + added }) };
    }
    private temps(metas: Meta[], N: number, Le: number) { return metas.reduce((s, m) => s + m.noiseTemp, 0) / (N * Le); }
    process(inputs: Scene[]): Scene {
        const N = inputs.length, Le = fromDb(this.num("excessDb")), g = 1 / Math.sqrt(N * Le);
        const scaled = inputs.flat().map(f => ({ data: f.data.mul(g).astype(f.data.dtype), meta: f.meta }));
        return combine(scaled).map(f => {
            const same = inputs.flat().filter(x => x.meta.fc === f.meta.fc && x.meta.Fs === f.meta.Fs).map(x => x.meta);
            const a = this.after(f.meta, this.temps(same, N, Le));
            return { data: withNoise(f.data, a.noise * f.meta.Fs, this.src.get(this.num("seed"), bandKey(f.meta))), meta: a.meta };
        });
    }
    override psd(inputs: PsdScene[]): PsdScene {
        const N = inputs.length, Le = fromDb(this.num("excessDb"));
        return combinePsd(inputs.flat().map(b => scalePsd(b, 1 / (N * Le)))).map(b => {
            const same = inputs.flat().filter(x => x.meta.fc === b.meta.fc && x.meta.Fs === b.meta.Fs).map(x => x.meta);
            const a = this.after(b.meta, this.temps(same, N, Le));
            return addNoise({ ...b, meta: a.meta }, a.noise);
        });
    }
    describe(): Description {
        return { name: "Power combiner", summary: "Combines several signals onto one line. With uncorrelated signals, each loses 10 log10 N dB in the isolation resistors.", equations: ["y = sum x_i / sqrt(N L_excess)"] };
    }
}

/**
 * Standing-wave ripple between two mismatched ports joined by a length of line (cable, waveguide, rotary joint).
 * Reflections bounce between the ports and interfere with the direct wave, so gain and delay vary periodically with
 * frequency. An isolator in the line attenuates the returning wave.
 */
export class Mismatch extends Stage {
    static override params: ParamSpec[] = [
        { name: "vswr1", level: "basic" as const, label: "VSWR at the source end", type: "number", default: 1.5, min: 1, max: 20, step: 0.05 },
        { name: "vswr2", level: "basic" as const, label: "VSWR at the load end", type: "number", default: 1.5, min: 1, max: 20, step: 0.05 },
        { name: "lengthM", level: "basic" as const, label: "Line length", type: "number", default: 10, unit: "m", min: 0 },
        { name: "velocityFactor", level: "expert" as const, label: "Velocity factor", type: "number", default: 0.84, min: 0.1, max: 1 },
        { name: "lineLossDb", level: "advanced" as const, label: "Line loss (one way)", type: "number", default: 0, unit: "dB", min: 0 },
        { name: "isolationDb", level: "basic" as const, label: "Isolator reverse isolation", type: "number", default: 0, unit: "dB", min: 0 },
        { name: "taps", level: "advanced" as const, label: "FIR taps", type: "int", default: 255, min: 15, max: 4095 },
    ];
    private shaper = new ResponseShaper();
    reset() { this.shaper?.reset(); }
    /** the complex reflection product returned per round trip, magnitude */
    get roundTrip(): number {
        const g = (s: number) => (s - 1) / (s + 1);
        return g(this.num("vswr1")) * g(this.num("vswr2")) * fromDb(-this.num("lineLossDb")) * 10 ** (-this.num("isolationDb") / 20);
    }
    /** [magnitude, phase] of the transmission at frequency f, relative to the matched line */
    transfer(f: number): [number, number] {
        const g = (s: number) => (s - 1) / (s + 1), g1 = g(this.num("vswr1")), g2 = g(this.num("vswr2"));
        const tau = this.num("lengthM") / (C * this.num("velocityFactor")), a = -4 * Math.PI * f * tau, r = this.roundTrip;
        // mismatch loss times 1 / (1 - r e^(-j 4 pi f tau))
        const re = 1 - r * Math.cos(a), im = -r * Math.sin(a);
        const level = Math.sqrt((1 - g1 * g1) * (1 - g2 * g2)) * 10 ** (-this.num("lineLossDb") / 20);
        return [level / Math.hypot(re, im), -Math.atan2(im, re)];
    }
    /** peak-to-peak gain ripple, dB */
    get rippleDb() { const r = this.roundTrip; return 20 * Math.log10((1 + r) / (1 - r)); }
    private version() { return ["vswr1", "vswr2", "lengthM", "velocityFactor", "lineLossDb", "isolationDb"].map(k => this.params[k]).join("|"); }
    process1(f: Frame): Frame | null {
        this.shaper.taps = this.num("taps");
        return this.shaper.apply(f, x => this.transfer(x)[0], 0, this.version(), x => this.transfer(x)[1]);
    }
    override psd1(b: PsdBand): PsdBand | null {
        this.shaper.taps = this.num("taps");
        return this.shaper.applyPsd(b, x => this.transfer(x)[0], 0, this.version(), x => this.transfer(x)[1]);
    }
    describe(): Description {
        return { name: "Mismatch ripple", summary: "Two imperfect matches with line between them make the gain ripple with frequency, faster the longer the line. An isolator absorbs the reflected wave. The noise of the line loss is not added here: use an attenuator or cable for it.",
            equations: ["T(f) = sqrt((1 - |G1|^2)(1 - |G2|^2)) / (1 - G1 G2 L e^(-j 4 pi f l / v))", "ripple = 20 log10((1 + |r|) / (1 - |r|))", "|G| = (VSWR - 1) / (VSWR + 1)"] };
    }
}

/** inner dimensions (a, b) of standard rectangular waveguide, m (EIA WR sizes: a in hundredths of an inch) */
export const WAVEGUIDES: Record<string, [number, number]> = {
    "WR-229": [58.17e-3, 29.083e-3], "WR-137": [34.849e-3, 15.799e-3], "WR-90": [22.86e-3, 10.16e-3],
    "WR-75": [19.05e-3, 9.525e-3], "WR-42": [10.668e-3, 4.318e-3], "WR-28": [7.112e-3, 3.556e-3],
};
const SIGMA: Record<string, number> = { copper: 5.8e7, aluminium: 3.8e7, brass: 1.57e7 };

/**
 * TE10 conductor attenuation of a rectangular waveguide, dB/m, for smooth walls; below cut-off, the evanescent decay.
 * Real guides lose a little more (surface roughness, plating, flanges).
 */
export function waveguideDbPerM(size: string, freqHz: number, material = "copper"): number {
    const dim = WAVEGUIDES[size], sigma = SIGMA[material];
    if (!dim || !sigma) throw new Error(`unknown waveguide '${size}' or material '${material}'`);
    const [a, b] = dim, f = Math.abs(freqHz), fc = C / (2 * a), k = 2 * Math.PI * f / C, kc = Math.PI / a, NP = 8.685889638;
    if (f <= fc) return NP * Math.sqrt(kc * kc - k * k);
    const mu = 4e-7 * Math.PI, Rs = Math.sqrt(Math.PI * f * mu / sigma), beta = Math.sqrt(k * k - kc * kc), eta = mu * C;
    // very close to cut-off the perturbation formula diverges: never exceed the evanescent decay just below it
    return Math.min(NP * kc, NP * Rs * (2 * b * Math.PI ** 2 + a ** 3 * k * k) / (a ** 3 * b * beta * k * eta));
}

/** A run of rectangular waveguide: loss and noise by frequency, cut-off below the TE10 limit, and the transit delay */
export class Waveguide extends Stage {
    static override params: ParamSpec[] = [
        { name: "size", level: "basic" as const, label: "Size", type: "enum", default: "WR-75", options: Object.keys(WAVEGUIDES) },
        { name: "lengthM", level: "basic" as const, label: "Length", type: "number", default: 5, unit: "m", min: 0 },
        { name: "material", level: "advanced" as const, label: "Material", type: "enum", default: "copper", options: Object.keys(SIGMA) },
        TEMP, SEED,
    ];
    private src = new NoiseSource();
    private shaper = new ResponseShaper(127);
    reset() { this.src.reset(); this.shaper.reset(); }
    lossDb(f: number) { return waveguideDbPerM(String(this.params.size), f, String(this.params.material)) * this.num("lengthM"); }
    /** TE10 cut-off frequency, Hz */
    get cutoffHz() { return C / (2 * WAVEGUIDES[String(this.params.size)]![0]); }
    private after(m: Meta) {
        const L = fromDb(this.lossDb(m.fc)), added = this.num("physTempK") * (1 - 1 / L);
        const group = m.fc > this.cutoffHz ? this.num("lengthM") / (C * Math.sqrt(1 - (this.cutoffHz / m.fc) ** 2)) : 0;
        return { noise: thermalDensity(m, added), temp: m.noiseTemp / L + added, delay: m.delay + group };
    }
    private response = (x: number) => 10 ** (-this.lossDb(x) / 20);
    private version() { return ["size", "lengthM", "material"].map(k => this.params[k]).join("|"); }
    process1(f: Frame): Frame | null {
        const s = this.shaper.apply(f, this.response, 1e-6, this.version());
        if (!s) return null;
        const a = this.after(f.meta);
        return { data: withNoise(s.data, a.noise * f.meta.Fs, this.src.get(this.num("seed"), bandKey(f.meta))), meta: withMeta(s.meta, { noiseTemp: a.temp, delay: s.meta.delay + a.delay - f.meta.delay }) };
    }
    override psd1(b: PsdBand): PsdBand | null {
        const s = this.shaper.applyPsd(b, this.response, 1e-6, this.version());
        if (!s) return null;
        const a = this.after(b.meta);
        return addNoise({ ...s, meta: withMeta(s.meta, { noiseTemp: a.temp, delay: s.meta.delay + a.delay - b.meta.delay }) }, a.noise);
    }
    describe(): Description {
        return { name: "Waveguide", summary: "Low-loss rectangular guide. Nothing propagates below the cut-off frequency set by its width.",
            equations: ["f_c = c / 2a", "alpha = Rs (2 b pi^2 + a^3 k^2) / (a^3 b beta k eta)  Np/m"], references: ["Pozar, Microwave Engineering, rectangular waveguide TE10 conductor loss"] };
    }
}

/**
 * Gain that varies across frequency: a linear slope plus sinusoidal ripple, as in LNB and IF amplifier chains or a
 * long IF cable run with equalization errors.
 */
export class GainShape extends Stage {
    static override params: ParamSpec[] = [
        { name: "slopeDbPerGHz", level: "advanced" as const, label: "Slope", type: "number", default: 0, unit: "dB/GHz" },
        { name: "refHz", level: "advanced" as const, label: "Reference frequency (0 dB)", type: "number", default: 1.2e9, unit: "Hz", min: 0 },
        { name: "rippleDb", level: "advanced" as const, label: "Ripple (peak)", type: "number", default: 0, unit: "dB", min: 0 },
        { name: "ripplePeriodHz", level: "advanced" as const, label: "Ripple period", type: "number", default: 50e6, unit: "Hz", min: 1 },
        { name: "taps", level: "advanced" as const, label: "FIR taps", type: "int", default: 127, min: 15, max: 4095 },
    ];
    private shaper = new ResponseShaper();
    reset() { this.shaper?.reset(); }
    gainDb(f: number) {
        return this.num("slopeDbPerGHz") * (f - this.num("refHz")) / 1e9 + this.num("rippleDb") * Math.sin(2 * Math.PI * (f - this.num("refHz")) / this.num("ripplePeriodHz"));
    }
    private version() { return ["slopeDbPerGHz", "refHz", "rippleDb", "ripplePeriodHz"].map(k => this.params[k]).join("|"); }
    process1(f: Frame): Frame | null { this.shaper.taps = this.num("taps"); return this.shaper.apply(f, x => 10 ** (this.gainDb(x) / 20), 0, this.version()); }
    override psd1(b: PsdBand): PsdBand | null { this.shaper.taps = this.num("taps"); return this.shaper.applyPsd(b, x => 10 ** (this.gainDb(x) / 20), 0, this.version()); }
    describe(): Description { return { name: "Gain slope and ripple", summary: "Gain that tilts and ripples across the band (noise is not added).", equations: ["G(f) = s (f - f0) + A sin(2 pi (f - f0) / P)  dB"] }; }
}

/**
 * The receive port of a transmit/receive diplexer (or OMT). Inputs: [antenna, own transmitter]. The antenna signal
 * passes with the insertion loss; the transmitter leaks in, attenuated by the port isolation. Follow it with a
 * TX-reject `BandFilter` to keep the leakage from compressing the LNA.
 */
export class Diplexer extends Block {
    static override minIn = 2;
    static override maxIn = 2;
    static override params: ParamSpec[] = [
        { name: "lossDb", level: "basic" as const, label: "Receive insertion loss", type: "number", default: 0.2, unit: "dB", min: 0 },
        { name: "isolationDb", level: "basic" as const, label: "Transmit to receive isolation", type: "number", default: 40, unit: "dB", min: 0 },
        TEMP, SEED,
    ];
    private src = new NoiseSource();
    reset() { this.src.reset(); }
    /** what the unwanted input is called where it leaks to the output */
    protected leakLabel = "TX leakage";
    private after(m: Meta) {
        const L = fromDb(this.num("lossDb")), added = this.num("physTempK") * (1 - 1 / L);
        return { L, noise: thermalDensity(m, added), meta: withMeta(m, { noiseTemp: m.noiseTemp / L + added }) };
    }
    process([antenna, tx]: Scene[]): Scene {
        const through = antenna!.map(f => {
            const a = this.after(f.meta);
            return { data: withNoise(f.data.mul(1 / Math.sqrt(a.L)).astype(f.data.dtype), a.noise * f.meta.Fs, this.src.get(this.num("seed"), bandKey(f.meta))), meta: a.meta };
        });
        const g = 10 ** (-this.num("isolationDb") / 20);
        return combine([...through, ...tx!.map(f => ({ data: f.data.mul(g).astype(f.data.dtype), meta: withMeta(f.meta, { label: this.leakLabel, noiseTemp: f.meta.noiseTemp * g * g }) }))]);
    }
    override psd([antenna, tx]: PsdScene[]): PsdScene {
        const through = antenna!.map(b => { const a = this.after(b.meta); return addNoise(scalePsd(b, 1 / a.L, a.meta), a.noise); });
        const g = fromDb(-this.num("isolationDb"));
        return combinePsd([...through, ...tx!.map(b => scalePsd(b, g, withMeta(b.meta, { label: this.leakLabel, noiseTemp: b.meta.noiseTemp * g })))]);
    }
    describe(): Description { return { name: "Diplexer", summary: "Shares one feed between transmit and receive. Some transmit power always reaches the receive port.", equations: ["y_rx = x_ant / sqrt(L) + x_tx 10^(-I/20)"] }; }
}

// ---- station parts, built on the above ----------------------------------------------------------------------

/** a spec list with some defaults and labels changed */
const preset = (specs: ParamSpec[], over: Record<string, Partial<ParamSpec>>): ParamSpec[] => specs.map(p => over[p.name] ? { ...p, ...over[p.name] } as ParamSpec : p);

/** Isolator: passes the signal one way with a small loss, and adds the noise of that loss. */
export class Isolator extends FlatLoss {
    static override params: ParamSpec[] = [
        { name: "insertionLossDb", level: "basic" as const, label: "Forward insertion loss", type: "number", default: 0.4, unit: "dB", min: 0 }, TEMP, SEED,
    ];
    lossDb() { return this.num("insertionLossDb"); }
    describe(): Description {
        return { name: "Isolator", summary: "A one-way part that protects the stage before it from reflections. Along the signal path it is a small loss, and the noise of that loss.",
            equations: ["T_out = T_in / L + Tp (1 - 1/L)"] };
    }
}

/** Phase shifter: turns the carrier's phase by a fixed angle, with its insertion loss. */
export class PhaseShifter extends FlatLoss {
    static override params: ParamSpec[] = [
        { name: "phaseDeg", level: "basic" as const, label: "Phase shift", type: "number", default: 0, unit: "deg" },
        { name: "insertionLossDb", level: "basic" as const, label: "Insertion loss", type: "number", default: 1, unit: "dB", min: 0 }, TEMP, SEED,
    ];
    lossDb() { return this.num("insertionLossDb"); }
    override process1(f: Frame): Frame {
        if (!f.data.dtype.complex) throw new Error("PhaseShifter: a phase shift needs an I/Q signal, not a real-valued one");
        const out = super.process1(f), t = this.num("phaseDeg") * Math.PI / 180 * (f.meta.inverted ? -1 : 1), c = Math.cos(t), s = Math.sin(t);
        const y = out.data.copy();
        for (let i = 0; i < y.size; i++) {
            const re = y.data[2 * i]!, im = y.data[2 * i + 1]!;
            y.data[2 * i] = re * c - im * s; y.data[2 * i + 1] = re * s + im * c;
        }
        return { data: y, meta: out.meta };
    }
    describe(): Description {
        return { name: "Phase shifter", summary: "Rotates the phase of the signal by a fixed angle (it does not delay it) and loses a little power doing so.", equations: ["y = x e^(j phi) / sqrt(L)"] };
    }
}

/** Dummy load: absorbs whatever arrives, and gives back only the thermal noise of its temperature. */
export class DummyLoad extends Stage {
    static override params: ParamSpec[] = [
        { name: "tempK", level: "advanced" as const, label: "Temperature", type: "number", default: 290, unit: "K", min: 0 }, SEED,
    ];
    private src = new NoiseSource();
    reset() { this.src.reset(); }
    process1(f: Frame): Frame {
        const T = this.num("tempK"), silent = f.data.mul(0).astype(f.data.dtype);
        return { data: withNoise(silent, thermalDensity(f.meta, T) * f.meta.Fs, this.src.get(this.num("seed"), bandKey(f.meta))), meta: withMeta(f.meta, { noiseTemp: T }) };
    }
    override psd1(b: PsdBand): PsdBand {
        const T = this.num("tempK");
        return addNoise(scalePsd(b, 0, withMeta(b.meta, { noiseTemp: T })), thermalDensity(b.meta, T));
    }
    describe(): Description {
        return { name: "Dummy load", summary: "A matched termination that absorbs all the power and returns only its own thermal noise, kTB. It serves as a noise reference or as a safe load for a transmitter.", equations: ["N = k T B"] };
    }
}

/** Circulator used as a duplexer: the receive port, with the transmitter leaking in at the port isolation. */
export class Circulator extends Diplexer {
    static override params: ParamSpec[] = preset(Diplexer.params, {
        lossDb: { label: "Insertion loss (antenna to receive)", default: 0.3 }, isolationDb: { label: "Isolation (transmit to receive)", default: 20 },
    });
    describe(): Description {
        return { name: "Circulator", summary: "Passes the transmitter to the antenna and the antenna to the receiver. Only about 20 dB of the transmitter's power is kept out of the receive port, so a transmit-reject filter or limiter usually follows.",
            equations: ["rx = antenna / L + tx 10^(-I/10)"] };
    }
}

/** Two-way RF switch: the selected input passes with its loss, the other leaks through at the isolation. */
export class RfSwitch extends Diplexer {
    static override params: ParamSpec[] = [
        { name: "select", level: "basic" as const, label: "Selected input", type: "enum", default: "A", options: ["A", "B"] },
        ...preset(Diplexer.params, { lossDb: { label: "Insertion loss", default: 0.3 }, isolationDb: { label: "Isolation (the input not selected)", default: 60 } }),
    ];
    protected override leakLabel = "switch leakage";
    override process(inputs: Scene[]): Scene { return this.params.select === "B" ? super.process([inputs[1]!, inputs[0]!]) : super.process(inputs); }
    override psd(inputs: PsdScene[]): PsdScene { return this.params.select === "B" ? super.psd([inputs[1]!, inputs[0]!]) : super.psd(inputs); }
    describe(): Description {
        return { name: "RF switch", summary: "Connects one of two inputs to the output. The input not selected still leaks through at the switch's isolation.", equations: ["out = selected / L + other 10^(-I/10)"] };
    }
}
