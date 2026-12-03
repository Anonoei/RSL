// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * The settings of a piece of ready-made equipment as a whole (a receive modem's carrier frequency and sample rate, say).
 * Each one stands for settings of the parts, which stay ordinary blocks: setting it writes them.
 */
import type { GraphDoc } from "./doc";
import type { Params, Value } from "./registry";

export interface GroupSetting {
    name: string; label: string; unit?: string; min?: number;
    type: "number" | "bool";
    default: number | boolean;
    /** the part settings it writes, as "part.param" */
    writes: string[];
    /** the value written to each (by default the value itself), from all the equipment's settings */
    to?: (all: Record<string, number>, write: string) => Value;
    /** where its value is read back from (by default the first it writes); absent for one no part holds as it is */
    read?: string | null;
}

const num = (name: string, label: string, def: number, writes: string[], more: Partial<GroupSetting> = {}): GroupSetting =>
    ({ name, label, type: "number", default: def, writes, ...more });
const hz = (name: string, label: string, def: number, writes: string[], more: Partial<GroupSetting> = {}) => num(name, label, def, writes, { unit: "Hz", min: 0, ...more });

/** where a carrier lands when sampled at `rate`: what the down-converter has to be tuned to */
const alias = (fc: number, rate: number) => rate > 0 ? ((fc % rate) + rate) % rate : fc;

/** the first IF inside a modem */
const IF_HZ = 70e6;

const receive: GroupSetting[] = [
    hz("carrierHz", "Input (L-band) frequency", 1.2e9, ["sel.centerHz", "tuner.loHz"], { read: "sel.centerHz", to: (v, w) => w === "tuner.loHz" ? v.carrierHz! - IF_HZ : v.carrierHz! }),
    hz("sampleRateHz", "ADC sample rate (the signal's)", 40e6, ["adc.sampleRateHz", "ddc.ifHz"], { min: 1, to: (v, w) => w === "ddc.ifHz" ? alias(IF_HZ, v.sampleRateHz!) : v.sampleRateHz! }),
    hz("bandwidthHz", "Channel bandwidth", 10e6, ["ddc.bandwidthHz"], { min: 1 }),
    num("levelDbm", "Level into the ADC", -12, ["ifagc.targetDbm"], { unit: "dBm" }),
    num("adcBits", "ADC resolution", 12, ["adc.bits"], { unit: "bits", min: 1 }),
    { name: "equalizer", label: "Equalizer", type: "bool", default: false, writes: ["eq.enabled"] },
];
const transmit = (powerDbm: number): GroupSetting[] => [
    hz("carrierHz", "Output (L-band) frequency", 1.2e9, ["up.loHz"], { read: null, to: (v) => v.carrierHz! - IF_HZ }),
    num("powerDbm", "Output power", powerDbm, ["shape.powerDbm"], { unit: "dBm" }),
    num("dacBits", "DAC resolution", 12, ["dac.bits"], { unit: "bits", min: 1 }),
];
const path = (distanceM: number, gasDb: number): GroupSetting[] => [
    num("distanceM", "Distance", distanceM, ["fspl.distanceM"], { unit: "m", min: 1 }),
    num("gasDb", "Gas loss", gasDb, ["atm.gasDb"], { unit: "dB", min: 0 }),
];

/** by library item */
export const GROUP_SETTINGS: Record<string, GroupSetting[]> = {
    modulator: transmit(0),
    demodulator: receive,
    modemtx: [num("bitRate", "Bit rate", 9653679.65368, ["src.bitRate"], { unit: "bit/s", min: 1 }), ...transmit(-2)],
    modemrx: receive,
    buc: [hz("loHz", "Oscillator frequency", 13.05e9, ["up.loHz"]), hz("rfHz", "Filter center", 14.25e9, ["filt.centerHz"]), num("gainDb", "Amplifier gain", 40, ["pa.gainDb"], { unit: "dB" })],
    lnb: [hz("loHz", "Oscillator frequency", 10.75e9, ["down.loHz"]), hz("rfHz", "Filter center", 11.95e9, ["filt.centerHz"]), num("gainDb", "Amplifier gain", 30, ["lna.gainDb"], { unit: "dB" })],
    repeater: [hz("loHz", "Translation frequency", 2.55e9, ["xlat.loHz"]), hz("channelHz", "Channel center", 11.7e9, ["chan.centerHz"]), hz("bandwidthHz", "Channel bandwidth", 36e6, ["chan.bandwidthHz"], { min: 1 })],
    txpath: [
        hz("rfHz", "Transmit (RF) frequency", 14.25e9, ["up.loHz", "filt.centerHz"], { read: "filt.centerHz", to: (v, w) => w === "up.loHz" ? v.rfHz! - v.ifHz! : v.rfHz! }),
        hz("ifHz", "Input (L-band) frequency", 1.2e9, ["up.loHz"], { read: null, to: (v) => v.rfHz! - v.ifHz! }),
        num("gainDb", "Amplifier gain", 40, ["pa.gainDb"], { unit: "dB" }),
        num("psatDbm", "Saturated power", 46, ["pa.psatDbm"], { unit: "dBm" }),
        num("diameterM", "Dish diameter", 3, ["ant.diameterM"], { unit: "m", min: 0.01 }),
    ],
    uplink: path(37577388.2054, 0.3),
    downlink: path(37314402.9126, 0.2),
    satellite: [
        hz("upHz", "Uplink frequency", 14.25e9, ["rxfilt.centerHz", "xlat.loHz"], { read: "rxfilt.centerHz", to: (v, w) => w === "xlat.loHz" ? v.upHz! - v.downHz! : v.upHz! }),
        hz("downHz", "Downlink frequency", 11.95e9, ["imux.centerHz", "omux.centerHz", "xlat.loHz"], { read: "omux.centerHz", to: (v, w) => w === "xlat.loHz" ? v.upHz! - v.downHz! : v.downHz! }),
        hz("bandwidthHz", "Channel bandwidth", 39.6e6, ["imux.bandwidthHz", "omux.bandwidthHz"], { min: 1 }),
        num("gainDb", "TWTA gain", 40, ["twta.gainDb"], { unit: "dB" }),
        num("psatDbm", "Saturated power", 50, ["twta.psatDbm"], { unit: "dBm" }),
    ],
    rxpath: [
        hz("rfHz", "Receive (RF) frequency", 11.95e9, ["filt.centerHz", "down.loHz"], { read: "filt.centerHz", to: (v, w) => w === "down.loHz" ? v.rfHz! - v.ifHz! : v.rfHz! }),
        hz("ifHz", "Output (L-band) frequency", 1.2e9, ["down.loHz"], { read: null, to: (v) => v.rfHz! - v.ifHz! }),
        num("diameterM", "Dish diameter", 1.2, ["ant.diameterM"], { unit: "m", min: 0.01 }),
        num("gainDb", "LNA gain", 40, ["lna.gainDb"], { unit: "dB" }),
        num("nfDb", "LNA noise figure", 1, ["lna.nfDb"], { unit: "dB", min: 0 }),
    ],
};

/** the settings of a group, if it came from the library */
export const groupSettings = (doc: GraphDoc, group: string): GroupSetting[] => GROUP_SETTINGS[doc.groups.find(g => g.id === group)?.item ?? ""] ?? [];

/** the node and parameter a write goes to; null if that part has been removed */
const target = (doc: GraphDoc, group: string, write: string) => {
    const [part, param] = write.split(".") as [string, string], node = doc.nodes.find(n => n.id === `${group}_${part}` && n.group === group);
    return node ? { node, param } : null;
};
/** the block settings ("block.param") a group setting changes */
export const groupTargets = (doc: GraphDoc, group: string, s: GroupSetting): { node: string; param: string }[] =>
    s.writes.flatMap(w => { const t = target(doc, group, w); return t ? [{ node: t.node.id, param: t.param }] : []; });

/** a group setting's value now: the part's own where one holds it (it may have been changed there), else what was set */
export function groupValue(doc: GraphDoc, group: string, s: GroupSetting): number | boolean {
    const g = doc.groups.find(x => x.id === group)!, t = s.read === null ? null : target(doc, group, s.read ?? s.writes[0]!);
    return ((t && (t.node.params as Params)[t.param]) ?? g.settings?.[s.name] ?? s.default) as number | boolean;
}

/** sets one: writes the parts' settings (the graph has to be built again) */
export function setGroupSetting(doc: GraphDoc, group: string, name: string, value: number | boolean): void {
    const g = doc.groups.find(x => x.id === group), list = groupSettings(doc, group), s = list.find(x => x.name === name);
    if (!g || !s) throw new Error(`no setting '${name}' for group '${group}'`);
    if (s.type === "number" && !(Number.isFinite(value) && (value as number) >= (s.min ?? -Infinity))) throw new Error(`${s.label}: not a usable value`);
    const all = Object.fromEntries(list.map(x => [x.name, groupValue(doc, group, x)])) as Record<string, number>;
    all[name] = value as number;
    (g.settings ??= {})[name] = value;
    for (const w of s.writes) {
        const t = target(doc, group, w);
        if (t) t.node.params[t.param] = s.to ? s.to(all, w) : value;
    }
}
