// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Block, Description, Frame, Scene, withMeta, foldBand, foldMeta, bandKey, PsdScene, scalePsd, addNoise, shiftPsd,
    StationLike, NO_REFERENCE, emptyBand, PsdBand, Coax, Meta, UnitReference, unitReference, Domain, PhaseNoiseMask, PLL_PHASE_NOISE,
    Oscillator, OscillatorSpec, oscillatorParams, oscillatorSpec, phaseNoisePsd, errorNow, OscillatorError, OscillatorSource } from "@rsl/block";
import { ndarray } from "@rsl/ndarray";
import { K_B, T0, fromDb, NoiseSource, withNoise } from "../core/util";

export { PLL_PHASE_NOISE, DRO_PHASE_NOISE, OCXO_10MHZ, lockedMask, maskLinear, integratedPhaseNoise } from "@rsl/block";
export type { PhaseNoiseMask } from "@rsl/block";

/** the meta without what the cable at the input carried: that ends at the unit */
function bare(m: Meta): Meta { const { coax: _coax, ...tags } = m.tags; return { ...m, tags }; }

/**
 * Frequency converter (BUC, LNB, block down-converter): translates by an LO, keeping only the wanted product
 * (these units contain their own image filters; use `Mixer` to see every product). Models the LO's phase noise
 * (shared by all bands in one window size), a static LO frequency error in ppm, conversion gain and noise figure.
 * Down-conversion with the LO above the input folds about 0 Hz and inverts the spectrum.
 *
 * With an `external` reference the LO takes the phase-noise floor of the 10 MHz and, if a `station` is set, its
 * frequency error. `unconnected` (or a station whose source is off) leaves the LO on its own, `freeRunPpm` away, or
 * mutes the output.
 *
 * The LO is an `Oscillator`: its phase noise follows the mask down to any offset a run is long enough to show. Two
 * converters never share one, whatever their `seed` settings.
 */
export class Converter extends Block {
    static override accepts: Domain[] = ["baseband"];
    static override params = [
        { name: "direction", level: "basic" as const, label: "Direction", type: "enum" as const, default: "up", options: ["up", "down"] },
        { name: "loHz", level: "basic" as const, label: "LO frequency", type: "number" as const, default: 12.8e9, unit: "Hz", min: 0 },
        { name: "gainDb", level: "basic" as const, label: "Conversion gain", type: "number" as const, default: 0, unit: "dB" },
        { name: "nfDb", level: "basic" as const, label: "Noise figure", type: "number" as const, default: 10, unit: "dB", min: 0 },
        ...oscillatorParams({ phaseNoise: true }),
        { name: "imageRejectionDb", level: "advanced" as const, label: "Image rejection (0 = none)", type: "number" as const, default: 0, unit: "dB", min: 0 },
        { name: "wantedSide", level: "expert" as const, label: "Wanted input side of the LO (for image rejection)", type: "enum" as const, default: "above", options: ["above", "below"] },
        { name: "reference", level: "basic" as const, label: "10 MHz reference", type: "enum" as const, default: "internal", options: ["internal", "external", "unconnected", "coax"] },
        { name: "refNoiseDb", level: "expert" as const, label: "External reference noise offset", type: "number" as const, default: 0, unit: "dB" },
        { name: "refLoopHz", level: "expert" as const, label: "Reference loop bandwidth", type: "number" as const, default: 100, unit: "Hz", min: 0.1 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
        { name: "freeRunPpm", level: "advanced" as const, label: "LO error without a reference", type: "number" as const, default: 2, unit: "ppm", min: -100, max: 100 },
        { name: "onLoss", level: "advanced" as const, label: "Without a reference", type: "enum" as const, default: "free-run", options: ["free-run", "mute"] },
        { name: "power", level: "advanced" as const, label: "Power", type: "enum" as const, default: "supply", options: ["supply", "coax"] },
        { name: "supplyMinV", level: "expert" as const, label: "Lowest supply voltage it works at (power from the coax)", type: "number" as const, default: 12, unit: "V", min: 0 },
        { name: "supplyMaxV", level: "expert" as const, label: "Highest supply voltage it works at (damaged above 1.25 times this, or if reversed)", type: "number" as const, default: 20, unit: "V", min: 0 },
        { name: "supplyA", level: "expert" as const, label: "Current it draws (power from the coax)", type: "number" as const, default: 0.3, unit: "A", min: 0 },
        { name: "loHighHz", level: "expert" as const, label: "LO with the 22 kHz tone on, on the coax (0 = unchanged)", type: "number" as const, default: 0, unit: "Hz", min: 0 },
        { name: "damaged", level: "advanced" as const, label: "Damaged (set by the unit; an instructor clears it)", type: "bool" as const, default: false },
        { name: "minLevelDbm", level: "advanced" as const, label: "Lowest 10 MHz level it locks to (a wired reference)", type: "number" as const, default: -5, unit: "dBm" },
    ];
    /** the station's reference, followed when `reference` is not "internal" */
    station?: StationLike;
    private locked: boolean | null = null;
    /** an oscillator wired to the LO input: it replaces the built-in one, and its frequency is the LO's */
    oscillatorInput: OscillatorSource | null = null;
    private lo() { return this.oscillatorInput ? this.oscillatorInput.frequencyHz : this.tone && this.num("loHighHz") > 0 ? this.num("loHighHz") : this.num("loHz"); }

    /** what the cable at the input carries, as last seen */
    private line: Coax | null = null;
    private tone = false;
    /** why the unit has no output because of its power, or null */
    private lineOff: string | null = null;
    /** reads what the input cable carries: the unit's power, its reference and its band switching come from it when set so */
    private useLine(meta: Meta | undefined) {
        this.line = (meta?.tags.coax as Coax | undefined) ?? null;
        this.tone = this.params.power === "coax" && !!this.line?.tone22k;
        this.lineOff = null;
        if (this.params.power === "coax") {
            const v = this.line?.dcV ?? 0, max = this.num("supplyMaxV");
            if (v < 0 || v > max * 1.25) this.params.damaged = true;      // the wrong way round, or far too high: until an instructor clears it
            if (this.params.damaged) this.lineOff = "damaged";
            else if (!this.line || v < this.num("supplyMinV") || v > max) this.lineOff = !this.line || v === 0 ? "no DC on the cable" : `${v.toFixed(1)} V is outside ${this.num("supplyMinV")} to ${max} V`;
            else if (this.line.maxA < this.num("supplyA")) this.lineOff = `the supply gives ${this.line.maxA} A, the unit needs ${this.num("supplyA")} A`;
        } else if (this.params.damaged) this.lineOff = "damaged";
        if (this.params.reference === "coax") this.station = this.line?.ref ? { status: () => this.line!.ref! } : NO_REFERENCE;
    }
    /** how the unit's power stands: a reading for the panel */
    powerText(): string | null { return this.params.power === "coax" || this.params.damaged ? (this.lineOff ? `off: ${this.lineOff}` : "powered from the coax") : null; }
    readings(): Array<[string, string, string]> { const t = this.powerText(); return t ? [["Power", t, "supply"]] : []; }

    private src = new NoiseSource();
    // the oscillator has its own seed: drawing it between the noise samples would depend on the chunk size
    private loSrc = new NoiseSource();
    private loSeed: number | null = null;
    /** the local oscillator as seen by each window sample rate */
    private oscillators = new Map<number, Oscillator>();

    constructor(params: Record<string, number | boolean | string> = {}, readonly mask: PhaseNoiseMask = PLL_PHASE_NOISE) { super(params); }
    reset() { this.src.reset(); this.loSrc.reset(); this.loSeed = null; this.oscillators.clear(); }
    /** conversion gain for an input at `fc`: the wanted one, less the image rejection on the other side of the LO */
    private gainFor(fc: number): number {
        const image = this.params.direction === "down" && (this.params.wantedSide === "above") !== (fc > this.lo());
        return fromDb(this.num("gainDb") - (image ? this.num("imageRejectionDb") : 0));
    }
    // (also runs from the base constructor, before the fields exist)
    protected override onParam(name: string) {
        if (name === "seed") { this.loSeed = null; this.oscillators?.clear(); }
    }
    status(): UnitReference {
        const r = this.statusOfReference();
        return this.lineOff ? { ...r, state: "muted", muted: true } : r;
    }
    private statusOfReference(): UnitReference {
        return unitReference(this.station, { reference: String(this.params.reference) === "coax" ? "external" : String(this.params.reference), freeRunPpm: this.num("freeRunPpm"), onLoss: String(this.params.onLoss), minLevelDbm: this.num("minLevelDbm") });
    }
    /** how far off the LO is now; nothing while the unit is muted */
    oscillatorError(): OscillatorError | null {
        const ref = this.status();
        return ref.muted ? null : errorNow(this.spec(ref), this.oscillators.values().next().value);
    }
    /** the oscillator the settings and the reference make now */
    private spec(ref: UnitReference): OscillatorSpec {
        if (this.oscillatorInput) return this.oscillatorInput.spec(this.lo());
        if (this.loSeed === null) {
            // each direction mixes its own constant into a set seed: going up and coming down are two oscillators
            const seed = this.num("seed"), own = this.params.direction === "up" ? 0x55500000 : 0x444f0000;
            this.loSeed = seed ? (seed ^ own) >>> 0 : this.loSrc.get(0).nextU32();
        }
        return oscillatorSpec(this.params, this.num("loHz"),
            { ref, seed: this.loSeed, refLoopHz: this.num("refLoopHz"), refNoiseDb: this.num("refNoiseDb"), pll: this.mask });
    }
    /** the LO phase-noise mask in force: its own (also while not modeled), or floored by the external reference */
    effectiveMask(): PhaseNoiseMask {
        return oscillatorSpec({ ...this.params, phaseNoise: true }, this.lo(),
            { ref: this.status(), seed: 0, refLoopHz: this.num("refLoopHz"), refNoiseDb: this.num("refNoiseDb"), pll: this.mask }).mask!;
    }
    private oscillator(fs: number, spec: OscillatorSpec): Oscillator {
        let o = this.oscillators.get(fs);
        if (o) o.retune(spec);
        else this.oscillators.set(fs, o = new Oscillator(spec, fs));
        return o;
    }

    /** the LO phase of the last call, for each sample rate */
    private lastPhases = new Map<number, Float64Array>();
    /** the LO itself, `powerW` of it, in a window like that of `like`, an output of the call just made */
    protected loTone(like: Frame, powerW: number): Frame {
        const n = like.data.size, phi = this.lastPhases.get(like.meta.Fs)!, a = Math.sqrt(powerW);
        const data = new ndarray(n, { dtype: "cf32" });
        for (let i = 0; i < n; i++) { data.data[2 * i] = a * Math.cos(phi[i]!); data.data[2 * i + 1] = a * Math.sin(phi[i]!); }
        return foldBand({ data, meta: this.loMeta(like.meta) });
    }
    /** `loTone` as a power spectrum */
    protected loToneSpectrum(like: Meta, bins: number, powerW: number): PsdBand {
        const spec = this.spec(this.status()), meta = foldMeta(this.loMeta(like));
        let tone = emptyBand(meta, bins);
        tone.signal[bins / 2] = powerW * bins / meta.Fs;
        if (spec.mask || spec.spurs.length) tone = phaseNoisePsd(tone, this.density(meta.Fs, bins, spec));
        return spec.ppm !== 0 ? shiftPsd(tone, this.lo() * spec.ppm * 1e-6) : tone;
    }
    private loMeta(like: Meta): Meta { return withMeta(like, { fc: this.lo(), inverted: false, label: "LO leak", carriers: [], noiseTemp: 0, tags: {} }); }

    process(inputs: Scene[]): Scene {
        this.useLine(inputs[0]?.[0]?.meta);
        const up = this.params.direction === "up", dir = up ? 1 : -1, lo = this.lo();
        const ref = this.status(), spec = this.spec(ref), Te = T0 * (fromDb(this.num("nfDb")) - 1);
        /** this call's LO phase (error, noise and spurs) for each sample rate, shared by its bands */
        const phases = this.lastPhases = new Map<number, Float64Array>();
        const out: Frame[] = [];
        for (const band of inputs[0]!) {
            const m = bare(band.meta), n = band.data.size;
            this.checkInput(m.domain);
            const fcSigned = m.fc + dir * lo;
            let phi = phases.get(m.Fs);
            if (!phi) {
                const o = this.oscillator(m.Fs, spec), error = o.error(n);
                phi = o.noise(n);
                for (let i = 0; i < n; i++) phi[i] = phi[i]! + error[i]!;
                phases.set(m.Fs, phi);
            }
            let data: ndarray = band.data.astype("cf64");
            // a fold only relabels the band (the samples are not conjugated), so the sign follows the input's orientation
            const s = dir * (m.inverted ? -1 : 1);
            if (spec.ppm !== 0 || spec.driftPpmPerS !== 0 || spec.mask || spec.spurs.length) {
                const y = data.copy();
                for (let i = 0; i < n; i++) {
                    const c = Math.cos(s * phi[i]!), sn = Math.sin(s * phi[i]!), re = y.data[2 * i]!, im = y.data[2 * i + 1]!;
                    y.data[2 * i] = re * c - im * sn; y.data[2 * i + 1] = re * sn + im * c;
                }
                data = y;
            }
            const folded_ = foldBand({ data, meta: withMeta(m, { fc: fcSigned }) });
            const G = this.gainFor(m.fc), noise = K_B * Te * G * m.Fs;
            const y = withNoise(folded_.data.mul(Math.sqrt(G)).astype("cf32"), noise, this.src.get(this.num("seed"), bandKey(m)));
            // a muted unit has its output stage off: no signal and no noise
            out.push({ data: ref.muted ? y.mul(0) : y, meta: withMeta(folded_.meta, { noiseTemp: ref.muted ? 0 : G * (m.noiseTemp + Te) }) });
        }
        return out;
    }

    private densities = new Map<string, Float64Array>();
    private density(fs: number, bins: number, spec: OscillatorSpec): Float64Array {
        const key = `${fs}|${bins}|${spec.mask?.join(";")}|${spec.spurs.map(s => `${s.offsetHz},${s.dbc}`)}`;
        let d = this.densities.get(key);
        if (!d) {
            if (this.densities.size >= 64) this.densities.clear();
            this.densities.set(key, d = new Oscillator(spec, fs).density(bins));
        }
        return d;
    }

    override psd(inputs: PsdScene[], bins: number): PsdScene {
        this.useLine(inputs[0]?.[0]?.meta);
        const up = this.params.direction === "up", dir = up ? 1 : -1, lo = this.lo();
        const ref = this.status(), spec = this.spec(ref), eps = spec.ppm * 1e-6;
        const Te = T0 * (fromDb(this.num("nfDb")) - 1);
        return inputs[0]!.map(band => {
            this.checkInput(band.meta.domain);
            const m = bare(band.meta), G = this.gainFor(m.fc), fcSigned = m.fc + dir * lo, folded = fcSigned + m.Fs / 2 <= 0;
            let fm = foldMeta(withMeta(m, { fc: fcSigned }));
            if (spec.driftPpmPerS !== 0) fm = withMeta(fm, { tags: { ...fm.tags, approx: "oscillator drift is not shown in a spectrum" } });
            let x = band;
            if (spec.mask || spec.spurs.length) x = phaseNoisePsd(band, this.density(m.Fs, bins, spec));
            if (eps !== 0) x = shiftPsd(x, dir * lo * eps * (folded ? -1 : 1) * (fm.inverted ? -1 : 1));
            const meta = withMeta(fm, { noiseTemp: G * (m.noiseTemp + Te) });
            if (ref.muted) return scalePsd(x, 0, withMeta(fm, { noiseTemp: 0 }));
            return addNoise(scalePsd(x, G, meta), K_B * Te * G);
        });
    }

    describe(): Description {
        return {
            name: up_name(this),
            summary: "Translates by an LO. Adds LO phase noise, a static frequency error, conversion gain and noise. LO above the input folds about 0 Hz and inverts the spectrum.",
            equations: ["f_out = f_in +/- f_LO(1 + ppm 1e-6)", "S_phi(f) = 2 L(f)  [rad^2/Hz]", "sigma_phi^2 = 2 integral L(f) df"],
            references: ["The default phase-noise mask is a typical synthesizer, not a particular part"],
        };
    }
}
const up_name = (c: Converter) => (c.params.direction === "up" ? "Up-converter (BUC)" : "Down-converter (LNB/BDC)");
