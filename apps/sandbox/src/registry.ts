// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Every block the sandbox offers, by name. A graph document refers to a block by `type`; this table says how to build
 * one from plain values, which parameters and extra settings it has, and what kind of data comes out.
 */
import * as block from "@rsl/block";
import * as modem from "@rsl/modem";
import * as rf from "@rsl/rf";
import * as satellite from "@rsl/satellite";
import * as dsp from "@rsl/dsp";
import type { Block, Domain, ParamSpec } from "@rsl/block";

export type Value = number | boolean | string;
export type Params = Record<string, Value>;

/** what blocks of one graph share: the modem's frame format and the station's frequency reference */
export interface Shared { link: modem.LinkFormat; station?: block.ReferenceStation }

/** the palette's groups, in the order they are listed */
export const CATEGORY_ORDER = ["Sources", "Math", "Filters", "Modem transmit", "Modem receive", "Framing", "Oscillators and power", "Converters",
    "Amplifiers", "Passive", "Antennas", "Propagation", "Station reference", "Measure"] as const;
export type Category = (typeof CATEGORY_ORDER)[number];

export interface BlockType {
    type: string;
    label: string;
    category: Category;
    minIn: number;
    maxIn: number;
    /** parameters, as the block class declares them */
    params: ParamSpec[];
    /** settings that are not block parameters (a filter's design, a flag given to the constructor) */
    extra: ParamSpec[];
    /** the data that comes out: a domain, the same as comes in, or "osc": an oscillator, not a signal */
    out: Domain | "same" | "osc";
    /** the data that may go in (only a hint: the blocks themselves refuse what they cannot take) */
    accepts: Domain[];
    /** whether the block follows the graph's shared link settings */
    usesLink: boolean;
    /** whether the block can follow the station's frequency reference */
    usesReference: boolean;
    /** whether the block has an oscillator, whose frequency error is a true value */
    oscillator: boolean;
    /** what the oscillator input takes: "lo" (a mixer's or converter's), "clock" (a data converter's), "reference" (a PLL's) */
    oscIn: OscIn | null;
    /** what the oscillator output is: a local oscillator, a clock, or either (a PLL) */
    oscOut: OscOut | null;
    /** whether the block has a 10 MHz reference input of its own, apart from its oscillator input */
    refIn: boolean;
    /** whether the block has a DC input (a bias-T) */
    dcIn: boolean;
    /** the setting of the unit's frequency that a wired oscillator replaces */
    oscFrequency: string | null;
    /** whether the block takes a list of signals (a node's `signals`) */
    signals: boolean;
    make(params: Params, extra: Params, shared: Shared, signals?: Params[]): Block;
}

type Cls = { new (...a: never[]): Block; params: ParamSpec[]; minIn: number; maxIn: number; accepts: Domain[] };
export type OscIn = "lo" | "clock" | "reference";
export type OscOut = "lo" | "clock" | "any" | "ref10" | "dc";
interface Options {
    label?: string;
    out?: Domain | "same" | "osc";
    oscIn?: OscIn;
    oscOut?: OscOut;
    /** the block has a 10 MHz reference input */
    refIn?: boolean;
    /** the block has a DC input */
    dcIn?: boolean;
    /** the frequency setting that a wired oscillator replaces ("loHz", "ifHz") */
    oscFrequency?: string;
    extra?: ParamSpec[];
    /** the block takes the shared link format first */
    link?: boolean;
    /** the block uses the link format, though it is not passed in the usual way */
    usesLink?: boolean;
    /** the block follows the station's frequency reference */
    reference?: boolean;
    /** the block takes a list of signals after its settings */
    signals?: boolean;
    make?: BlockType["make"];
}

const TYPES = new Map<string, BlockType>();

function add(ns: Record<string, unknown>, name: string, category: Category, o: Options = {}) {
    const C = ns[name] as Cls | undefined;
    if (!C) throw new Error(`registry: no class '${name}'`);
    const plain = o.make ?? (o.signals
        ? (p: Params, _e: Params, _s: Shared, list: Params[] = []) => new (C as never as new (p: Params, l: Params[]) => Block)(p, list)
        : o.link
        ? (p: Params, _e: Params, s: Shared) => new (C as never as new (l: unknown, p: Params) => Block)(s.link, p)
        : (p: Params) => new (C as never as new (p: Params) => Block)(p));
    const make: BlockType["make"] = !o.reference ? plain
        : (p, e, s, l) => { const b = plain(p, e, s, l); (b as unknown as { station?: block.ReferenceStation }).station = s.station!; return b; };
    TYPES.set(name, {
        type: name, label: o.label ?? name, category, minIn: C.minIn, maxIn: C.maxIn, params: C.params, extra: o.extra ?? [],
        out: o.out ?? (C.minIn === 0 ? "baseband" : "same"), accepts: C.accepts, usesLink: !!(o.link || o.usesLink), usesReference: !!o.reference, make,
        oscillator: "oscillatorError" in C.prototype, oscIn: o.oscIn ?? null, oscOut: o.oscOut ?? null, refIn: !!o.refIn, dcIn: !!o.dcIn, oscFrequency: o.oscFrequency ?? null, signals: !!o.signals,
    });
}

const basic = { ...block } as Record<string, unknown>, mdm = { ...modem } as Record<string, unknown>, rfs = { ...rf } as Record<string, unknown>,
    sats = { ...satellite } as Record<string, unknown>;

// ------------------------------------------------------------------ sources and basic blocks
add(basic, "ToneSource", "Sources", { label: "Tone source" });
add(basic, "Jammer", "Sources", { label: "Jammer source" });
add(basic, "Interference", "Sources", { label: "Add jammer" });
add(basic, "ModSource", "Sources", { label: "Modulated source" });
add(basic, "Band", "Sources", { signals: true });
add(sats, "TransponderBlock", "Sources", { label: "Transponder", signals: true });
add(mdm, "BitSource", "Sources", { label: "Bit source", out: "bits" });
add(basic, "Gain", "Math");
add(basic, "Awgn", "Math", { label: "Noise (AWGN)" });
add(basic, "FreqShift", "Math", { label: "Frequency shift" });
add(basic, "Sum", "Math", { label: "Sum" });
add(basic, "Orient", "Math", { label: "Un-invert spectrum" });
add(basic, "Mixer", "Converters", { oscIn: "lo", oscFrequency: "loHz" });
add(basic, "BandFilter", "Filters", { label: "Band filter" });
add(basic, "FIRBlock", "Filters", {
    label: "FIR filter (pulse shape)",
    extra: [
        { name: "shape", level: "basic", label: "Pulse", type: "enum", default: "rrc", options: ["rrc", "rc"] },
        { name: "beta", level: "basic", label: "Roll-off", type: "number", default: 0.35, min: 0, max: 1, step: 0.01 },
        { name: "span", level: "advanced", label: "Length", type: "int", default: 16, min: 2, max: 64, unit: "symbols" },
        { name: "sps", level: "advanced", label: "Samples per symbol", type: "int", default: 8, min: 2, max: 32 },
    ],
    make: (_p, e) => {
        const design = e.shape === "rc" ? dsp.rc : dsp.rrc, sps = Number(e.sps), span = Number(e.span);
        return new block.FIRBlock(design(span * sps + 1, { sps, beta: Number(e.beta) }), e.shape === "rc" ? "Raised cosine" : "Matched filter");
    },
});

// ------------------------------------------------------------------ the modem
add(mdm, "Scrambler", "Modem transmit", { link: true, out: "bits" });
add(mdm, "Encoder", "Modem transmit", { link: true, out: "bits", label: "FEC encoder" });
add(mdm, "Interleaver", "Modem transmit", { link: true, out: "bits" });
add(mdm, "Framer", "Modem transmit", { link: true, out: "bits" });
add(mdm, "Pacer", "Modem transmit", { out: "bits", usesLink: true, make: (_p, _e, s) => new modem.Pacer(s.link) });
add(mdm, "SymbolMapper", "Modem transmit", { link: true, out: "symbols", label: "Symbol mapper" });
add(mdm, "PulseShaper", "Modem transmit", { out: "baseband", label: "Pulse shaper" });
add(mdm, "Impairments", "Modem receive", { out: "baseband", label: "Channel impairments" });
add(mdm, "RxAgc", "Modem receive", { label: "Receive AGC" });
add(mdm, "MatchedFilter", "Modem receive", { out: "baseband", label: "Matched filter" });
add(mdm, "TimingRecovery", "Modem receive", { out: "symbols", label: "Timing recovery" });
add(mdm, "Equalizer", "Modem receive", { link: true, out: "symbols" });
add(mdm, "FrequencyAcquisition", "Modem receive", { link: true, out: "symbols", label: "Frequency acquisition" });
add(mdm, "CarrierRecovery", "Modem receive", { link: true, out: "symbols", label: "Carrier recovery" });
add(mdm, "FrameSync", "Modem receive", { link: true, out: "symbols", label: "Frame sync" });
add(mdm, "Demapper", "Modem receive", {
    out: "soft", usesLink: true,
    extra: [{ name: "differential", level: "advanced", label: "Differential", type: "bool", default: false }],
    make: (p, e, s) => new modem.Demapper(s.link, p, !!e.differential),
});
add(mdm, "Deinterleaver", "Modem receive", { link: true, out: "same" });
add(mdm, "Decoder", "Modem receive", { link: true, out: "bits", label: "FEC decoder" });
add(mdm, "Descrambler", "Modem receive", { link: true, out: "bits" });
add(mdm, "BerMeter", "Measure", { out: "bits", label: "Error meter" });
add(mdm, "PacketSource", "Framing", { out: "bits", label: "Packet source" });
add(mdm, "PacketMeter", "Framing", { out: "bits", label: "Packet meter" });
add(mdm, "Encapsulator", "Framing", { out: "bits", label: "Encapsulator" });
add(mdm, "Deframer", "Framing", { out: "bits", label: "Deframer" });

// ------------------------------------------------------------------ equipment that locks to the station reference
add(basic, "ModulatorReference", "Station reference", { label: "Modulator reference", reference: true, refIn: true });
add(basic, "BucReference", "Station reference", { label: "Up-converter (BUC) reference", reference: true, refIn: true });
add(basic, "LnbReference", "Station reference", { label: "LNB reference", reference: true, refIn: true });
add(basic, "DemodulatorReference", "Station reference", { label: "Demodulator reference", reference: true, refIn: true });

// ------------------------------------------------------------------ oscillators, for the oscillator inputs
add(basic, "LocalOscillator", "Oscillators and power", { label: "Local oscillator / synthesizer", out: "osc", oscOut: "lo" });
add(basic, "ClockGenerator", "Oscillators and power", { label: "Clock generator", out: "osc", oscOut: "clock" });
add(basic, "ReferenceSource", "Oscillators and power", { label: "10 MHz reference source", out: "osc", oscOut: "ref10" });
add(basic, "ReferenceDistribution", "Oscillators and power", { label: "10 MHz distribution amplifier", out: "osc", oscOut: "ref10", refIn: true });
add(basic, "DcSupply", "Oscillators and power", { label: "DC supply", out: "osc", oscOut: "dc" });
add(basic, "Pll", "Oscillators and power", { label: "PLL", out: "osc", oscIn: "reference", oscOut: "any" });

// ------------------------------------------------------------------ RF
add(rfs, "Amplifier", "Amplifiers");
add(rfs, "Converter", "Converters", { label: "Frequency converter", reference: true, refIn: true, oscIn: "lo", oscFrequency: "loHz" });
add(rfs, "Lna", "Amplifiers", { label: "Low-noise amplifier" });
add(rfs, "Sspa", "Amplifiers", { label: "Solid-state power amplifier" });
add(rfs, "Twta", "Amplifiers", { label: "Traveling-wave tube amplifier" });
add(rfs, "Limiter", "Amplifiers");
add(rfs, "Agc", "Amplifiers", { label: "AGC" });
add(rfs, "PowerControl", "Amplifiers", { label: "Open-loop power control" });
add(rfs, "Predistorter", "Amplifiers", {
    label: "Predistorter",
    // the amplifier it linearizes is described by its own settings, copied here: set them as the amplifier's
    extra: rf.Amplifier.params.filter(p => !["linearizer", "linCeilingDb", "linGainErrorDb", "linPhaseErrorDeg", "seed"].includes(p.name))
        .map(p => ({ ...p, name: `amp_${p.name}`, label: `Amplifier: ${p.label}` })),
    make: (p, e) => new rf.Predistorter(new rf.Amplifier(Object.fromEntries(Object.entries(e).filter(([k]) => k.startsWith("amp_")).map(([k, v]) => [k.slice(4), v]))), p),
});
add(rfs, "MemoryPolynomial", "Amplifiers", {
    label: "Memory polynomial",
    // y[n] = sum over taps m and orders k of c[m][k] x[n-m] |x[n-m]|^(2k): three taps of memory, orders 0 and 1
    extra: ([0, 1, 2].flatMap(m => [0, 1].flatMap(k => [["Re", "real"], ["Im", "imaginary"]].map(([part, word]) => ({
        name: `c${m}${k}${part}`, level: "expert" as const, label: `Tap ${m}, order ${2 * k + 1}: ${word} part`, type: "number" as const,
        default: ([[[1, 0], [-0.1, 0.05]], [[0.1, -0.03], [-0.02, 0]], [[0, 0], [0, 0]]] as number[][][])[m]![k]![part === "Re" ? 0 : 1]!, step: 0.01,
    }) as ParamSpec))) as ParamSpec[]).concat([{ name: "taps", level: "advanced" as const, label: "Taps of memory in use", type: "int" as const, default: 2, min: 1, max: 3 }]),
    make: (_p, e) => new rf.MemoryPolynomial(
        [0, 1, 2].slice(0, Number(e.taps)).map(m => [0, 1].map(k => [Number(e[`c${m}${k}Re`]), Number(e[`c${m}${k}Im`])] as [number, number])), "Memory polynomial"),
});
add(rfs, "CrestFactorReduction", "Amplifiers", { label: "Crest factor reduction" });
add(rfs, "Lnb", "Converters", { label: "Low-noise block (LNB)", reference: true, refIn: true, oscIn: "lo", oscFrequency: "loHz" });
add(rfs, "Buc", "Converters", { label: "Block up-converter (BUC)", reference: true, refIn: true, oscIn: "lo", oscFrequency: "loHz" });
add(rfs, "Dac", "Converters", { label: "DAC", refIn: true, out: "same", oscIn: "clock" });
add(rfs, "Adc", "Converters", { label: "ADC", refIn: true, out: "real-if", oscIn: "clock" });
add(rfs, "Ddc", "Converters", { label: "Digital down-converter", refIn: true, out: "baseband", oscIn: "lo", oscFrequency: "ifHz" });
add(rfs, "Duc", "Converters", { label: "Digital up-converter", refIn: true, out: "real-if", oscIn: "lo", oscFrequency: "ifHz" });
add(rfs, "Interpolator", "Converters");
add(rfs, "Decimator", "Converters");
add(rfs, "IfFilter", "Filters", { label: "IF filter" });
add(rfs, "Attenuator", "Passive");
add(basic, "BiasT", "Oscillators and power", { label: "Bias-T", refIn: true, dcIn: true });
add(basic, "DcBlock", "Oscillators and power", { label: "DC block" });
add(rfs, "Isolator", "Passive");
add(rfs, "Circulator", "Passive");
add(rfs, "RfSwitch", "Passive", { label: "RF switch" });
add(rfs, "PhaseShifter", "Passive", { label: "Phase shifter" });
add(rfs, "DummyLoad", "Passive", { label: "Dummy load" });
add(rfs, "Cable", "Passive");
add(rfs, "Waveguide", "Passive");
add(rfs, "Coupler", "Passive");
add(rfs, "Splitter", "Passive");
add(rfs, "PowerCombiner", "Passive", { label: "Power combiner" });
add(rfs, "Mismatch", "Passive");
add(rfs, "GainShape", "Passive", { label: "Gain slope" });
add(rfs, "Diplexer", "Passive");
add(rfs, "ThermalNoise", "Passive", { label: "Thermal noise" });
add(rfs, "Rfof", "Passive", { label: "RF over fiber" });
add(rfs, "PowerMeter", "Measure", { label: "Power meter" });
add(rfs, "FrequencyCounter", "Measure", { label: "Frequency counter" });
add(rfs, "Antenna", "Antennas", { label: "Dish antenna" });
add(rfs, "PolRotation", "Propagation", { label: "Polarization rotation" });
add(rfs, "YagiAntenna", "Antennas", { label: "Yagi antenna" });
add(rfs, "WireAntenna", "Antennas", { label: "Wire antenna" });
add(rfs, "FreeSpacePath", "Propagation", { label: "Free-space path" });
add(rfs, "Atmosphere", "Propagation");
add(rfs, "TwoRayPath", "Propagation", { label: "Two-ray ground path" });
add(rfs, "TerrainPath", "Propagation", { label: "Terrain path" });
add(rfs, "LongPath", "Propagation", { label: "Long path (ground wave)" });
add(rfs, "SkywavePath", "Propagation", { label: "HF skywave path" });
add(rfs, "HfChannel", "Propagation", { label: "HF fading channel" });
add(rfs, "LowElevationMultipath", "Propagation", { label: "Low-elevation multipath" });
add(rfs, "Depolarizer", "Propagation", { label: "Rain depolarization" });
add(rfs, "Ionosphere", "Propagation", { label: "Ionospheric rotation and delay" });

/** blocks that a graph document cannot hold, and why */
export const EXCLUDED: Record<string, string> = {
    Chain: "wraps other blocks",
    ReferencedUnit: "abstract base class",
    UplinkPowerControl: "needs a function that measures the link: use the open-loop power control block, which has the measured fade as a setting",
    AntennaBase: "abstract base class",
    OverGroundAntenna: "abstract base class",
};

/** the list of signals, as one setting for what is locked and what students see */
export const SIGNALS_SETTING: ParamSpec = { name: "signals", level: "basic", label: "Signal list", type: "enum", default: "" };

export const types = (): BlockType[] => [...TYPES.values()];
export const typeOf = (type: string): BlockType | undefined => TYPES.get(type);
export const categories = (): Category[] => CATEGORY_ORDER.filter(c => types().some(t => t.category === c));

/** the blocks the packages export, by class name */
export function exportedBlocks(): string[] {
    const out: string[] = [];
    for (const ns of [block, modem, rf, satellite] as Record<string, unknown>[]) {
        for (const [name, v] of Object.entries(ns)) {
            if (typeof v === "function" && (v as { prototype: unknown }).prototype instanceof block.Block && !/^(Block|Stage|Source)$/.test(name)) out.push(name);
        }
    }
    return [...new Set(out)];
}

/** the settings of a unit's own oscillator, which a wired one replaces */
const OWN_OSCILLATOR = ["ppm", "driftPpmPerS", "phaseNoise", "loType", "spurHz", "spurDbc"];
/** the settings of a block type that go unused once an oscillator is wired to it (none for a PLL: it still has its own) */
export function unusedWhenWired(type: string): string[] {
    const t = TYPES.get(type);
    return t && (t.oscIn === "lo" || t.oscIn === "clock") ? [...OWN_OSCILLATOR, ...(t.oscFrequency ? [t.oscFrequency] : [])] : [];
}

/** whether blocks of a type have an oscillator */
export const hasOscillator = (type: string): boolean => !!TYPES.get(type)?.oscillator;

/** the settings of the shared station reference */
export const REFERENCE_PARAMS: ParamSpec[] = block.ReferenceStation.params;
/** the settings of the shared link format */
export const LINK_PARAMS: ParamSpec[] = modem.LinkFormat.params;
/** builds a link format from settings (throws if one is refused): a check before a change is made */
export const LINK_CHECK = modem.LinkFormat;
