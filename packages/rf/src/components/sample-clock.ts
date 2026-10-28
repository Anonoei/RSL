// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * The oscillators of data converters and of digital up- and down-converters: one view of a unit's oscillator for each
 * stream, all with the same seed, so that every stream sees the same clock. A converter's clock error also moves the
 * instants at which it reads its samples.
 */
import { Oscillator, OscillatorSpec, Params, PsdBand, oscillatorSpec, phaseNoisePsd, withMeta, psdTotal, binFreq, NoiseSource,
    OscillatorError, errorNow, OscillatorSource, StationLike, unitReference } from "@rsl/block";
import { ndarray, dt } from "@rsl/ndarray";

const ideal = (s: OscillatorSpec) => !s.mask && !s.spurs.length && s.ppm === 0 && s.driftPpmPerS === 0;

/** the seed and the per-stream oscillators of one unit; `kind` keeps units with the same `seed` setting apart */
export class UnitOscillator<T> {
    private source = new NoiseSource();
    private base: number | null = null;
    private streams = new Map<string, T>();
    /** the frequency the oscillator was last asked for, Hz */
    private hz: number | null = null;
    /** an oscillator wired to the unit's oscillator input: it replaces the one the unit's settings make */
    external: OscillatorSource | null = null;
    /** the 10 MHz reference the unit's oscillator is locked to, when one is wired: its error and phase noise follow the reference's */
    station: StationLike | null = null;
    constructor(private kind: number, private make: (spec: OscillatorSpec, fs: number) => T, private retune: (t: T, spec: OscillatorSpec) => void) {}
    reset() { this.source.reset(); this.base = null; this.hz = null; this.streams.clear(); }
    spec(params: Params, frequencyHz: number): OscillatorSpec {
        if (this.external) { this.hz = frequencyHz; return this.external.spec(frequencyHz); }
        if (this.base === null) {
            const set = Number(params.seed);
            this.base = set ? (set ^ (this.kind << 16)) >>> 0 : this.source.get(0).nextU32();
        }
        this.hz = frequencyHz;
        // a wired reference that is there locks the oscillator to it; one that is not leaves it on its own error
        const ref = this.station ? unitReference(this.station, { reference: "external", freeRunPpm: 0, onLoss: "free-run", minLevelDbm: -5 }) : undefined;
        return oscillatorSpec(params, frequencyHz, { seed: this.base, ...(ref ? { ref } : {}) });
    }
    /** how far off the oscillator is now; nothing before its frequency is known (`frequencyHz`, if the unit knows it) */
    errorNow(params: Params, frequencyHz = this.hz): OscillatorError | null {
        if (frequencyHz === null) return null;
        const running = this.streams.values().next().value as { driftedPpm: number } | undefined;
        return errorNow(this.spec(params, frequencyHz), running);
    }
    /** the stream's view, brought up to date; undefined while the oscillator is, and always was, ideal */
    get(key: string, fs: number, spec: OscillatorSpec): T | undefined {
        let t = this.streams.get(key);
        if (t) this.retune(t, spec);
        else if (!ideal(spec)) this.streams.set(key, t = this.make(spec, fs));
        return t;
    }
}

/** a converter's sample clock, reading one stream of samples, or several in step */
export class SampleClock {
    private osc: Oscillator;
    /** the input samples held for each stream, all from the same index on */
    private streams = new Map<string, { held: Float64Array; c: number }>();
    /** index of the first input sample held, and how many have arrived */
    private first = 0;
    private arrived = 0;
    /** output samples made, and the slips (rad of the clock) drawn ahead for those to come */
    made = 0;
    private slips: Float64Array = new Float64Array(0);
    private used = 0;
    private moving = false;
    /** `sense`: +1 for a converter that puts samples out, whose fast clock reads ahead; -1 for one that takes them */
    constructor(private spec: OscillatorSpec, private fs: number, private sense: 1 | -1) { this.osc = new Oscillator(spec, fs); }
    retune(spec: OscillatorSpec) { this.spec = spec; this.osc.retune(spec); }
    get driftedPpm() { return this.osc.driftedPpm; }

    /** how far (in samples) the clock's error has slipped by the next output sample */
    private nextSlip(): number {
        if (this.used === this.slips.length) { this.slips = this.osc.error(1024); this.used = 0; }
        return this.slips[this.used]! / (2 * Math.PI);
    }

    /**
     * The samples (real or complex, all streams of one length) as read by this clock, and for each output sample the time
     * the clock's error has moved it by, s. A stream that joins late is taken to have been silent until then; one that
     * is left out is silent meanwhile. Once the clock has been off, the streams stay resampled, so that they do not jump
     * when the error goes.
     */
    read(inputs: [string, ndarray][]): { data: ndarray[]; moved: Float64Array } {
        const n = inputs[0]![1].size;
        if (inputs.some(([, x]) => x.size !== n)) throw new Error("bands of different length");
        this.moving ||= this.spec.ppm !== 0 || this.spec.driftPpmPerS !== 0;
        if (!this.moving) {
            this.made += n; this.arrived += n; this.first = this.arrived; this.streams.clear();
            return { data: inputs.map(([, x]) => x), moved: new Float64Array(n) };
        }
        const before = this.arrived - this.first;
        for (const [key, x] of inputs) if (!this.streams.has(key)) this.streams.set(key, { held: new Float64Array(before * x.dtype.ncomp), c: x.dtype.ncomp });
        const given = new Map(inputs);
        for (const [key, s] of this.streams) {
            const merged = new Float64Array((before + n) * s.c);
            merged.set(s.held.subarray(0, before * s.c));
            const x = given.get(key);
            if (x) for (let i = 0; i < n * s.c; i++) merged[before * s.c + i] = x.data[i]!;
            s.held = merged;
        }
        this.arrived += n;
        const out = inputs.map(() => [] as number[]), moved: number[] = [];
        for (;;) {
            const slip = this.nextSlip(), p = this.made + this.sense * slip, i = Math.floor(p), u = p - i;
            if (i + 2 >= this.arrived) break;
            const w = [-u * (u - 1) * (u - 2) / 6, (u + 1) * (u - 1) * (u - 2) / 2, -(u + 1) * u * (u - 2) / 2, (u + 1) * u * (u - 1) / 6];
            inputs.forEach(([key], k) => {
                const { held, c } = this.streams.get(key)!;
                for (let part = 0; part < c; part++) {
                    let v = 0;
                    for (let j = 0; j < 4; j++) {
                        const at = i - 1 + j;
                        if (at >= this.first) v += w[j]! * held[(at - this.first) * c + part]!;
                    }
                    out[k]!.push(v);
                }
            });
            moved.push(this.sense * slip / this.fs);
            this.made++; this.used++;
        }
        const keep = Math.max(this.first, Math.min(this.arrived, Math.floor(this.made + this.sense * this.nextSlip()) - 1));
        for (const s of this.streams.values()) s.held = s.held.slice((keep - this.first) * s.c);
        this.first = keep;
        const data = inputs.map(([key], k) => {
            const y = ndarray._raw(this.streams.get(key)!.c === 2 ? dt.cf64 : dt.f64, [moved.length]);
            y.data.set(out[k]!);
            return y;
        });
        return { data, moved: Float64Array.from(moved) };
    }

    /** the timing error of the next n output samples from the clock's phase noise and spurs, s */
    jitter(n: number): Float64Array {
        return this.osc.noise(n).map(phi => this.sense * phi / (2 * Math.PI * this.fs));
    }
}

export const sampleClocks = (kind: number, sense: 1 | -1) =>
    new UnitOscillator<SampleClock>(kind, (s, fs) => new SampleClock(s, fs, sense), (c, s) => c.retune(s));
export const mixerOscillators = (kind: number) =>
    new UnitOscillator<Oscillator>(kind, (s, fs) => new Oscillator(s, fs), (o, s) => o.retune(s));

/** turns complex samples by `sense` times the oscillator's next phase: error, noise and spurs */
export function rotate(x: ndarray, osc: Oscillator, sense: 1 | -1): ndarray {
    const n = x.size, phi = osc.noise(n), error = osc.error(n), y = x.astype("cf64").copy();
    for (let i = 0; i < n; i++) {
        const a = sense * (phi[i]! + error[i]!), c = Math.cos(a), s = Math.sin(a), re = y.data[2 * i]!, im = y.data[2 * i + 1]!;
        y.data[2 * i] = re * c - im * s; y.data[2 * i + 1] = re * s + im * c;
    }
    return y;
}

/**
 * A sample clock on a spectrum. Its phase noise reaches a signal at f scaled by f / fs; the band is given the share for
 * its rms frequency (`at` gives the frequency the clock acts on for a baseband frequency). The error is left out.
 */
export function clockedPsd(b: PsdBand, spec: OscillatorSpec, fs: number, at: (f: number) => number): PsdBand {
    let x = b;
    const noisy = !!spec.mask || spec.spurs.length > 0;
    if (noisy) {
        const total = psdTotal(b);
        let p = 0, pf = 0;
        for (let k = 0; k < total.length; k++) { p += total[k]!; pf += total[k]! * at(binFreq(b, k)) ** 2; }
        const share = p > 0 ? pf / p / fs ** 2 : 0;
        x = phaseNoisePsd(b, new Oscillator(spec, b.meta.Fs).density(total.length).map(v => v * share));
    }
    if (!noisy && spec.ppm === 0 && spec.driftPpmPerS === 0) return x;
    const approx = noisy ? "clock noise taken at the band's rms frequency" : "clock error is not shown in a spectrum";
    return { ...x, meta: withMeta(x.meta, { tags: { ...x.meta.tags, approx } }) };
}
