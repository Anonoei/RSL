// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Block, Stage, Description, Frame, Scene, withMeta, bandKey, ResponseShaper,
    PsdBand, PsdScene, mapPsd, scalePsd, addNoise, shiftPsd, mirrorPsd, psdPower, firPower, singleCarrier, envelopeMoment, psdTotal, binFreq, combinedSources, iqImpair, iqImpairPsd, oscillatorParams, Oscillator, phaseNoisePsd, OscillatorError, OscillatorSource, StationLike, uniqueSeed } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import { dbmToW, NoiseSource } from "../core/util";
import { clipIq, clipReal } from "./clipping";
import { sampleClocks, clockedPsd, mixerOscillators, rotate } from "./sample-clock";
import { FLAW_PARAMS, ADC_FLAW_PARAMS, DAC_FLAW_PARAMS, Quantizer, flawsOf, isPlain, convertPsd, noted, lowLevel, channelMismatch, interleavePsd, rangedPsd } from "./converter-model";

/**
 * Clock jitter on a spectrum: the share w = 1 - exp(-(2 pi sigma f_rms)^2) of the power leaves the signal and is spread
 * white over the window. `at` gives the frequency the jitter acts on for a baseband frequency.
 */
function jittered(b: PsdBand, sigma: number, at: (f: number) => number): PsdBand {
    if (!(sigma > 0)) return b;
    const n = b.signal.length, total = psdTotal(b);
    let s = 0, sf = 0;
    for (let k = 0; k < n; k++) { s += total[k]!; sf += total[k]! * at(binFreq(b, k)) ** 2; }
    if (!(s > 0)) return b;
    const w = 1 - Math.exp(-((2 * Math.PI * sigma) ** 2) * sf / s);
    return addNoise(scalePsd(b, 1 - w), w * psdPower(b) / b.meta.Fs);
}

const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

/** uniform mid-rise quantizer with `bits` bits spanning +/-fs, clipping outside */
function quantize(v: number, bits: number, fs: number): number {
    const levels = 2 ** bits, step = 2 * fs / levels, half = levels / 2;
    const code = Math.max(-half, Math.min(half - 1, Math.floor(v / step)));
    return (code + 0.5) * step;
}

/** the taps that flatten a zero-order hold's droop (1 / sinc), for a stream at any sample rate */
const inverseSincTaps = (() => {
    let taps: Float64Array | undefined;
    return () => {
        if (!taps) {
            const h = dsp.firFromResponse(63, fn => 1 / Math.max(Math.abs(sinc(fn)), 0.25));
            taps = new Float64Array(63);
            for (let i = 0; i < 63; i++) taps[i] = h.data[2 * i]!;
        }
        return taps;
    };
})();
/** the output pulse of a mix-mode DAC (+1 for half a period, -1 for the other half) against a plain hold's, at u = f / Fs */
const mixShape = (u: number) => (u === 0 ? 0 : Math.abs(Math.sin(Math.PI * u / 2) ** 2 / (Math.PI * u / 2)));

/**
 * Digital-to-analog converter running at the band's sample rate: a pair of converters for a complex (I/Q) signal, or
 * a single one for a real IF signal (`Duc` output), whose `fullScaleDbm` is then the power of a full-scale sine.
 *  - `fullScaleDbm`: power of a full-scale complex tone; each rail clips at +/-sqrt(P_fs)
 *  - quantization to `bits`, DC offsets, gain/phase imbalance between I and Q
 *  - clock jitter: a timing error shifts each output sample along the output's slope (one clock for both rails), so it
 *    grows with the frequency the converter puts out: the baseband frequency of an I/Q signal, the IF of a real one
 *  - zero-order-hold: sinc droop across the band and (`images` > 0) images centered at fc + k Fs, k = +/-1..images
 * Droop and images are referred to the window center (the model of an I/Q DAC whose output is at baseband).
 */
export class Dac extends Stage {
    static override params = [
        { name: "bits", level: "basic" as const, label: "Resolution", type: "int" as const, default: 12, unit: "bits", min: 1, max: 24 },
        { name: "fullScaleDbm", level: "basic" as const, label: "Full-scale tone power", type: "number" as const, default: 0, unit: "dBm" },
        { name: "dcOffsetIPct", level: "advanced" as const, label: "DC offset I", type: "number" as const, default: 0, unit: "% FS" },
        { name: "dcOffsetQPct", level: "advanced" as const, label: "DC offset Q", type: "number" as const, default: 0, unit: "% FS" },
        { name: "gainImbalanceDb", level: "advanced" as const, label: "I/Q gain imbalance", type: "number" as const, default: 0, unit: "dB" },
        { name: "phaseImbalanceDeg", level: "advanced" as const, label: "I/Q phase imbalance", type: "number" as const, default: 0, unit: "deg" },
        { name: "jitterPs", level: "advanced" as const, label: "Clock jitter (rms)", type: "number" as const, default: 0, unit: "ps", min: 0 },
        { name: "zoh", level: "advanced" as const, label: "Zero-order-hold droop", type: "bool" as const, default: true },
        { name: "images", level: "advanced" as const, label: "Images each side", type: "int" as const, default: 1, min: 0, max: 4 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
        ...oscillatorParams({ phaseNoise: false }),
        ...FLAW_PARAMS, ...DAC_FLAW_PARAMS,
    ];
    /** the sample clock: a fast one puts its samples out early */
    private clocks = sampleClocks(0x4441, 1);
    /** the quantizers, a pair (I, Q) for each band, made when first needed */
    private quantizers = new Map<string, Quantizer[]>();
    private uid = uniqueSeed();
    private equalizers = new Map<string, dsp.FIR>();
    protected override onParam(name: string) {
        if (name === "seed") this.clocks?.reset();
        // what the quantizers hold (levels, loops, dither streams) follows these settings
        if (name !== "jitterPs" && !/^(dcOffset|gainImbalance|phaseImbalance|zoh|images|ppm|driftPpmPerS|phaseNoise|loType|spur)/.test(name)) { this.quantizers?.clear(); this.equalizers?.clear(); }
    }
    private seed() { return this.num("seed") || this.uid; }
    private rail(key: string, index: number, fullScale: number): Quantizer {
        let r = this.quantizers.get(key);
        if (!r) this.quantizers.set(key, r = []);
        return r[index] ??= new Quantizer(flawsOf(this.params), fullScale, this.seed() ^ Math.imul(index + 1, 0x51));
    }
    /** a stream through the inverse-sinc equalizer, if there is one; its delay is half the filter's length */
    private equalized(x: ndarray, key: string): ndarray {
        if (!this.params.inverseSinc) return x;
        let fir = this.equalizers.get(key);
        if (!fir) this.equalizers.set(key, fir = new dsp.FIR(inverseSincTaps()));
        return fir.process(x);
    }
    /** an oscillator wired to the oscillator input replaces the built-in one */
    get oscillatorInput(): OscillatorSource | null { return this.clocks.external; }
    set oscillatorInput(s: OscillatorSource | null) { this.clocks.external = s; }
    /** the 10 MHz reference the sample clock locks to, when one is wired */
    set station(s: StationLike | undefined) { this.clocks.station = s ?? null; }
    /** how far off the sample clock is now, in Hz at the sample rate; nothing before samples have come */
    oscillatorError(): OscillatorError | null { return this.clocks.errorNow(this.params); }
    /** the samples as the clock reads them, and the timing error of each from its noise, s */
    private clocked(f: Frame): { f: Frame; noise: Float64Array | null } {
        const m = f.meta, clock = this.clocks.get(bandKey(m), m.Fs, this.clocks.spec(this.params, m.Fs));
        if (!clock) return { f, noise: null };
        const pos = clock.made, data = clock.read([["", f.data]]).data[0]!;
        return { f: { data, meta: withMeta(m, { pos }) }, noise: clock.jitter(data.size) };
    }
    private src = new NoiseSource();
    private shaper = new ResponseShaper(63);
    private realFir: dsp.FIR | null = null;
    private realKey = 0;
    /** the last output sample of each band, for the slope across chunks */
    private last = new Map<string, [number, number]>();
    reset() { this.src.reset(); this.shaper.reset(); this.realFir = null; this.last.clear(); this.clocks.reset(); this.quantizers.clear(); this.equalizers.clear(); }

    /** one DAC fed with a real IF signal; the images appear as separate bands at multiples of Fs */
    private processReal(input: Frame): Frame[] {
        const { f, noise } = this.clocked(input);
        const m = f.meta, n = f.data.size, bits = this.num("bits"), A = Math.sqrt(2 * dbmToW(this.num("fullScaleDbm")));
        const key = bandKey(m), jit = this.num("jitterPs") * 1e-12, rng = this.src.get(this.num("seed"), key);
        const dc = A * this.num("dcOffsetIPct") / 100, plain = isPlain(flawsOf(this.params)), rail = plain ? null : this.rail(key, 0, A);
        const x = this.equalized(f.data, key);
        let prev = this.last.get(key)?.[0];
        const y = ndarray._raw(dt.f32, [n]);
        // a timing error shifts the sample along the local slope
        for (let i = 0; i < n; i++) {
            const q = rail ? rail.convert(x.data[i]!) : quantize(x.data[i]!, bits, A), slope = (q - (prev ?? q)) * m.Fs;
            prev = q;
            y.data[i] = q + dc + (jit > 0 ? slope * jit * rng.normal() : 0) + (noise ? slope * noise[i]! : 0);
        }
        if (prev !== undefined) this.last.set(key, [prev, 0]);
        const eqDelay = this.params.inverseSinc ? 31 / m.Fs : 0, mix = this.params.mode === "mix";
        if (!this.params.zoh) return [{ data: y, meta: withMeta(m, { delay: m.delay + eqDelay }) }];
        // a mix-mode DAC's output pulse has no response at DC and peaks in the second Nyquist zone
        const droop = (f: number) => (mix ? mixShape(f / m.Fs) : Math.abs(sinc(f / m.Fs)));
        if (!this.realFir || this.realKey !== m.Fs + (mix ? 0.5 : 0)) {
            const h = dsp.firFromResponse(63, fn => droop(fn * m.Fs)), taps = new Float64Array(63);
            for (let i = 0; i < 63; i++) taps[i] = h.data[2 * i]!;
            this.realFir = new dsp.FIR(taps); this.realKey = m.Fs + (mix ? 0.5 : 0);
        }
        const out: Frame[] = [{ data: this.realFir.process(y), meta: withMeta(m, { delay: m.delay + 31 / m.Fs + eqDelay }) }];
        for (let k = 1; k <= this.num("images"); k++) {
            const band: Frame = { data: y.astype("cf32"), meta: withMeta(m, { fc: k * m.Fs, label: `image +${k}`, domain: "baseband", tags: { ...m.tags, dacImage: true } }) };
            const shaped = this.shaper.apply(band, droop, 1e-4, mix ? "zoh-real-mix" : "zoh-real");
            if (shaped) out.push({ data: shaped.data.astype("cf32"), meta: shaped.meta });
        }
        return out;
    }

    process1(input: Frame): Frame[] {
        if (input.meta.domain === "real-if") return this.processReal(input);
        const { f, noise } = this.clocked(input);
        const m = f.meta, n = f.data.size, bits = this.num("bits"), A = Math.sqrt(dbmToW(this.num("fullScaleDbm")));
        if (this.params.mode === "mix") throw new Error("DAC: mix-mode output needs a real IF signal (follow a digital up-converter)");
        const dcI = A * this.num("dcOffsetIPct") / 100, dcQ = A * this.num("dcOffsetQPct") / 100;
        const key = bandKey(m), jit = this.num("jitterPs") * 1e-12, rng = this.src.get(this.num("seed"), key);
        const x = this.equalized(f.data.dtype.complex ? f.data : f.data.astype("cf32"), key);
        const plain = isPlain(flawsOf(this.params)), qi = plain ? null : this.rail(key, 0, A), qq = plain ? null : this.rail(key, 1, A);
        let prev = this.last.get(key);
        const y = ndarray._raw(dt.cf32, [...x.shape]);
        for (let i = 0; i < n; i++) {
            let re = qi ? qi.convert(x.data[2 * i]!) : quantize(x.data[2 * i]!, bits, A), im = qq ? qq.convert(x.data[2 * i + 1]!) : quantize(x.data[2 * i + 1]!, bits, A);
            const was: [number, number] = prev ?? [re, im];
            prev = [re, im];
            if (jit > 0 || noise) {
                // a timing error moves each sample along the output's slope
                const e = m.Fs * ((jit > 0 ? jit * rng.normal() : 0) + (noise ? noise[i]! : 0));
                re += (re - was[0]) * e; im += (im - was[1]) * e;
            }
            y.data[2 * i] = re; y.data[2 * i + 1] = im;
        }
        if (prev) this.last.set(key, prev);
        const out2 = iqImpair(y, this.num("gainImbalanceDb"), this.num("phaseImbalanceDeg"), [dcI, dcQ]);
        const base: Frame = { data: out2, meta: withMeta(m, this.params.inverseSinc ? { delay: m.delay + 31 / m.Fs } : {}) };
        const zoh = this.params.zoh as boolean, images = this.num("images");
        const response = (fAbs: number) => Math.abs(sinc(((m.inverted ? m.fc - fAbs : fAbs - m.fc)) / m.Fs));
        const out: Frame[] = [];
        for (let k = -images; k <= images; k++) {
            const band: Frame = { data: out2, meta: withMeta(m, { fc: m.fc + k * m.Fs, label: k === 0 ? m.label! : `image ${k > 0 ? "+" : ""}${k}`, delay: base.meta.delay }) };
            if (k === 0 && !zoh) { out.push(base); continue; }
            if (k !== 0 && !zoh) continue;                                  // images only exist with a zero-order hold
            if (m.label === undefined && k === 0) delete (band.meta as { label?: string }).label;
            const shaped = this.shaper.apply(band, response, 1e-4, "zoh");
            if (shaped) out.push({ data: shaped.data.astype("cf32"), meta: shaped.meta });
        }
        return out;
    }
    override psd1(b: PsdBand): PsdBand[] {
        if (b.meta.domain === "real-if") return this.psdReal(b);
        if (this.params.mode === "mix") throw new Error("DAC: mix-mode output needs a real IF signal (follow a digital up-converter)");
        const flaws = flawsOf(this.params), plain = isPlain(flawsOf(this.params));
        // the equalizer comes first, in the digital part
        const eq = this.params.inverseSinc ? scalePsd(b, firPower(inverseSincTaps(), null, b.signal.length), withMeta(b.meta, { delay: b.meta.delay + 31 / b.meta.Fs })) : b;
        const m = eq.meta, n = eq.signal.length, A2 = dbmToW(this.num("fullScaleDbm")), step = 2 * Math.sqrt(A2) / 2 ** this.num("bits");
        // the imbalance acts on the clipped waveform, ahead of jitter and quantization noise; the offset comes after
        let x = iqImpairPsd(clipIq(eq, Math.sqrt(A2)), this.num("gainImbalanceDb"), this.num("phaseImbalanceDeg"), 0);
        x = clockedPsd(jittered(x, this.num("jitterPs") * 1e-12, f => f), this.clocks.spec(this.params, m.Fs), m.Fs, f => f);
        const geometry = { fullScale: Math.sqrt(A2), fs: m.Fs, rails: 2, record: singleCarrier(eq) ? eq.shaped ?? eq.reference : undefined };
        x = plain ? noted(addNoise(x, 2 * step * step / 12 / m.Fs), lowLevel(b, flaws, geometry)) : convertPsd(x, flaws, geometry, this.seed());
        const dc2 = A2 * ((this.num("dcOffsetIPct") / 100) ** 2 + (this.num("dcOffsetQPct") / 100) ** 2);
        x = iqImpairPsd(x, 0, 0, dc2);
        const zoh = this.params.zoh as boolean, images = this.num("images");
        const response = (fAbs: number) => Math.abs(sinc(((m.inverted ? m.fc - fAbs : fAbs - m.fc)) / m.Fs));
        const out: PsdBand[] = [];
        for (let k = -images; k <= images; k++) {
            if (!zoh) { if (k === 0) out.push(x); continue; }
            const meta = withMeta(m, { fc: m.fc + k * m.Fs, label: k === 0 ? m.label! : `image ${k > 0 ? "+" : ""}${k}` });
            if (m.label === undefined && k === 0) delete (meta as { label?: string }).label;
            const shaped = this.shaper.applyPsd({ ...x, meta }, response, 1e-4, "zoh");
            if (shaped) out.push(shaped);
        }
        return out;
    }
    private psdReal(b: PsdBand): PsdBand[] {
        const flaws = flawsOf(this.params), plain = isPlain(flaws);
        const eq = this.params.inverseSinc ? scalePsd(b, firPower(inverseSincTaps(), null, b.signal.length), withMeta(b.meta, { delay: b.meta.delay + 31 / b.meta.Fs })) : b;
        const m = eq.meta, A2 = 2 * dbmToW(this.num("fullScaleDbm")), step = 2 * Math.sqrt(A2) / 2 ** this.num("bits");
        const record = singleCarrier(eq) ? eq.shaped ?? eq.reference : undefined;
        let x = jittered(clipReal(eq, Math.sqrt(A2), record), this.num("jitterPs") * 1e-12, f => f);
        x = clockedPsd(x, this.clocks.spec(this.params, m.Fs), m.Fs, f => f);
        const geometry = { fullScale: Math.sqrt(A2), fs: m.Fs, rails: 1, record };
        x = plain ? noted(addNoise(x, step * step / 12 / m.Fs), lowLevel(b, flaws, geometry)) : convertPsd(x, flaws, geometry, this.seed());
        const dc2 = A2 * (this.num("dcOffsetIPct") / 100) ** 2;
        if (dc2 > 0) { x = { ...x, distortion: x.distortion.slice() }; const n = x.signal.length; x.distortion[n / 2] = x.distortion[n / 2]! + dc2 * n / m.Fs; }
        if (!this.params.zoh) return [x];
        const mix = this.params.mode === "mix", droop = (f: number) => (mix ? mixShape(f / m.Fs) : Math.abs(sinc(f / m.Fs)));
        const h = dsp.firFromResponse(63, fn => droop(fn * m.Fs)), re = new Float64Array(63);
        for (let i = 0; i < 63; i++) re[i] = h.data[2 * i]!;
        const out: PsdBand[] = [scalePsd(x, firPower(re, null, x.signal.length), withMeta(m, { delay: m.delay + 31 / m.Fs }))];
        for (let k = 1; k <= this.num("images"); k++) {
            const meta = withMeta(m, { fc: k * m.Fs, label: `image +${k}`, domain: "baseband", tags: { ...m.tags, dacImage: true } });
            const shaped = this.shaper.applyPsd({ ...x, meta }, droop, 1e-4, mix ? "zoh-real-mix" : "zoh-real");
            if (shaped) out.push(shaped);
        }
        return out;
    }
    describe(): Description {
        return {
            name: "DAC",
            summary: "Quantizes and clips an I/Q signal, adds DC offset, I/Q imbalance and jitter, and applies the zero-order-hold response with its images.",
            equations: ["SQNR = 6.02 N + 1.76 dB (full-scale tone)", "y = mu x + nu x*;  IRR = (1 + 2g cos p + g^2) / (1 - 2g cos p + g^2)", "H_zoh(f) = sinc(f / Fs);  image k scaled by sinc(f/Fs + k)", "SNR_jitter = -20 log10(2 pi f sigma_t)"],
        };
    }
}

/**
 * Analog-to-digital converter sampling the whole scene as one real signal at `sampleRateHz`.
 * Every band must already be sampled at that rate (resample first). Each band's real passband waveform
 * sqrt(2) Re{x e^{j 2 pi fc t}} is formed and the bands are added, so anything above Nyquist aliases
 * (folds about multiples of fs/2, mirrored in odd zones) and overlapping bands add up, as in hardware.
 * Output is one real-valued band (domain "real-if"); use `Ddc` to bring a signal back to I/Q.
 */
export class Adc extends Block {
    static override params = [
        { name: "sampleRateHz", level: "basic" as const, label: "Sample rate", type: "number" as const, default: 1e9, unit: "Hz", min: 1 },
        { name: "bits", level: "basic" as const, label: "Resolution", type: "int" as const, default: 12, unit: "bits", min: 1, max: 24 },
        { name: "fullScaleDbm", level: "basic" as const, label: "Full-scale sine power", type: "number" as const, default: 0, unit: "dBm" },
        { name: "jitterPs", level: "advanced" as const, label: "Aperture jitter (rms)", type: "number" as const, default: 0, unit: "ps", min: 0 },
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
        ...oscillatorParams({ phaseNoise: false }),
        ...FLAW_PARAMS, ...ADC_FLAW_PARAMS,
    ];
    private src = new NoiseSource();
    /** the sampling clock: a fast one takes its samples closer together */
    private clocks = sampleClocks(0x4144, -1);
    private ncos = new Map<string, dsp.NCO>();
    private last = new Map<string, [number, number]>();
    private quantizer: Quantizer | null = null;
    private uid = uniqueSeed();
    /** samples converted so far (the interleaved channel is its remainder), the sample before, and the gain range state */
    private index = 0;
    private before = 0;
    private range = { steps: 0, calm: 0 };
    reset() { this.src.reset(); this.ncos.clear(); this.last.clear(); this.clocks?.reset(); this.quantizer = null; this.index = 0; this.before = 0; this.range = { steps: 0, calm: 0 }; }
    protected override onParam(name: string) {
        if (name === "seed") this.clocks?.reset();
        if (name !== "jitterPs" && !/^(ppm|driftPpmPerS|phaseNoise|loType|spur)/.test(name)) { this.quantizer = null; if (this.range) this.range = { steps: 0, calm: 0 }; }
    }
    private seed() { return this.num("seed") || this.uid; }
    /** an oscillator wired to the oscillator input replaces the built-in one */
    get oscillatorInput(): OscillatorSource | null { return this.clocks.external; }
    set oscillatorInput(s: OscillatorSource | null) { this.clocks.external = s; }
    /** the 10 MHz reference the sample clock locks to, when one is wired */
    set station(s: StationLike | undefined) { this.clocks.station = s ?? null; }
    /** how far off the sample clock is now, in Hz at the sample rate */
    oscillatorError(): OscillatorError | null { return this.clocks.errorNow(this.params, this.num("sampleRateHz")); }

    process(inputs: Scene[]): Scene {
        const fs = this.num("sampleRateHz"), bits = this.num("bits"), jit = this.num("jitterPs") * 1e-12;
        const A = Math.sqrt(2 * dbmToW(this.num("fullScaleDbm"))), rng = this.src.get(this.num("seed"));
        let sum = new Float64Array(0);
        // one sampling clock: every band sees the same timing error at the same instant
        let timing: Float64Array | undefined;
        const spec = this.clocks.spec(this.params, fs);
        let pos: number | undefined;
        let first: Frame | undefined;
        const carriers: NonNullable<Frame["meta"]["carriers"]> = [];
        const bands = inputs[0]!;
        for (const f of bands) {
            if (Math.abs(f.meta.Fs - fs) > 1e-6 * fs) throw new Error(`ADC: band at Fs=${f.meta.Fs} does not match the sample rate ${fs}; resample first`);
        }
        // the clock reads all the bands at the same instants
        let reads = bands.map(f => f.data), moved: Float64Array | null = null, noise: Float64Array | null = null;
        const clock = bands.length ? this.clocks.get("adc", fs, spec) : undefined;
        if (clock) {
            pos = clock.made;
            ({ data: reads, moved } = clock.read(bands.map(f => [bandKey(f.meta), f.data.astype("cf64")])));
            noise = clock.jitter(moved.length);
        }
        for (const [at, f] of bands.entries()) {
            const m = f.meta;
            first ??= f;
            const fcm = m.fc - fs * Math.floor(m.fc / fs);
            let nco = this.ncos.get(bandKey(m));
            if (!nco) { nco = new dsp.NCO(); this.ncos.set(bandKey(m), nco); }
            const key = bandKey(m), x = reads[at]!, count = x.size;
            if (sum.length !== count && sum.length) throw new Error("ADC: bands of different length");
            if (!sum.length) sum = new Float64Array(count);
            if (jit > 0) timing ??= Float64Array.from({ length: count }, () => jit * rng.normal());
            const carrier = nco.generate(count, fcm, fs, "cf64");
            let prev = this.last.get(key);
            for (let i = 0; i < count; i++) {
                let re = x.data[2 * i]!, im = m.inverted ? -x.data[2 * i + 1]! : x.data[2 * i + 1]!;
                let cr = carrier.data[2 * i]!, ci = carrier.data[2 * i + 1]!;
                const was: [number, number] = prev ?? [re, im];
                prev = [re, im];
                if (timing || clock) {
                    // sampling late by t turns the carrier by 2 pi fc t and moves the envelope along its slope (the
                    // clock's own error has already moved the envelope, in reading it)
                    const t = (timing ? timing[i]! : 0) + (noise ? noise[i]! : 0);
                    const a = 2 * Math.PI * m.fc * (t + (moved ? moved[i]! : 0)), c = Math.cos(a), s = Math.sin(a);
                    [cr, ci] = [cr * c - ci * s, cr * s + ci * c];
                    re += (re - was[0]) * m.Fs * t; im += (im - was[1]) * m.Fs * t;
                }
                sum[i] = sum[i]! + Math.SQRT2 * (re * cr - im * ci);
            }
            if (prev) this.last.set(key, prev);
            carriers.push(...(m.carriers ?? []));
        }
        if (!first) return [];
        const out = ndarray._raw(dt.f32, [sum.length]);
        const flaws = flawsOf(this.params), plain = isPlain(flaws);
        const quantizer = plain ? null : (this.quantizer ??= new Quantizer(flaws, A, this.seed()));
        const ti = Math.max(1, this.num("interleave")) > 1, ranging = !!this.params.gainRanging;
        const mis = ti ? channelMismatch(this.params, 2 * A / 2 ** bits, this.seed()) : null, M = ti ? this.num("interleave") : 1;
        const stepDb = this.num("rangeStepDb"), release = this.num("rangeReleaseSamples");
        for (let i = 0; i < sum.length; i++) {
            let v = sum[i]!;
            if (mis) {
                // each channel has its own offset, gain and timing
                const k = (this.index + i) % M, slope = (v - this.before) * fs;
                this.before = v;
                v = (v + slope * mis.skew[k]!) * (1 + mis.gain[k]!) + mis.offset[k]!;
            }
            let g = 1;
            if (ranging) {
                // attenuate at once when the input nears full scale, and give the range back after a quiet spell
                const r = this.range, need = Math.abs(v) > A ? Math.ceil(20 * Math.log10(Math.abs(v) / A) / stepDb) : 0;
                if (need > r.steps) { r.steps = need; r.calm = 0; }
                else if (need < r.steps) { if (++r.calm >= release) { r.steps--; r.calm = 0; } }
                else r.calm = 0;
                g = 10 ** (-r.steps * stepDb / 20);
            }
            out.data[i] = (quantizer ? quantizer.convert(v * g) : quantize(v * g, bits, A)) / g;
        }
        this.index += sum.length;
        const meta = withMeta(first.meta, { fc: 0, inverted: false, domain: "real-if", label: "ADC", carriers, pos: pos ?? first.meta.pos });
        return [{ data: out, meta }];
    }
    override psd(inputs: PsdScene[], bins: number): PsdScene {
        const fs = this.num("sampleRateHz"), step = 2 * Math.sqrt(2 * dbmToW(this.num("fullScaleDbm"))) / 2 ** this.num("bits");
        const jit = this.num("jitterPs") * 1e-12;
        let first: PsdBand | undefined, sum: PsdBand | undefined, count = 0;
        const carriers: NonNullable<Frame["meta"]["carriers"]> = [];
        for (const b of inputs[0]!) {
            const m = b.meta;
            if (Math.abs(m.Fs - fs) > 1e-6 * fs) throw new Error(`ADC: band at Fs=${m.Fs} does not match the sample rate ${fs}; resample first`);
            first ??= b;
            count++;
            // jitter acts on the frequency at the input
            const x = clockedPsd(jittered(m.inverted ? mirrorPsd(b) : b, jit, f => m.fc + f), this.clocks.spec(this.params, fs), fs, f => m.fc + f);
            // r = sqrt(2) Re{x e^(j w t)}: half the spectrum moves to +fc, its mirror to -fc
            const fcm = m.fc - fs * Math.floor(m.fc / fs), pos = shiftPsd(x, fcm), neg = mirrorPsd(pos);
            const r = mapPsd(pos, (a, part) => a.map((v, k) => (v + neg[part][k]!) / 2));
            if (!sum) sum = r;
            else {
                const from = combinedSources(sum, r);
                const approx = from.approx ?? r.meta.tags.approx;
                const tags = approx ? { ...sum.meta.tags, approx } : sum.meta.tags;
                sum = mapPsd(sum, (a, part) => a.map((v, k) => v + r[part][k]!), withMeta(sum.meta, { tags }));
                if (from.sources) sum.sources = from.sources;
            }
            carriers.push(...(m.carriers ?? []));
        }
        if (!first || !sum) return [];
        const meta = withMeta(first.meta, { fc: 0, inverted: false, domain: "real-if", label: "ADC", carriers });
        if (sum.meta.tags.approx) meta.tags.approx = sum.meta.tags.approx;
        const record = count === 1 && singleCarrier(first) ? first.shaped ?? first.reference : undefined;
        const full = Math.sqrt(2 * dbmToW(this.num("fullScaleDbm"))), flaws = flawsOf(this.params), plain = isPlain(flaws);
        // gain ranging keeps the peaks inside full scale: no clipping, and the noise is lifted by the attenuation
        const ranged = this.params.gainRanging ? rangedPsd({ ...sum, meta }, this.params, full) : { steps: 0, scale: 1 };
        const ahead: PsdBand = ranged.steps > 0 ? scalePsd({ ...sum, meta }, 1 / ranged.scale) : clipReal({ ...sum, meta }, full, record);
        const ti = this.num("interleave") > 1 ? interleavePsd(ahead, channelMismatch(this.params, step, this.seed()), fs) : ahead;
        const geometry = { fullScale: full, fs, rails: 1, record };
        let out: PsdBand = plain ? noted(addNoise(ti, step * step / 12 / fs), lowLevel(ahead, flaws, geometry)) : convertPsd(ti, flaws, geometry, this.seed());
        if (ranged.steps > 0) {
            out = scalePsd(out, ranged.scale);
            out.meta = withMeta(out.meta, { tags: { ...out.meta.tags, approx: "gain ranging is taken from the signal's rms and its crest factor" } });
        }
        delete out.reference; delete out.shaped;
        void bins;
        return [out];
    }
    describe(): Description {
        return {
            name: "ADC",
            summary: "Samples the input as one real signal. Bands above the Nyquist frequency alias by folding about multiples of fs/2, and those from even Nyquist zones come out spectrally inverted.",
            equations: ["r[n] = sqrt(2) Re{ x[n] exp(j 2 pi fc n / fs) }", "alias: f -> |f - k fs|, mirrored in odd zones", "SQNR = 6.02 N + 1.76 dB (full-scale sine)"],
        };
    }
}

/** Digital down-converter: real samples to I/Q centered on `ifHz` (in the sampled spectrum), low-pass filtered */
export class Ddc extends Stage {
    static override params = [
        { name: "ifHz", level: "basic" as const, label: "Center (alias) frequency", type: "number" as const, default: 250e6, unit: "Hz", min: 0 },
        { name: "bandwidthHz", level: "basic" as const, label: "Channel bandwidth", type: "number" as const, default: 100e6, unit: "Hz", min: 1 },
        { name: "taps", level: "advanced" as const, label: "Filter taps", type: "int" as const, default: 129, min: 3, max: 4095 },
        ...oscillatorParams({ phaseNoise: false }),
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private nco = new dsp.NCO();
    private oscillators = mixerOscillators(0x4444);
    private fir: dsp.FIR | null = null;
    private key = "";
    reset() { this.nco.reset(); this.fir = null; this.key = ""; this.oscillators?.reset(); }
    protected override onParam(name: string) { if (name === "seed") this.oscillators?.reset(); }
    /** an oscillator wired to the oscillator input replaces the built-in one */
    get oscillatorInput(): OscillatorSource | null { return this.oscillators.external; }
    set oscillatorInput(s: OscillatorSource | null) { this.oscillators.external = s; }
    /** the 10 MHz reference the oscillator locks to, when one is wired */
    set station(s: StationLike | undefined) { this.oscillators.station = s ?? null; }
    /** the center frequency: the wired oscillator's, if there is one */
    private ifHz() { return this.oscillatorInput ? this.oscillatorInput.frequencyHz : this.num("ifHz"); }
    /** how far off the numerically controlled oscillator is now; nothing before samples have come */
    oscillatorError(): OscillatorError | null { return this.oscillators.errorNow(this.params); }
    process1(f: Frame): Frame | null {
        if (f.data.dtype.complex && f.meta.tags.dacImage) return null;       // images of a DAC that no filter removed lie outside the channel
        if (f.data.dtype.complex) throw new Error("DDC expects a real-valued (ADC) signal");
        const m = f.meta, taps = this.num("taps") | 1, key = `${m.Fs}|${this.num("bandwidthHz")}|${taps}`;
        if (key !== this.key) { this.fir = new dsp.FIR(dsp.firwin(taps, Math.min(0.99, this.num("bandwidthHz") / m.Fs))); this.key = key; }
        let mixed = this.nco.mix(f.data, -this.ifHz(), m.Fs).mul(Math.SQRT2);
        const osc = this.oscillators.get(bandKey(m), m.Fs, this.oscillators.spec(this.params, this.ifHz()));
        if (osc) mixed = rotate(mixed, osc, -1);
        const data = this.fir!.process(mixed).astype("cf32");
        return { data, meta: withMeta(m, { fc: this.ifHz(), inverted: false, domain: "baseband", delay: m.delay + (taps - 1) / 2 / m.Fs }) };
    }
    override psd1(b: PsdBand): PsdBand | null {
        if (b.meta.tags.dacImage) return null;
        const m = b.meta, taps = this.num("taps") | 1;
        const h = dsp.firwin(taps, Math.min(0.99, this.num("bandwidthHz") / m.Fs));
        const meta = withMeta(m, { fc: this.ifHz(), inverted: false, domain: "baseband", delay: m.delay + (taps - 1) / 2 / m.Fs });
        const gain = firPower(h.data as Float64Array, null, b.signal.length).map(v => 2 * v);
        const spec = this.oscillators.spec(this.params, this.ifHz());
        const x = spec.mask || spec.spurs.length ? phaseNoisePsd(b, new Oscillator(spec, m.Fs).density(b.signal.length)) : b;
        return scalePsd(shiftPsd(x, -this.ifHz() - spec.frequencyHz * spec.ppm * 1e-6), gain, meta);
    }
    describe(): Description {
        return { name: "DDC", summary: "Mixes real samples down with a complex oscillator and low-pass filters to recover the I/Q envelope.", equations: ["x[n] = LPF{ sqrt(2) r[n] exp(-j 2 pi f_if n / fs) }"] };
    }
}

/** Feedback AGC to a target power, per band */
export class Agc extends Stage {
    static override params = [
        { name: "targetDbm", level: "basic" as const, label: "Target power", type: "number" as const, default: 0, unit: "dBm" },
        { name: "rate", level: "advanced" as const, label: "Loop rate", type: "number" as const, default: 1e-3, min: 1e-6, max: 0.5 },
        { name: "maxGainDb", level: "advanced" as const, label: "Max gain", type: "number" as const, default: 80, unit: "dB", min: 0 },
    ];
    private agcs = new Map<string, dsp.AGC>();
    reset() { this.agcs.clear(); }
    process1(f: Frame): Frame {
        const key = bandKey(f.meta);
        let a = this.agcs.get(key);
        if (!a) { a = new dsp.AGC(1, this.num("rate"), 10 ** (this.num("maxGainDb") / 20)); this.agcs.set(key, a); }
        a.reference = Math.sqrt(dbmToW(this.num("targetDbm"))); a.rate = this.num("rate");
        const data = a.process(f.data).astype(f.data.dtype.complex ? "cf32" : "f32");
        return { data, meta: withMeta(f.meta, { noiseTemp: f.meta.noiseTemp * a.gain ** 2 }) };
    }
    /** the settled gain: the loop holds the mean amplitude at the target */
    override psd1(b: PsdBand): PsdBand {
        const p = psdPower(b);
        let amp = Math.sqrt(Math.PI) / 2;               // E|x| / rms for a Gaussian signal
        // the record is an I/Q envelope: it says nothing of the amplitude of a real signal
        const ref = b.meta.domain === "baseband" ? singleCarrier(b) : undefined;
        if (ref) amp = envelopeMoment(ref, 0.5);
        const g = Math.min(10 ** (this.num("maxGainDb") / 20), Math.sqrt(dbmToW(this.num("targetDbm"))) / (amp * Math.sqrt(p) || 1e-300));
        return scalePsd(b, g * g, withMeta(b.meta, { noiseTemp: b.meta.noiseTemp * g * g }));
    }
    describe(): Description { return { name: "AGC", summary: "Adjusts gain so the output amplitude settles at the target.", equations: ["g <- g exp(mu (A_ref - |y|))"] }; }
}
