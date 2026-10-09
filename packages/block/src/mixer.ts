// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Block, Description } from "./block";
import type { Domain, Frame, Scene } from "./meta";
import { withMeta } from "./meta";
import { combine, foldBand, foldMeta, bandKey } from "./scene";
import { PsdBand, PsdScene, emptyBand, addNoise, scalePsd, shiftPsd, combinePsd, psdPower, psdTotal, psdToAcf, acfToPsd, singleCarrier,
    envelopeMoment } from "./psd";
import { Oscillator, OscillatorSpec, oscillatorParams, oscillatorSpec, phaseNoisePsd, errorNow, OscillatorError } from "./oscillator";
import { NoiseSource, thermalDensity } from "./noise";
import * as dsp from "@rsl/dsp";
import type { OscillatorSource } from "./oscillator-blocks";
import { iqImpair, iqImpairPsd } from "./iq";
import { ndarray, dt } from "@rsl/ndarray";

/** one mixing product n*f_in + m*f_LO; dbc is relative to the wanted product at `refRfDbm` of input power */
export interface Spur { m: number; n: number; dbc: number }

/**
 * Illustrative table for a generic double-balanced diode mixer (LO +7 dBm, RF -10 dBm). These values are
 * placeholders: replace them with the datasheet spur chart of the part being modelled.
 */
export const GENERIC_DBM_SPURS: Spur[] = [
    { m: 2, n: 1, dbc: -55 }, { m: -2, n: 1, dbc: -55 },
    { m: 3, n: 1, dbc: -30 }, { m: -3, n: 1, dbc: -30 },
    { m: 1, n: 2, dbc: -50 }, { m: -1, n: 2, dbc: -50 },
    { m: 1, n: 3, dbc: -65 }, { m: -1, n: 3, dbc: -65 },
];

const w = (dbm: number) => 10 ** ((dbm - 30) / 10);

/**
 * Ideal-multiplier mixer with the usual real-world products. For every input band it emits:
 *  - "sum"  at f_in + f_LO and "diff" at f_in - f_LO (both exist; a filter picks one). When f_LO exceeds f_in the
 *    difference is negative: it folds about 0 Hz and the band comes out spectrally inverted.
 *  - "RF leak" (input feedthrough) and one "LO leak" tone at f_LO
 *  - the spur table products n*f_in + m*f_LO, scaled with input level as n dB per dB (n-1 relative to wanted)
 *  - with `sideband` usb/lsb, the unwanted product is reduced by `imageRejectDb` (I/Q or image-reject mixer)
 * The LO is an `Oscillator`, whose error, phase noise and spurs move every product that holds the LO (m times for a
 * spur's m) and the LO leak. The I/Q settings act on the input: imbalance, and a DC offset that lands on the carrier.
 * Products with n >= 2 are generated as |x|^n with phase n*arg(x); their true bandwidth is n times wider than the
 * window, so they are tagged `approx`.
 */
export class Mixer extends Block {
    static override accepts: Domain[] = ["baseband"];
    static override params = [
        { name: "loHz", level: "basic" as const, label: "LO frequency", type: "number" as const, default: 12.8e9, unit: "Hz", min: 0 },
        { name: "conversionLossDb", level: "advanced" as const, label: "Conversion loss", type: "number" as const, default: 7, unit: "dB", min: 0 },
        { name: "sideband", level: "advanced" as const, label: "Sideband", type: "enum" as const, default: "dsb", options: ["dsb", "usb", "lsb"] },
        { name: "imageRejectDb", level: "advanced" as const, label: "Image rejection (usb/lsb)", type: "number" as const, default: 25, unit: "dB", min: 0 },
        { name: "rfLeakDb", level: "expert" as const, label: "RF to IF isolation", type: "number" as const, default: 30, unit: "dB", min: 0 },
        { name: "loLeakDbm", level: "advanced" as const, label: "LO leakage at output", type: "number" as const, default: -35, unit: "dBm" },
        { name: "refRfDbm", level: "expert" as const, label: "Spur table RF level", type: "number" as const, default: -10, unit: "dBm" },
        { name: "spurs", level: "expert" as const, label: "Model spurs", type: "bool" as const, default: true },
        { name: "nfFollowsLoss", level: "expert" as const, label: "Noise figure equals the conversion loss (a passive mixer)", type: "bool" as const, default: true },
        { name: "nfDb", level: "basic" as const, label: "Noise figure (when it does not follow the loss)", type: "number" as const, default: 10, unit: "dB", min: 0 },
        { name: "imageNoise", level: "expert" as const, label: "Noise at the image frequency converts too (nothing filters it out ahead of the mixer)", type: "bool" as const, default: false },
        ...oscillatorParams({ phaseNoise: false }),
        { name: "iqGainDb", level: "advanced" as const, label: "I/Q gain imbalance", type: "number" as const, default: 0, unit: "dB" },
        { name: "iqPhaseDeg", level: "advanced" as const, label: "I/Q phase imbalance", type: "number" as const, default: 0, unit: "deg" },
        { name: "dcDbm", level: "advanced" as const, label: "Input DC offset (-200 = none)", type: "number" as const, default: -200, unit: "dBm", min: -200 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private loSrc = new NoiseSource();
    private noiseSrc = new NoiseSource();
    private loSeed: number | null = null;
    /** an oscillator wired to the LO input: it replaces the built-in one, and its frequency is the LO's */
    oscillatorInput: OscillatorSource | null = null;
    private lo() { return this.oscillatorInput ? this.oscillatorInput.frequencyHz : this.num("loHz"); }
    /** the local oscillator as seen by each window sample rate */
    private oscillators = new Map<number, Oscillator>();
    reset() { this.loSrc?.reset(); this.noiseSrc?.reset(); this.loSeed = null; this.oscillators?.clear(); }
    // (also runs from the base constructor, before the fields exist)
    protected override onParam(name: string) { if (name === "seed") this.reset(); }

    private spec(): OscillatorSpec {
        if (this.oscillatorInput) return this.oscillatorInput.spec(this.lo());
        if (this.loSeed === null) {
            // mixed with a constant of its own, so that no converter set to the same seed shares this oscillator
            const seed = this.num("seed");
            this.loSeed = seed ? (seed ^ 0x4d580000) >>> 0 : this.loSrc.get(0).nextU32();
        }
        return oscillatorSpec(this.params, this.num("loHz"), { seed: this.loSeed });
    }
    /** how far off the LO is now (every sample rate's view has drifted alike) */
    oscillatorError(): OscillatorError { return errorNow(this.spec(), this.oscillators.values().next().value); }
    /** whether the LO differs at all from an ideal one */
    private ideal(s: OscillatorSpec) { return !s.mask && !s.spurs.length && s.ppm === 0 && s.driftPpmPerS === 0; }
    /** the next n samples of LO phase at one sample rate: error, noise and spurs */
    private loPhase(fs: number, n: number, spec: OscillatorSpec): Float64Array {
        let o = this.oscillators.get(fs);
        if (o) o.retune(spec);
        else this.oscillators.set(fs, o = new Oscillator(spec, fs));
        const phi = o.noise(n), error = o.error(n);
        for (let i = 0; i < n; i++) phi[i] = phi[i]! + error[i]!;
        return phi;
    }
    /**
     * The noise the mixer adds to a wanted product, as a temperature at its output: T0 (F - 1) times the conversion gain.
     * A passive mixer's figure is its conversion loss, which makes this what a lossy passive at T0 adds, T0 (1 - 1/L).
     */
    private addedTemp(inputTempK: number): number {
        const g2 = 10 ** (-this.num("conversionLossDb") / 10), F = this.params.nfFollowsLoss ? 1 / g2 : 10 ** (this.num("nfDb") / 10);
        return Math.max(0, 290 * (F - 1) * g2) + this.imageTemp(inputTempK);
    }
    /**
     * The noise that arrives at the image frequency (the mirror of the signal about the LO) lands on the same output as
     * the signal: a double-sideband mixer with nothing ahead of it to filter the image doubles the input noise, which is
     * why its single-sideband noise figure is 3 dB worse than its double-sideband one. An image-reject mixer keeps it down
     * by its image rejection. Only the noise the band already carries is counted (the noise at the image is taken to be the
     * same).
     */
    private imageTemp(inputTempK: number): number {
        if (!this.params.imageNoise) return 0;
        const g2 = 10 ** (-this.num("conversionLossDb") / 10), irr = this.params.sideband === "dsb" ? 1 : 10 ** (-this.num("imageRejectDb") / 10);
        return inputTempK * g2 * irr;
    }
    /** the input DC offset as the I/Q port sees it */
    private dcW() { return this.num("dcDbm") > -200 ? w(this.num("dcDbm")) : 0; }

    constructor(params: Record<string, number | boolean | string> = {}, readonly spurTable: Spur[] = GENERIC_DBM_SPURS) { super(params); }

    process(inputs: Scene[]): Scene {
        const lo = this.lo(), g = 10 ** (-this.num("conversionLossDb") / 20);
        const sb = String(this.params.sideband), irr = 10 ** (-this.num("imageRejectDb") / 20);
        const out: Frame[] = [];
        let first: Frame | undefined;
        const spec = this.spec(), phases = new Map<number, Float64Array>();
        const phaseFor = (fs: number, n: number) => {
            let phi = phases.get(fs);
            if (!phi) phases.set(fs, phi = this.loPhase(fs, n, spec));
            return phi;
        };
        const gainDb = this.num("iqGainDb"), phaseDeg = this.num("iqPhaseDeg"), dc = Math.sqrt(this.dcW());
        /** turns samples by `times` the LO phase */
        const turn = (y: ndarray, phi: Float64Array, times: number) => {
            for (let i = 0; i < y.size; i++) {
                const c = Math.cos(times * phi[i]!), s = Math.sin(times * phi[i]!), re = y.data[2 * i]!, im = y.data[2 * i + 1]!;
                y.data[2 * i] = re * c - im * s; y.data[2 * i + 1] = re * s + im * c;
            }
            return y;
        };
        for (const band of inputs[0]!) {
            this.checkInput(band.meta.domain);
            first ??= band;
            const impaired = gainDb !== 0 || phaseDeg !== 0 || dc > 0;
            const x = impaired ? iqImpair(band.data.astype("cf32"), gainDb, phaseDeg, [dc, 0]) : band.data;
            const n = x.size, c = x.dtype.complex;
            const phi = this.ideal(spec) ? null : phaseFor(band.meta.Fs, n);
            // a fold only relabels a band, so the sense of the LO's phase follows the input's orientation
            const sense = band.meta.inverted ? -1 : 1;
            const re = (i: number) => c ? x.data[2 * i]! : x.data[i]!, im = (i: number) => c ? x.data[2 * i + 1]! : 0;
            const scaled = (k: number) => {
                const y = ndarray._raw(dt.cf32, [...x.shape]);
                for (let i = 0; i < n; i++) { y.data[2 * i] = re(i) * k; y.data[2 * i + 1] = im(i) * k; }
                return y;
            };
            const emit = (data: ndarray, fcOut: number, label: string, tags: Record<string, unknown> = {}, times = 0) => {
                if (phi && times !== 0) turn(data, phi, sense * times);
                // the mixer's own noise is in the wanted products, white, whatever the LO does to them
                const added = label === "sum" || label === "diff" ? this.addedTemp(band.meta.noiseTemp) : 0;
                if (added > 0) {
                    const rng = this.noiseSrc.get(this.num("seed"), `${bandKey(band.meta)}|${label}`);
                    data = data.add(dsp.noise(data.size, thermalDensity(band.meta, added) * band.meta.Fs, rng, "cf64").reshape(...data.shape)).astype("cf32");
                }
                out.push(foldBand({ data, meta: withMeta(band.meta, { fc: fcOut, label, noiseTemp: band.meta.noiseTemp * g * g + added, tags: { ...band.meta.tags, ...tags } }) }));
            };
            const fc = band.meta.fc;
            // wanted products
            emit(scaled(g * (sb === "lsb" ? irr : 1)), fc + lo, "sum", {}, 1);
            emit(scaled(g * (sb === "usb" ? irr : 1)), fc - lo, "diff", {}, -1);
            // RF feedthrough
            emit(scaled(10 ** (-this.num("rfLeakDb") / 20)), fc, "RF leak");
            if (!this.params.spurs) continue;
            const xref = Math.sqrt(w(this.num("refRfDbm")));
            for (const s of this.spurTable) {
                const k = g * 10 ** (s.dbc / 20), y = ndarray._raw(dt.cf32, [...x.shape]);
                for (let i = 0; i < n; i++) {
                    const r = re(i), q = im(i), mag = Math.hypot(r, q);
                    if (mag === 0) continue;
                    const amp = k * mag * (mag / xref) ** (s.n - 1), ph = s.n * Math.atan2(q, r);
                    y.data[2 * i] = amp * Math.cos(ph); y.data[2 * i + 1] = amp * Math.sin(ph);
                }
                const lab = `${s.n}RF${s.m >= 0 ? "+" : "-"}${Math.abs(s.m)}LO`;
                emit(y, s.n * fc + s.m * lo, lab, s.n >= 2 ? { approx: "bandwidth is n times wider than the window" } : {}, s.m);
            }
        }
        if (first) {   // LO leakage: a CW tone at f_LO, in a window like the input's
            const t = ndarray._raw(dt.cf32, [...first.data.shape]);
            const a = Math.sqrt(w(this.num("loLeakDbm")));
            for (let i = 0; i < first.data.size; i++) t.data[2 * i] = a;
            if (!this.ideal(spec)) turn(t, phaseFor(first.meta.Fs, first.data.size), 1);
            out.push(foldBand({ data: t, meta: withMeta(first.meta, { fc: lo, inverted: false, label: "LO leak", carriers: [] }) }));
        }
        return combine(out);
    }

    override psd(inputs: PsdScene[], bins: number): PsdScene {
        const lo = this.lo(), g = 10 ** (-this.num("conversionLossDb") / 20);
        const sb = String(this.params.sideband), irr = 10 ** (-this.num("imageRejectDb") / 20);
        const out: PsdBand[] = [];
        let first: PsdBand | undefined;
        const spec = this.spec(), densities = new Map<number, Float64Array>();
        /** what `times` the LO's phase does to a band whose input has the given orientation */
        const moved = (b: PsdBand, times: number, inverted: boolean): PsdBand => {
            if (this.ideal(spec) || times === 0) return b;
            let y = b;
            if (spec.mask || spec.spurs.length) {
                let d = densities.get(b.meta.Fs);
                if (!d) densities.set(b.meta.Fs, d = new Oscillator(spec, b.meta.Fs).density(bins));
                y = phaseNoisePsd(y, d.map(v => v * times * times));
            }
            const df = times * spec.frequencyHz * spec.ppm * 1e-6 * (inverted ? -1 : 1);
            if (df !== 0) y = shiftPsd(y, df);
            if (spec.driftPpmPerS !== 0) y = { ...y, meta: withMeta(y.meta, { tags: { ...y.meta.tags, approx: "oscillator drift is not shown in a spectrum" } }) };
            return y;
        };
        const gainDb = this.num("iqGainDb"), phaseDeg = this.num("iqPhaseDeg");
        for (const raw of inputs[0]!) {
            this.checkInput(raw.meta.domain);
            first ??= raw;
            const band = iqImpairPsd(raw, gainDb, phaseDeg, this.dcW());
            const m = band.meta, fc = m.fc;
            const copy = (amp: number, fcOut: number, label: string, times: number) => {
                const added = label === "sum" || label === "diff" ? this.addedTemp(m.noiseTemp) : 0;
                const scaled = scalePsd(band, amp * amp, foldMeta(withMeta(m, { fc: fcOut, label, noiseTemp: m.noiseTemp * g * g + added })));
                out.push(moved(added > 0 ? addNoise(scaled, thermalDensity(m, added)) : scaled, times, m.inverted));
            };
            copy(g * (sb === "lsb" ? irr : 1), fc + lo, "sum", 1);
            copy(g * (sb === "usb" ? irr : 1), fc - lo, "diff", -1);
            copy(10 ** (-this.num("rfLeakDb") / 20), fc, "RF leak", 0);
            if (!this.params.spurs) continue;
            const pin = psdPower(band), pref = w(this.num("refRfDbm"));
            for (const s of this.spurTable) {
                const k = g * g * 10 ** (s.dbc / 10), lab = `${s.n}RF${s.m >= 0 ? "+" : "-"}${Math.abs(s.m)}LO`;
                const meta = foldMeta(withMeta(m, { fc: s.n * fc + s.m * lo, label: lab, noiseTemp: m.noiseTemp * g * g,
                    tags: s.n >= 2 ? { ...m.tags, approx: "bandwidth is n times wider than the window" } : { ...m.tags } }));
                if (s.n === 1) { out.push(moved(scalePsd(band, k, meta), s.m, m.inverted)); continue; }
                const spur = emptyBand(meta, bins);
                if (pin > 0) {
                    // |x|^n e^(j n arg x) = x^n: its correlation goes as R^n, its power as E|x|^(2n)
                    let moment: number;
                    const ref = singleCarrier(band);
                    if (ref) moment = envelopeMoment(ref, s.n);
                    else { moment = 1; for (let i = 2; i <= s.n; i++) moment *= i; }
                    const r = psdToAcf(psdTotal(band), m.Fs), rn = r.copy();
                    for (let i = 0; i < bins; i++) {
                        let re = 1, im = 0;
                        const a = r.data[2 * i]! / pin, c = r.data[2 * i + 1]! / pin;
                        for (let j = 0; j < s.n; j++) [re, im] = [re * a - im * c, re * c + im * a];
                        rn.data[2 * i] = re; rn.data[2 * i + 1] = im;
                    }
                    const scale = k * moment * pin ** s.n / pref ** (s.n - 1), shape = acfToPsd(rn, m.Fs);
                    for (let i = 0; i < bins; i++) spur.distortion[i] = shape[i]! * scale;
                }
                out.push(moved(spur, s.m, m.inverted));
            }
        }
        if (first) {
            const meta = foldMeta(withMeta(first.meta, { fc: lo, inverted: false, label: "LO leak", carriers: [] }));
            const tone = emptyBand(meta, bins);
            tone.signal[bins / 2] = w(this.num("loLeakDbm")) * bins / meta.Fs;
            out.push(moved(tone, 1, false));
        }
        return combinePsd(out);
    }

    describe(): Description {
        return {
            name: "Mixer",
            summary: "Multiplies by an LO. Produces sum and difference products (a negative difference folds about 0 Hz and comes out inverted), feedthrough, LO leakage and spurs.",
            equations: ["f_out = n f_in + m f_LO", "f < 0  =>  band reflected to |f| and spectrally inverted (conjugated)", "spur level: (n-1) dB per dB of RF input relative to the wanted product"],
            references: ["Generic double-balanced mixer spur chart (placeholder table, replace with datasheet)"],
        };
    }
}
