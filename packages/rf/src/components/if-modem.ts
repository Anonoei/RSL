// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Modem IF stages: digital interpolation and up-conversion to a real IF, and the filter behind the DAC. */
import { Stage, Description, Frame, ResponseShaper, withMeta, bandKey, PsdBand, mapPsd, shiftPsd, mirrorPsd, firPower,
    oscillatorParams, Oscillator, phaseNoisePsd, OscillatorError, OscillatorSource, StationLike } from "@rsl/block";
import { mixerOscillators, rotate } from "./sample-clock";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";

/** Raises the sample rate by an integer factor: zero-stuffing followed by an anti-image low-pass */
export class Interpolator extends Stage {
    static override params = [
        { name: "factor", level: "basic" as const, label: "Interpolation factor", type: "int" as const, default: 4, min: 1, max: 64 },
    ];
    private resamplers = new Map<string, dsp.Resampler>();
    private pos = 0;
    reset() { this.resamplers?.clear(); this.pos = 0; }
    protected override onParam() { this.resamplers?.clear(); }
    private meta(m: Frame["meta"]) {
        const L = this.num("factor"), taps = dsp.resamplePolyTaps(L, 1).size;
        const patch: Partial<Frame["meta"]> = { Fs: m.Fs * L, delay: m.delay + (taps - 1) / 2 / (m.Fs * L) };
        if (m.sps !== undefined) patch.sps = m.sps * L;
        return withMeta(m, patch);
    }
    process1(f: Frame): Frame {
        const L = this.num("factor");
        if (L === 1) return f;
        const key = `${f.meta.fc}|${f.meta.Fs}`;
        let r = this.resamplers.get(key);
        if (!r) { r = new dsp.Resampler(L, 1, dsp.resamplePolyTaps(L, 1)); this.resamplers.set(key, r); }
        const y = r.process(f.data), meta = { ...this.meta(f.meta), pos: f.meta.pos * L };
        // the resampler may hold back the last L - 1 outputs, so count what has left
        meta.pos = this.pos; this.pos += y.size;
        return { data: y, meta };
    }
    override psd1(b: PsdBand): PsdBand {
        const L = this.num("factor");
        if (L === 1) return b;
        const n = b.signal.length, H = firPower(dsp.resamplePolyTaps(L, 1).data as Float64Array, null, n);
        const out = mapPsd(b, a => {
            const y = new Float64Array(n);
            for (let k = 0; k < n; k++) {
                // the input spectrum repeats every input sample rate; average the input bins that this output bin covers
                const lo = (k - n / 2) * L - Math.floor(L / 2);
                let s = 0;
                for (let j = 0; j < L; j++) s += a[(((lo + j + n / 2) % n) + n) % n]!;
                y[k] = s / L * H[k]! / (L * L);
            }
            return y;
        }, this.meta(b.meta));
        delete out.reference;
        return out;
    }
    describe(): Description {
        return {
            name: "Interpolator",
            summary: "Raises the sample rate by inserting zeros, then filters out the spectral copies this creates. A DAC at a higher rate pushes its images further from the signal.",
            equations: ["Fs_out = L Fs_in", "anti-image low-pass at Fs_in / 2"],
        };
    }
}

/** Lowers the sample rate by an integer factor: anti-alias low-pass, then keep every Mth sample */
export class Decimator extends Stage {
    static override params = [
        { name: "factor", level: "basic" as const, label: "Decimation factor", type: "int" as const, default: 4, min: 1, max: 64 },
    ];
    private resamplers = new Map<string, dsp.Resampler>();
    private pos = 0;
    reset() { this.resamplers?.clear(); this.pos = 0; }
    protected override onParam() { this.resamplers?.clear(); }
    process1(f: Frame): Frame {
        const M = this.num("factor"), m = f.meta;
        if (M === 1) return f;
        const taps = dsp.resamplePolyTaps(1, M), key = `${m.fc}|${m.Fs}`;
        let r = this.resamplers.get(key);
        if (!r) { r = new dsp.Resampler(1, M, taps); this.resamplers.set(key, r); }
        const y = r.process(f.data);
        const meta = withMeta(m, { Fs: m.Fs / M, pos: this.pos, delay: m.delay + (taps.size - 1) / 2 / m.Fs });
        if (m.sps !== undefined) meta.sps = m.sps / M;
        this.pos += y.size;
        return { data: y, meta };
    }
    override psd1(b: PsdBand): PsdBand {
        const M = this.num("factor"), m = b.meta;
        if (M === 1) return b;
        const n = b.signal.length, fine = 1 << 16, taps = dsp.resamplePolyTaps(1, M);
        const H = firPower(taps.data as Float64Array, null, fine);
        const meta = withMeta(m, { Fs: m.Fs / M, delay: m.delay + (taps.size - 1) / 2 / m.Fs });
        if (m.sps !== undefined) meta.sps = m.sps / M;
        // keeping every Mth sample folds the filtered spectrum: the densities at f + j Fs / M add
        const out = mapPsd(b, a => {
            const y = new Float64Array(n);
            for (let k = 0; k < n; k++) {
                for (let j = 0; j < M; j++) {
                    const u = (((k - n / 2) / M + j * n / M + n / 2) % n + n) % n, i = Math.floor(u), frac = u - i;
                    const h = (Math.round((u / n - 0.5) * fine) + fine / 2 + fine) % fine;
                    y[k] = y[k]! + (a[i]! * (1 - frac) + a[(i + 1) % n]! * frac) * H[h]!;
                }
            }
            return y;
        }, meta);
        delete out.reference; delete out.shaped;
        return out;
    }
    describe(): Description {
        return { name: "Decimator", summary: "Lowers the sample rate after removing what would otherwise alias.", equations: ["Fs_out = Fs_in / M", "anti-alias low-pass at Fs_out / 2"] };
    }
}

/**
 * Digital up-converter: moves a complex envelope to a real IF, r[n] = sqrt(2) Re{x[n] e^(j 2 pi f_if n / Fs)}.
 * The inverse of `Ddc`. The sample rate must exceed twice the highest frequency, or the signal aliases.
 */
export class Duc extends Stage {
    static override params = [
        { name: "ifHz", level: "basic" as const, label: "Intermediate frequency", type: "number" as const, default: 70e6, unit: "Hz", min: 0 },
        ...oscillatorParams({ phaseNoise: false }),
        { name: "seed", level: "expert" as const, label: "Seed (0 = automatic)", type: "int" as const, default: 0, min: 0 },
    ];
    private nco = new dsp.NCO();
    private oscillators = mixerOscillators(0x4455);
    reset() { this.nco.reset(); this.oscillators?.reset(); }
    protected override onParam(name: string) { if (name === "seed") this.oscillators?.reset(); }
    /** an oscillator wired to the oscillator input replaces the built-in one */
    get oscillatorInput(): OscillatorSource | null { return this.oscillators.external; }
    set oscillatorInput(s: OscillatorSource | null) { this.oscillators.external = s; }
    /** the 10 MHz reference the oscillator locks to, when one is wired */
    set station(s: StationLike | undefined) { this.oscillators.station = s ?? null; }
    /** the intermediate frequency: the wired oscillator's, if there is one */
    private ifHz() { return this.oscillatorInput ? this.oscillatorInput.frequencyHz : this.num("ifHz"); }
    /** how far off the numerically controlled oscillator is now; nothing before samples have come */
    oscillatorError(): OscillatorError | null { return this.oscillators.errorNow(this.params); }
    private meta(m: Frame["meta"]) {
        const carriers = (m.carriers ?? []).map(c => ({ ...c, offset: this.ifHz() + c.offset }));
        return withMeta(m, { fc: 0, domain: "real-if", inverted: false, carriers });
    }
    process1(f: Frame): Frame {
        if (!f.data.dtype.complex) throw new Error("DUC expects a complex (I/Q) signal");
        const x = f.meta.inverted ? f.data.conj() : f.data;
        let y = this.nco.mix(x, this.ifHz(), f.meta.Fs);
        const osc = this.oscillators.get(bandKey(f.meta), f.meta.Fs, this.oscillators.spec(this.params, this.ifHz()));
        if (osc) y = rotate(y, osc, 1);
        const n = y.size;
        const r = ndarray._raw(dt.f32, [n]);
        for (let i = 0; i < n; i++) r.data[i] = Math.SQRT2 * y.data[2 * i]!;
        return { data: r, meta: this.meta(f.meta) };
    }
    override psd1(b: PsdBand): PsdBand {
        // half the power at +f_if, its mirror at -f_if
        let x = b.meta.inverted ? mirrorPsd(b) : b;
        const spec = this.oscillators.spec(this.params, this.ifHz());
        if (spec.mask || spec.spurs.length) x = phaseNoisePsd(x, new Oscillator(spec, x.meta.Fs).density(x.signal.length));
        const error = spec.frequencyHz * spec.ppm * 1e-6;
        const pos = shiftPsd(x, this.ifHz() + error), neg = mirrorPsd(pos);
        // the carrier's envelope record goes with it: a converter that clips needs it
        return mapPsd(pos, (a, part) => a.map((v, k) => (v + neg[part][k]!) / 2), this.meta(b.meta));
    }
    describe(): Description {
        return { name: "Digital up-converter", summary: "Mixes the I/Q envelope onto a real intermediate frequency, ready for a single DAC.", equations: ["r[n] = sqrt(2) Re{ x[n] exp(j 2 pi f_if n / Fs) }"] };
    }
}

/**
 * Analog filter at the IF, behind the DAC (reconstruction / anti-image) or ahead of the ADC. Butterworth magnitude,
 * low-pass when `centerHz` is 0, otherwise band-pass; linear phase. A real signal stays real.
 */
export class IfFilter extends Stage {
    static override params = [
        { name: "centerHz", level: "basic" as const, label: "Center (0 = low-pass)", type: "number" as const, default: 70e6, unit: "Hz", min: 0 },
        { name: "bandwidthHz", level: "basic" as const, label: "3 dB bandwidth (cut-off if low-pass)", type: "number" as const, default: 40e6, unit: "Hz", min: 1 },
        { name: "order", level: "advanced" as const, label: "Order", type: "int" as const, default: 5, min: 1, max: 12 },
        { name: "taps", level: "advanced" as const, label: "FIR taps", type: "int" as const, default: 255, min: 3, max: 4095 },
    ];
    private fir: dsp.FIR | null = null;
    private key = "";
    private shaper = new ResponseShaper();
    reset() { this.fir = null; this.key = ""; this.shaper?.reset(); }

    /** magnitude at (positive or negative) frequency f */
    response(f: number): number {
        const c = this.num("centerHz"), bw = this.num("bandwidthHz");
        const x = c === 0 ? Math.abs(f) / bw : Math.abs(Math.abs(f) - c) / (bw / 2);
        return 1 / Math.sqrt(1 + x ** (2 * this.num("order")));
    }
    private design(Fs: number): dsp.FIR {
        const taps = this.num("taps") | 1, key = `${Fs}|${taps}|` + ["centerHz", "bandwidthHz", "order"].map(k => this.params[k]).join("|");
        if (key !== this.key) {
            const h = dsp.firFromResponse(taps, (fn) => this.response(fn * Fs)), real = new Float64Array(taps);
            for (let i = 0; i < taps; i++) real[i] = h.data[2 * i]!;       // a symmetric response has real taps
            this.fir = new dsp.FIR(real); this.key = key;
        }
        return this.fir!;
    }
    private delayed(m: Frame["meta"]) { return withMeta(m, { delay: m.delay + ((this.num("taps") | 1) - 1) / 2 / m.Fs }); }
    process1(f: Frame): Frame | null {
        // the main window (around 0 Hz) is filtered with real taps; images elsewhere by absolute frequency
        if (f.meta.fc === 0) return { data: this.design(f.meta.Fs).process(f.data), meta: this.delayed(f.meta) };
        this.shaper.taps = this.num("taps");
        const version = ["centerHz", "bandwidthHz", "order"].map(k => this.params[k]).join("|");
        return this.shaper.apply(f, x => this.response(x), 1e-3, version);
    }
    override psd1(b: PsdBand): PsdBand | null {
        if (b.meta.fc === 0) {
            const gain = firPower(this.design(b.meta.Fs).taps, null, b.signal.length);
            return mapPsd(b, a => a.map((v, k) => v * gain[k]!), this.delayed(b.meta));
        }
        this.shaper.taps = this.num("taps");
        const version = ["centerHz", "bandwidthHz", "order"].map(k => this.params[k]).join("|");
        return this.shaper.applyPsd(b, x => this.response(x), 1e-3, version);
    }
    describe(): Description {
        return {
            name: "IF filter",
            summary: "Removes the DAC images (and anything else outside the IF channel). Too narrow and it distorts the signal; too wide or too shallow and images get through.",
            equations: ["|H(f)| = 1 / sqrt(1 + (| |f| - f0 | / (BW/2))^(2n))"],
        };
    }
}
