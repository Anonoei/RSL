// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** A bent-pipe transponder with traffic of its own, as one block. */
import { RNG } from "@rsl/dsp";
import { ndarray, dt } from "@rsl/ndarray";
import { Block, Band, BandSignal, Awgn, BandFilter, Description, ParamSpec, Frame, Scene, PsdScene, combinePsd, makeMeta, withMeta } from "@rsl/block";
import { Amplifier } from "@rsl/rf";
import { makeCarriers } from "./carriers";
import { scheduledDrive } from "./operating-point";
import type { Transponder } from "./transponder-plan";

const undb = (x: number) => 10 ** (x / 10);

/**
 * The traffic an operator might have scheduled in a transponder `bandwidthHz` wide, as signals at their input power,
 * where 0 dBm saturates the transponder. Some seeds give a vacant one.
 */
export function transponderTraffic(seed: number, bandwidthHz: number): BandSignal[] {
    const carriers = makeCarriers(new RNG(seed), "tp", bandwidthHz);
    const drive = scheduledDrive({ carriers } as Transponder), nominal = carriers.reduce((a, c) => a + undb(c.powerDb), 0);
    return carriers.map(c => ({
        kind: c.symbolRate ? "modulated" : "tone", offsetHz: c.offsetHz, widthHz: c.symbolRate ? c.symbolRate * (1 + c.rolloff) : 1,
        beta: c.rolloff, powerDbm: 10 * Math.log10(drive * undb(c.powerDb) / nominal),
        ...(c.burst ? { duty: c.burst.duty, periodS: c.burst.periodS } : {}),
        ...(c.drift ? { driftHz: c.drift.ampHz, driftPeriodS: c.drift.periodS } : {}),
    }));
}

/**
 * Its traffic and any uplink on the input are added with the receiver's noise, compressed by a traveling-wave tube and
 * filtered to the channel. The output is the downlink. An input has to be sampled at `Fs` and sit at the uplink
 * frequency; its power counts against `satInDbm`.
 */
export class TransponderBlock extends Block {
    static override minIn = 0;
    static override maxIn = 1;
    static override params: ParamSpec[] = [
        { name: "downlinkHz", level: "basic", label: "Downlink center frequency", type: "number", default: 11.8e9, unit: "Hz", min: 0 },
        { name: "translationHz", level: "advanced", label: "Uplink minus downlink", type: "number", default: 2.3e9, unit: "Hz" },
        { name: "bandwidthHz", level: "basic", label: "Channel bandwidth", type: "number", default: 36e6, unit: "Hz", min: 1 },
        { name: "Fs", level: "expert", label: "Sample rate", type: "number", default: 40e6, unit: "Hz", min: 1 },
        { name: "traffic", level: "basic", label: "Random traffic", type: "bool", default: true },
        { name: "seed", level: "basic", label: "Traffic seed", type: "int", default: 5, min: 0 },
        { name: "satInDbm", level: "advanced", label: "Uplink power that saturates it", type: "number", default: 0, unit: "dBm" },
        { name: "satOutDbm", level: "basic", label: "Saturated output power", type: "number", default: 50, unit: "dBm" },
        { name: "noiseDb", level: "advanced", label: "Receiver noise, against saturation", type: "number", default: -25, unit: "dB", max: 0 },
    ];

    private listed: Partial<BandSignal>[];
    private parts: { source: Band; noise: Awgn; tube: Amplifier; filter: BandFilter } | null = null;
    private pos = 0;
    constructor(params: Record<string, number | boolean | string> = {}, signals: Partial<BandSignal>[] = []) {
        super(params);
        this.listed = signals;
        this.parts = null;
        this.chain();               // refuses a bad signal now rather than at the first step
    }
    reset() { this.parts = null; this.pos = 0; }
    protected override onParam() { this.parts = null; }

    private chain() {
        if (this.parts) return this.parts;
        const traffic = this.params.traffic ? transponderTraffic(this.num("seed"), this.num("bandwidthHz")) : [];
        return this.parts = {
            source: new Band({ Fs: this.num("Fs"), fc: this.num("downlinkHz"), count: 0, seed: this.num("seed") }, [...traffic, ...this.listed]),
            noise: new Awgn({ noiseDbm: this.num("noiseDb"), seed: this.num("seed") + 1 }),
            tube: new Amplifier({ model: "saleh", satInDbm: 0, psatDbm: this.num("satOutDbm"), nfDb: 0 }),
            filter: new BandFilter({ centerHz: this.num("downlinkHz"), bandwidthHz: 1.03 * this.num("bandwidthHz"), order: 8, insertionLossDb: 0 }),
        };
    }

    /** the uplink moved to the downlink's window, scaled so that 0 dBm saturates */
    private uplink(f: Frame): Frame {
        const m = f.meta, want = this.num("downlinkHz") + this.num("translationHz");
        if (m.domain !== "baseband") throw new Error(`TransponderBlock takes baseband input, not ${m.domain}`);
        if (Math.abs(m.Fs - this.num("Fs")) > 1e-6 * m.Fs) throw new Error(`TransponderBlock: the uplink is sampled at ${m.Fs} Hz and has to be at ${this.num("Fs")} Hz`);
        if (Math.abs(m.fc - want) > 1) throw new Error(`TransponderBlock: the uplink is at ${m.fc} Hz and has to be at ${want} Hz`);
        return { data: f.data.mul(10 ** (-this.num("satInDbm") / 20)), meta: withMeta(m, { fc: this.num("downlinkHz") }) };
    }

    process(inputs: Scene[], n: number): Scene {
        const { source, noise, tube, filter } = this.chain(), up = inputs[0]?.map(f => this.uplink(f));
        const length = up ? up[0]?.data.size ?? 0 : n;
        // a source rebuilt by a change of settings carries on at the same instant
        source.seek(this.pos);
        const own = source.generate(length), sum = ndarray._raw(dt.cf32, [length]);
        sum.data.set(own.data.data as Float32Array);
        for (const f of up ?? []) {
            const x = f.data.astype("cf32").data;
            for (let i = 0; i < 2 * length; i++) sum.data[i] = sum.data[i]! + x[i]!;
        }
        this.pos += length;
        return filter.process([tube.process([noise.process([[{ data: sum, meta: own.meta }]])])]);
    }

    override psd(inputs: PsdScene[], bins: number): PsdScene {
        const { source, noise, tube, filter } = this.chain();
        const own = source.psd([], bins), up = (inputs[0] ?? []).map(b => {
            const g = 10 ** (-this.num("satInDbm") / 10);
            this.uplink({ data: ndarray._raw(dt.cf32, [0]), meta: b.meta });        // the same checks
            return { ...b, meta: makeMeta({ ...b.meta, fc: this.num("downlinkHz") }), signal: b.signal.map(v => v * g),
                distortion: b.distortion.map(v => v * g), noise: b.noise.map(v => v * g) };
        });
        return filter.psd([tube.psd([noise.psd([combinePsd([...own, ...up])], bins)], bins)], bins);
    }

    describe(): Description {
        return {
            name: "Transponder",
            summary: "A satellite's bent pipe with traffic on it. Anything on the input joins the traffic as an uplink, drives the tube toward saturation with the rest, and comes out on the downlink, with intermodulation between them.",
            equations: ["f_down = f_up - translation", "tube: Saleh, saturating at an input of satInDbm"],
        };
    }
}
