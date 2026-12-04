// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// What the link is made of: its stages, the settings the page offers and their defaults.
import type { ParamSpec } from "@rsl/block";
import * as block from "@rsl/block";
import * as modem from "@rsl/modem";
import * as rf from "@rsl/rf";

export const SYMBOL_RATE = 5e6, DATA_RATE = 5e6, IF_HZ = 70e6, CAPACITY = 1 << 15;
/** modem outputs: sampled IF frequency, interpolation to the DAC rate (at 4 to 16 samples/symbol) and the block up-converter */
export const OUTPUTS: Record<string, { ifHz: number; factor: number; outHz?: number } | null> = {
    "ideal I/Q": null,
    "70 MHz IF": { ifHz: 70e6, factor: 12 },
    "140 MHz IF": { ifHz: 140e6, factor: 24 },
    "L-band (70 MHz IF, up-converted)": { ifHz: 70e6, factor: 12, outHz: 1200e6 },
};
export const PA_REF_DBM = 30;          // level of the pulse shaper output; the amplifier's saturation is set against it

const stationSpec = (name: string) => block.ReferenceStation.params.find(s => s.name === name)!;
/** the offsets the channel and the equipment apply: whole-link items "reading" (the receiver's) and "truth" (as set) */
export const OFFSETS = ["frequency", "phase", "clock"];
/** the stages whose plots carry the actual values */
export const SYNC_STAGES = ["timing", "freq", "carrier"];
/** equipment that takes the station's 10 MHz: [node and stage, name] */
export const UNITS = [["mod", "Modulator"], ["buc", "Up-converter"], ["lnb", "LNB"], ["demod", "Demodulator"]];

/** settings that are not (only) one block parameter: [id, stage, spec] */
type Own = [string, string, Omit<ParamSpec, "name"> | ParamSpec];
export const OWN: Own[] = [
    ...["source", "gpsAntenna", "holdoverHours"].map((name): Own => [`ref.${name}`, "reference", stationSpec(name)]),
    ["rate.hold", "source", { level: "expert", label: "Held constant", type: "enum", default: "symbol rate", options: ["symbol rate", "data rate"] }],
    ["dsc.match", "descrambler", { level: "advanced", label: "Same as the scrambler", type: "bool", default: true }],
    ["mf.match", "mf", { level: "advanced", label: "Same shape as the transmitter", type: "bool", default: true }],
    ["tx.path", "txpath", { level: "advanced", label: "Modem output", type: "enum", default: "ideal I/Q", options: Object.keys(OUTPUTS) }],
    ["if.bits", "if_dac", { level: "advanced", label: "DAC resolution", type: "int", default: 12, min: 2, max: 16, unit: "bits" }],
    ["if.reference", "if_buc", { level: "basic", label: "10 MHz reference", type: "enum", default: "internal", options: ["internal", "external", "unconnected"] }],
    ["if.onLoss", "if_buc", { level: "advanced", label: "Without a reference", type: "enum", default: "mute", options: ["free-run", "mute"] }],
    ["if.filterMHz", "if_filter", { level: "basic", label: "IF filter bandwidth", type: "number", default: 20, min: 2, max: 400, step: 1, unit: "MHz" }],
    ["pa.model", "pa", { level: "basic", label: "Power amplifier", type: "enum", default: "none", options: ["none", "rapp", "saleh"] }],
    ["pa.ibo", "pa", { level: "basic", label: "Input backoff", type: "number", default: 6, min: -3, max: 20, step: 0.5, unit: "dB" }],
];

/** the settings of a unit's oscillator */
const OSCILLATOR = ["ppm", "driftPpmPerS", "phaseNoise", "loType", "spurHz", "spurDbc"];
/** block parameters shown in the page: stage -> [node or "link", parameter names] */
export const EXPOSED: [string, string, string[]][] = [
    ["source", "src", ["pattern"]],
    ["scrambler", "scr", ["type", "perFrame"]],
    ["encoder", "link", ["code", "crc"]],
    ["interleaver", "il", ["enabled"]],
    ["interleaver", "link", ["interleaveDepth"]],
    ["framer", "link", ["infoBits", "syncSymbols"]],
    ["mapper", "link", ["modulation"]],
    ["mapper", "map", ["differential"]],
    ["shaper", "shp", ["shape", "beta", "bt", "sps"]],
    ["mod", "mod", ["reference", "freeRunPpm", "onLoss", "oscillatorHz", "clock", ...OSCILLATOR, "iqGainDb", "iqPhaseDeg", "loLeakDbm"]],
    ["buc", "buc", ["reference", "freeRunPpm", "onLoss", "oscillatorHz", ...OSCILLATOR]],
    ["lnb", "lnb", ["reference", "freeRunPpm", "onLoss", "oscillatorHz", ...OSCILLATOR]],
    ["demod", "demod", ["reference", "freeRunPpm", "onLoss", "oscillatorHz", "clock", ...OSCILLATOR, "iqGainDb", "iqPhaseDeg", "dcDbm"]],
    ["pa", "pa", ["linearizer", "linGainErrorDb", "linPhaseErrorDeg"]],
    ["filter", "filt", ["bandwidthHz", "order", "edgeDelayNs", "rippleNs", "rippleCycles"]],
    ["channel", "chan", ["noise", "esn0Db", "freqOffset", "phaseDeg", "clockPpm", "echoDb", "echoSymbols", "burstSymbols", "burstPeriod"]],
    ["mf", "mf", ["enabled", "shape", "beta"]],
    ["equalizer", "eq", ["enabled", "mode", "taps", "mu"]],
    ["timing", "tim", ["enabled", "detector", "gain", "offset"]],
    ["freq", "fa", ["enabled", "window", "track"]],
    ["carrier", "car", ["enabled", "bandwidth"]],
    ["framesync", "fs", ["enabled", "threshold", "phase", "scale"]],
    ["demapper", "dem", ["hard"]],
    ["deinterleaver", "dil", ["enabled"]],
    ["decoder", "dec", ["soft"]],
    ["descrambler", "dsc", ["type", "perFrame", "offset"]],
];
/** these take effect while running; anything else rebuilds the link */
const LIVE = new Set(["pa.ibo", "pa.linearizer", "pa.linGainErrorDb", "pa.linPhaseErrorDeg", "chan.noise", "chan.esn0Db",
    "chan.freqOffset", "chan.phaseDeg", "chan.clockPpm", "chan.echoDb", "chan.echoSymbols", "chan.burstSymbols", "chan.burstPeriod",
    "car.bandwidth", "fs.threshold", "tim.enabled", "tim.gain", "fa.enabled", "car.enabled",
    "ref.source", "ref.gpsAntenna", "ref.holdoverHours", "if.reference", "if.onLoss"]);
export const isReference = (id: string) => /^(ref|mod|buc|lnb|demod)\.|^if\.(reference|onLoss)$/.test(id);
/** every setting of the reference and of the units that take it changes while running */
export const live = (id: string) => LIVE.has(id) || isReference(id);
/** full steps after frame sync returns that are left out of the error counts: the error meter has to line up again */
export const RELOCK_STEPS = 10;
/** full steps after a live change whose bits may still show the old setting */
export const SETTLE_STEPS = 3;
/** steps before the link has settled enough for a goal to say anything */
export const WARM_STEPS = 12;
// random data: a PRBS source can line up with a scrambler sequence of the same family and hide its errors
export const DEFAULTS: Record<string, number | boolean | string> = { "chan.esn0Db": 20, "shp.sps": 8, "scr.type": "additive dvb", "src.pattern": "random",
    "eq.enabled": false, "filt.bandwidthHz": 60e6 };

/** [stage id, side, name, node whose output it shows] */
export const STAGES: [string, string, string, string | null][] = [
    ["reference", "tx", "10 MHz reference", "demod"],
    ["source", "tx", "Data", "src"], ["scrambler", "tx", "Scrambler", "scr"], ["encoder", "tx", "FEC encoder", "enc"],
    ["interleaver", "tx", "Interleaver", "il"], ["framer", "tx", "Framer", "frm"], ["mapper", "tx", "Symbol mapper", "map"],
    ["shaper", "tx", "Pulse shaping", "shp"], ["mod", "tx", "Modulator", "mod"], ["txpath", "tx", "Modem output", null],
    ["buc", "tx", "Up-converter", "buc"], ["pa", "tx", "Power amplifier", "pa"],
    ["filter", "channel", "Channel filter", "filt"], ["channel", "channel", "Channel", "chan"],
    ["lnb", "rx", "LNB", "lnb"], ["demod", "rx", "Demodulator", "demod"], ["agc", "rx", "AGC", "agc"], ["mf", "rx", "Matched filter", "mf"], ["timing", "rx", "Timing recovery", "tim"], ["equalizer", "rx", "Equalizer", "eq"],
    ["freq", "rx", "Frequency acquisition", "fa"], ["carrier", "rx", "Carrier recovery", "car"], ["framesync", "rx", "Frame sync", "fs"],
    ["demapper", "rx", "Demapper", "dem"], ["deinterleaver", "rx", "De-interleaver", "dil"], ["decoder", "rx", "FEC decoder", "dec"],
    ["descrambler", "rx", "Descrambler", "dsc"], ["ber", "rx", "Bit errors", "ber"],
];
export const IF_STAGES: [string, string, string, string][] = [   // the last one only for the L-band output
    ["if_up", "tx", "Interpolator", "if_up"], ["if_duc", "tx", "Digital up-converter", "if_duc"], ["if_dac", "tx", "DAC", "if_dac"],
    ["if_filter", "tx", "IF filter", "if_filter"], ["if_ddc", "tx", "IF to envelope", "if_dec"], ["if_buc", "tx", "Block up-converter", "if_buc"],
];

export const classes = {
    mod: block.ModulatorReference, buc: block.BucReference, lnb: block.LnbReference, demod: block.DemodulatorReference,
    src: modem.BitSource, scr: modem.Scrambler, il: modem.Interleaver, map: modem.SymbolMapper, shp: modem.PulseShaper,
    pa: rf.Amplifier, filt: block.BandFilter, chan: modem.Impairments, eq: modem.Equalizer, mf: modem.MatchedFilter, tim: modem.TimingRecovery, fa: modem.FrequencyAcquisition,
    car: modem.CarrierRecovery, fs: modem.FrameSync, dem: modem.Demapper, dil: modem.Deinterleaver, dec: modem.Decoder, dsc: modem.Descrambler,
};
