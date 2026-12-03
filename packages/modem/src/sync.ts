// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Domain, ParamSpec, PsdBand, scalePsd, psdPower, firPower, withMeta } from "@rsl/block";
import * as dsp from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import { LinkFormat } from "./link";
import { pulseTaps, energy, SHAPE_PARAMS } from "./modulator";
import { Fifo, Output, Trace } from "./util";

function toArray(x: Float64Array) { const a = ndarray._raw(dt.cf64, [x.length / 2]); a.data.set(x); return a; }

const ENABLED: ParamSpec = { name: "enabled", level: "basic" as const, label: "Enabled", type: "bool", default: true };

/** Normalizes the average power to 1, so that the later loops and the slicer see symbols of the expected size */
export class RxAgc extends Stage {
    static override accepts: Domain[] = ["baseband", "symbols"];
    static override params: ParamSpec[] = [
        { name: "averaging", level: "advanced" as const, label: "Averaging length", type: "int", default: 4096, unit: "samples", min: 16, max: 1000000 },
    ];
    private power = 0;
    private count = 0;
    readonly trace = new Trace();
    reset() { this.power = 0; this.count = 0; this.trace.clear(); }
    process1(f: Frame): Frame {
        const x = f.data.astype("cf64"), n = x.size, N = this.num("averaging");
        for (let i = 0; i < n; i++) {
            const re = x.data[2 * i]!, im = x.data[2 * i + 1]!;
            if (this.count < N) this.count++;
            this.power += (re * re + im * im - this.power) / this.count;
            const g = this.power > 0 ? 1 / Math.sqrt(this.power) : 1;
            x.data[2 * i] = re * g; x.data[2 * i + 1] = im * g;
            if ((f.meta.pos + i) % 64 === 0) this.trace.push("gain (dB)", 20 * Math.log10(g));
        }
        return { data: x, meta: { ...f.meta, tags: { ...f.meta.tags, nominalPowerW: 1 } } };
    }
    /** the settled loop: the band scaled to unit average power */
    override psd1(b: PsdBand): PsdBand {
        const p = psdPower(b);
        return scalePsd(b, p > 0 ? 1 / p : 1, withMeta(b.meta, { tags: { ...b.meta.tags, nominalPowerW: 1 } }));
    }
    describe(): Description { return { name: "Receive AGC", summary: "Scales the signal to unit average power, whatever level arrives.", equations: ["y = x / sqrt(average |x|^2)"] }; }
}

/** The receive filter, normally the same shape as the transmit pulse */
export class MatchedFilter extends Stage {
    static override accepts: Domain[] = ["baseband"];
    static override params: ParamSpec[] = [ENABLED, ...SHAPE_PARAMS];
    private fir: dsp.FIR | null = null;
    private built = "";
    reset() { this.built = ""; this.fir = null; }
    process1(f: Frame): Frame {
        if (!this.params.enabled) return f;
        const sps = f.meta.sps;
        if (!sps) throw new Error("MatchedFilter needs meta.sps");
        const key = `${sps}|` + ["shape", "beta", "bt", "span"].map(k => this.params[k]).join("|");
        if (key !== this.built) {
            this.built = key;
            const h = pulseTaps(String(this.params.shape), sps, { beta: this.num("beta"), bt: this.num("bt"), span: this.num("span") });
            const k = 1 / Math.sqrt(sps * energy(h));
            this.fir = new dsp.FIR(h.map(v => v * k));
        }
        return { data: this.fir!.process(f.data), meta: { ...f.meta, delay: f.meta.delay + (this.fir!.taps.length - 1) / 2 / f.meta.Fs } };
    }
    override psd1(b: PsdBand): PsdBand {
        if (!this.params.enabled) return b;
        const sps = b.meta.sps;
        if (!sps) throw new Error("MatchedFilter needs meta.sps");
        const h = pulseTaps(String(this.params.shape), sps, { beta: this.num("beta"), bt: this.num("bt"), span: this.num("span") }), k = 1 / Math.sqrt(sps * energy(h));
        return scalePsd(b, firPower(h.map(v => v * k), null, b.signal.length), withMeta(b.meta, { delay: b.meta.delay + (h.length - 1) / 2 / b.meta.Fs }));
    }
    describe(): Description {
        return {
            name: "Matched filter",
            summary: "Correlates with the transmit pulse, which maximizes the signal-to-noise ratio at the sampling instant. Root-raised cosine at both ends gives a raised cosine overall: no intersymbol interference. A mismatched filter leaves interference even without noise.",
            equations: ["h_rx(t) = h_tx(-t)"],
        };
    }
}

/** Coarse carrier frequency correction from the M-th power spectrum */
export class FrequencyAcquisition extends Stage {
    static override accepts: Domain[] = ["symbols", "baseband"];
    static override params: ParamSpec[] = [
        ENABLED,
        { name: "window", level: "advanced" as const, label: "Estimation window", type: "int", default: 1024, unit: "symbols", min: 64, max: 16384 },
        { name: "track", level: "advanced" as const, label: "Re-estimate every window", type: "bool", default: false },
    ];
    private fifo = new Fifo(2);
    private nco = new dsp.NCO();
    private out = new Output();
    readonly trace = new Trace();
    constructor(readonly link: LinkFormat, params: Record<string, number | boolean | string> = {}) { super(params); }
    reset() { this.fifo.clear(); this.nco.reset(); this.out.reset(); this.estimateHz = null; this.trace.clear(); }
    /** the latest estimate in Hz (null until the first window is complete) */
    estimateHz: number | null = null;
    process1(f: Frame): Frame | null {
        const domain = f.meta.domain === "symbols" ? "symbols" : "baseband";
        if (!this.params.enabled) {
            // switched off: forget everything, so that switching on again starts from nothing
            this.fifo.clear(); this.nco.reset(); this.estimateHz = null; this.trace.clear();
            return this.out.complex(f.data.astype("cf64").data, f.meta, domain, f.meta.Fs);
        }
        const sps = f.meta.sps ?? 1, size = this.num("window") * sps, order = Math.max(2, dsp.symmetry(this.link.constellation));
        this.fifo.push(f.data.astype("cf64").data);
        const out: number[] = [];
        // an estimate that is not being renewed lets the signal stream straight through
        for (;;) {
            const held = this.estimateHz !== null && !this.params.track;
            if (this.fifo.size < (held ? 1 : size)) break;
            const nd = toArray(this.fifo.take(held ? this.fifo.size : size));
            if (this.estimateHz === null || this.params.track) {
                this.estimateHz = dsp.frequencyEstimate(nd, order) * f.meta.Fs;
                this.trace.push("estimate (Hz)", this.estimateHz);
            }
            const y = this.nco.mix(nd, -this.estimateHz, f.meta.Fs).astype("cf64").data;
            for (let i = 0; i < y.length; i++) out.push(y[i]!);
        }
        return this.out.complex(out, f.meta, domain, f.meta.Fs);
    }
    describe(): Description {
        return {
            name: "Frequency acquisition",
            summary: "Removes a large carrier offset ahead of the carrier loop. Raising a PSK/QAM signal to the M-th power strips the modulation and leaves a spectral line at M times the offset. It works best on timed symbols; the higher M, the more it suffers from noise.",
            equations: ["df = argmax |FFT(|x|^2 e^(j M arg x))| / M", "range: +/- Fs / (2M)"],
        };
    }
}

/** Symbol timing: picks one sample per symbol at the right instant */
export class TimingRecovery extends Stage {
    static override accepts: Domain[] = ["baseband"];
    static override params: ParamSpec[] = [
        ENABLED,
        { name: "detector", level: "advanced" as const, label: "Timing detector", type: "enum", default: "gardner", options: ["gardner", "mm"] },
        { name: "gain", level: "advanced" as const, label: "Loop gain", type: "number", default: 0.01, min: 0, max: 1, step: 0.005 },
        { name: "offset", level: "advanced" as const, label: "Fixed sampling offset (loop off)", type: "int", default: 0, unit: "samples", min: 0, max: 63 },
    ];
    private loop: dsp.ClockRecoveryMM | null = null;
    private built = "";
    private out = new Output();
    private seen = 0;
    readonly trace = new Trace(8000);
    reset() { this.built = ""; this.loop = null; this.out.reset(); this.seen = 0; this.trace.clear(); }
    process1(f: Frame): Frame | null {
        const sps = f.meta.sps;
        if (!sps) throw new Error("TimingRecovery needs meta.sps");
        const rate = f.meta.symbolRate ?? f.meta.Fs / sps, patch = { sps: 1, symbolRate: rate };
        if (!this.params.enabled) {
            if (this.loop) { this.loop = null; this.built = ""; this.trace.clear(); }
            const out: number[] = [], offset = this.num("offset") % sps;
            for (let i = 0; i < f.data.size; i++) if ((this.seen + i) % sps === offset) out.push(f.data.data[2 * i]!, f.data.data[2 * i + 1]!);
            this.seen += f.data.size;
            return this.out.complex(out, f.meta, "symbols", rate, patch);
        }
        const key = `${sps}|${this.params.detector}`;
        if (key !== this.built) {
            this.built = key;
            this.loop = new dsp.ClockRecoveryMM(sps, { detector: this.params.detector as "mm" | "gardner", omegaRelLimit: 0.01 });
        }
        this.loop!.setGain(this.num("gain") * sps);
        const y = this.loop!.process(f.data.astype("cf64"));
        this.trace.push("sampling offset (samples)", this.loop!.trace.offset);
        this.trace.push("samples per symbol", this.loop!.trace.omega);
        return this.out.complex(y.data, f.meta, "symbols", rate, patch);
    }
    describe(): Description {
        return {
            name: "Timing recovery",
            summary: "A loop that steers an interpolator to the best sampling instant and follows the transmitter's clock. It learns from transitions: data with few of them (long runs) leaves it drifting.",
            equations: ["Gardner: e = (y[k] - y[k-1]) conj-dot y[k - 1/2]", "Mueller-Muller: e = Re{ a*[k-1] y[k] - a*[k] y[k-1] }"],
            references: ["Gardner, F. M. (1986) IEEE Trans. Comm. 34", "Mueller & Muller (1976) IEEE Trans. Comm. 24"],
        };
    }
}

/**
 * Adaptive equalizer for echoes, filter ripple and group delay. Takes symbols (symbol spaced), or a waveform with an
 * even number of samples per symbol (half-symbol spaced; it then picks the samples itself, so use it in place of timing
 * recovery only when the clocks agree).
 */
export class Equalizer extends Stage {
    static override accepts: Domain[] = ["symbols", "baseband"];
    static override params: ParamSpec[] = [
        ENABLED,
        { name: "mode", level: "advanced" as const, label: "Adaptation", type: "enum", default: "cma", options: ["cma", "dd"] },
        { name: "taps", level: "advanced" as const, label: "Taps", type: "int", default: 11, min: 1, max: 63 },
        { name: "feedbackTaps", level: "expert" as const, label: "Decision-feedback taps (0 = linear)", type: "int", default: 0, min: 0, max: 32 },
        { name: "mu", level: "advanced" as const, label: "Step size", type: "number", default: 0.0004, min: 0, max: 0.05, step: 0.0001 },
        { name: "offset", level: "advanced" as const, label: "Sampling offset (waveform input)", type: "int", default: 0, unit: "samples", min: 0, max: 63 },
    ];
    private eq: dsp.Equalizer | null = null;
    private built = "";
    private out = new Output();
    private seen = 0;
    readonly trace = new Trace();
    constructor(readonly link: LinkFormat, params: Record<string, number | boolean | string> = {}) { super(params); }
    reset() { this.eq = null; this.built = ""; this.out.reset(); this.seen = 0; this.trace.clear(); }
    /** the current taps (complex, interleaved) */
    get coefficients() { return this.eq?.taps; }
    /** the current feedback taps; empty for a linear equalizer */
    get feedbackCoefficients() { return this.eq?.feedback; }
    /** gain and group delay of the feed-forward taps now; nothing while it is off or has had no symbols */
    response() { return this.params.enabled ? this.eq?.response() : undefined; }
    process1(f: Frame): Frame | null {
        const wave = f.meta.domain === "baseband", sps = wave ? f.meta.sps! : 1;
        if (wave && (!sps || sps % 2)) throw new Error("Equalizer: a waveform needs an even number of samples per symbol");
        const rate = f.meta.symbolRate ?? f.meta.Fs / sps, patch = { sps: 1, symbolRate: rate };
        if (!this.params.enabled && !wave) return this.out.complex(f.data.astype("cf64").data, f.meta, "symbols", rate, patch);
        let x = f.data.astype("cf64");
        if (wave) {                                                      // two samples per symbol
            const step = sps / 2, offset = this.num("offset") % step, keep: number[] = [];
            for (let i = 0; i < x.size; i++) if ((this.seen + i) % step === offset) keep.push(x.data[2 * i]!, x.data[2 * i + 1]!);
            this.seen += x.size;
            x = toArray(Float64Array.from(keep));
        }
        const key = `${wave}|${this.num("taps")}|${this.num("feedbackTaps")}|${this.link.version}`;
        if (key !== this.built) { this.built = key; this.eq = new dsp.Equalizer(this.link.constellation.points, this.num("taps"), 0, "cma", wave ? 2 : 1, this.num("feedbackTaps")); }
        this.eq!.mu = this.params.enabled ? this.num("mu") : 0;
        this.eq!.mode = this.params.mode as dsp.EqualizerMode;
        const y = this.eq!.process(x);
        this.trace.push("equalizer error", this.eq!.trace.error);
        return this.out.complex(y.data, f.meta, "symbols", rate, patch);
    }
    describe(): Description {
        return {
            name: "Equalizer",
            summary: "A filter that adapts to undo the channel's echoes, ripple and group delay, which otherwise smear neighboring symbols into each other. CMA works blind from the symbol magnitudes; decision-directed LMS is finer once the carrier is locked. Feedback taps (a decision-feedback equalizer) cancel trailing echoes without boosting noise, but a wrong decision feeds back.",
            equations: ["y = w^T x - b^T d (feedback taps b on the last decisions d; none unless set)", "CMA: w <- w - mu (|y|^2 - R) y x*", "DD: w <- w - mu (y - decision) x*"],
            references: ["Godard, D. (1980) IEEE Trans. Comm. 28"],
        };
    }
}

/** Fine carrier phase and frequency: a decision-directed loop at one sample per symbol */
export class CarrierRecovery extends Stage {
    static override accepts: Domain[] = ["symbols"];
    static override params: ParamSpec[] = [
        ENABLED,
        { name: "bandwidth", level: "advanced" as const, label: "Loop bandwidth", type: "number", default: 0.02, unit: "cycles/symbol", min: 0.0001, max: 0.2, step: 0.001 },
    ];
    private loop: dsp.DecisionLoop | null = null;
    private version = -1;
    readonly trace = new Trace(8000);
    constructor(readonly link: LinkFormat, params: Record<string, number | boolean | string> = {}) { super(params); }
    reset() { this.loop = null; this.version = -1; this.trace.clear(); }
    process1(f: Frame): Frame {
        if (!this.params.enabled) {
            if (this.loop) { this.loop = null; this.trace.clear(); }
            return f;
        }
        if (!this.loop || this.version !== this.link.version) { this.loop = new dsp.DecisionLoop(this.link.constellation.points); this.version = this.link.version; }
        this.loop.setBandwidth(this.num("bandwidth"));
        const data = this.loop.process(f.data.astype("cf64"));
        const t = this.loop.trace;
        this.trace.push("phase (deg)", t.phase.map(v => v * 180 / Math.PI));
        this.trace.push("frequency (Hz)", t.freq.map(v => v * f.meta.Fs / (2 * Math.PI)));
        this.trace.push("phase error (deg)", t.error.map(v => v * 180 / Math.PI));
        return { data, meta: f.meta };
    }
    describe(): Description {
        return {
            name: "Carrier recovery",
            summary: "Tracks the remaining carrier phase and frequency from the symbol decisions. It cannot tell apart rotations that map the constellation onto itself (90 degrees for QPSK and square QAM): the frame sync word resolves that. A wide loop follows faster but passes more noise.",
            equations: ["e = arg(y a*)", "second-order proportional-integral loop"],
        };
    }
}
