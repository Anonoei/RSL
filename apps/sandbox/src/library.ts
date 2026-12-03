// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Ready-made equipment: a chain of ordinary blocks that stands for one unit of a station, so that a scenario can use a
 * modem, an up-converter, an LNB or a repeater as one box, and a class can open the box (or have it sealed) to find what
 * is inside. Every part is still run: a group is a way of showing and hiding, not a different model.
 */
import { GraphDoc, GroupDoc, NodeDoc, EdgeDoc } from "./doc";
import { typeOf } from "./registry";
import type { Params } from "./registry";
import { setHideAll } from "@rsl/block";
import type { Visibility } from "@rsl/block";

interface Part {
    id: string; type: string; params?: Params; label?: string;
    /** the parts that feed its inputs, in port order (by default the part before it) */
    from?: string[];
    /** takes the transmitted bits of a transmit modem already in the graph on its first input; left out when there is none */
    reference?: boolean;
    /** its 10 MHz reference input is wired to the station's reference source, which is added if there is none */
    ref10?: boolean;
}
export interface LibraryItem {
    id: string;
    label: string;
    summary: string;
    /** the parts, in signal order: the first takes the signal in, and the last (bar a reference taker) puts it out */
    parts: Part[];
}

/** the L band a modem and the outdoor units meet at, and the first IF inside a modem */
const L_BAND_HZ = 1.2e9, IF_HZ = 70e6;

/**
 * The way into a receive modem: tune from L band to 70 MHz, level it, sample it and bring the samples back to I and Q
 * (sampling at 40 MHz puts 70 MHz at 30 MHz).
 */
const DIGITIZER: Part[] = [{ id: "sel", type: "BandFilter", label: "L-band input filter", params: { centerHz: L_BAND_HZ, bandwidthHz: 60e6, insertionLossDb: 0 } },
    { id: "tuner", type: "Converter", label: "Tuner", params: { direction: "down", loHz: L_BAND_HZ - IF_HZ, gainDb: 0, nfDb: 10, reference: "external" }, ref10: true },
    { id: "ifagc", type: "Agc", label: "IF AGC", params: { targetDbm: -12 } },
    { id: "adc", type: "Adc", label: "ADC", params: { sampleRateHz: 40e6 }, ref10: true },
    { id: "ddc", type: "Ddc", label: "Digital down-converter", params: { ifHz: 30e6, bandwidthHz: 10e6 }, ref10: true }];

/** the way out of a transmit modem: from the DAC's 70 MHz up to L band */
const TO_L_BAND: Part = { id: "up", type: "Converter", label: "L-band up-converter", params: { direction: "up", loHz: L_BAND_HZ - IF_HZ, gainDb: 0, nfDb: 10, reference: "external" }, ref10: true };

export const LIBRARY: LibraryItem[] = [
    {
        id: "modulator", label: "Modulator", summary: "Shapes symbols into a carrier, converts it with a DAC and puts it out at L band.",
        parts: [{ id: "map", type: "SymbolMapper", label: "Symbol mapper" }, { id: "shape", type: "PulseShaper", label: "Pulse shaper", params: { sps: 8, fc: 70e6, powerDbm: 0 } },
            { id: "dac", type: "Dac", label: "DAC", params: { images: 0, zoh: false }, ref10: true }, TO_L_BAND],
    },
    {
        id: "demodulator", label: "Demodulator", summary: "Receives an L-band carrier and puts out soft bit values. The signal must be sampled at 40 MHz.",
        parts: [...DIGITIZER, { id: "agc", type: "RxAgc", label: "AGC" }, { id: "mf", type: "MatchedFilter", label: "Matched filter" },
            { id: "tim", type: "TimingRecovery", label: "Timing recovery" }, { id: "eq", type: "Equalizer", params: { enabled: false } }, { id: "fa", type: "FrequencyAcquisition", label: "Frequency acquisition" },
            { id: "car", type: "CarrierRecovery", label: "Carrier recovery" }, { id: "fs", type: "FrameSync", label: "Frame sync" }, { id: "dem", type: "Demapper" }],
    },
    {
        id: "buc", label: "Up-converter (BUC)", summary: "Takes an L-band carrier up to the Ku transmit band, filters it and amplifies it.",
        parts: [{ id: "up", type: "Converter", label: "Up-converter", params: { direction: "up", loHz: 13.05e9, gainDb: 0, nfDb: 10, reference: "external" }, ref10: true },
            { id: "filt", type: "BandFilter", label: "RF filter", params: { centerHz: 14.25e9, bandwidthHz: 500e6, insertionLossDb: 1 } },
            { id: "pa", type: "Sspa", label: "Power amplifier", params: { gainDb: 40, psatDbm: 43 } }],
    },
    {
        id: "lnb", label: "Low-noise block (LNB)", summary: "Amplifies the weak satellite signal with little added noise and brings it down to L band.",
        parts: [{ id: "lna", type: "Lna", label: "Low-noise amplifier" }, { id: "filt", type: "BandFilter", label: "RF filter", params: { centerHz: 11.95e9, bandwidthHz: 500e6, insertionLossDb: 0.5 } },
            { id: "down", type: "Converter", label: "Down-converter", params: { direction: "down", loHz: 10.75e9, gainDb: 0, nfDb: 8, reference: "external" }, ref10: true }],
    },
    {
        id: "repeater", label: "Repeater (transponder)", summary: "Receives a channel, moves it to another frequency, filters it and amplifies it for retransmission.",
        parts: [{ id: "lna", type: "Lna", label: "Receive amplifier" }, { id: "xlat", type: "Converter", label: "Translator", params: { direction: "down", loHz: 2.55e9, gainDb: 0, nfDb: 10, reference: "internal" } },
            { id: "chan", type: "BandFilter", label: "Channel filter", params: { centerHz: 11.7e9, bandwidthHz: 36e6, insertionLossDb: 1 } },
            { id: "twt", type: "Twta", label: "Power amplifier", params: { gainDb: 60, psatDbm: 50 } }],
    },
    {
        id: "modemtx", label: "Modem (transmit)", summary: "Codes, frames and shapes a bit stream, and puts it out as a carrier at L band.",
        parts: [{ id: "src", type: "BitSource", label: "Bit source", params: { pattern: "random", bitRate: 9653679.65368 } },
            { id: "scr", type: "Scrambler", params: { type: "additive dvb" } }, { id: "enc", type: "Encoder", label: "FEC encoder" }, { id: "il", type: "Interleaver" }, { id: "frm", type: "Framer" },
            { id: "pace", type: "Pacer", from: ["src", "frm"] }, { id: "map", type: "SymbolMapper", label: "Symbol mapper" },
            { id: "shape", type: "PulseShaper", label: "Pulse shaper", params: { sps: 8, fc: 70e6, powerDbm: -2 } },
            { id: "dac", type: "Dac", label: "DAC", params: { images: 0, zoh: false }, ref10: true }, TO_L_BAND],
    },
    {
        id: "modemrx", label: "Modem (receive)", summary: "Receives an L-band carrier, demodulates it, corrects errors and puts out bits. The signal must be sampled at 40 MHz. If the graph has a transmit modem, an error meter compares the two.",
        parts: [...DIGITIZER, { id: "agc", type: "RxAgc", label: "AGC" }, { id: "mf", type: "MatchedFilter", label: "Matched filter" },
            { id: "tim", type: "TimingRecovery", label: "Timing recovery" }, { id: "eq", type: "Equalizer", params: { enabled: false } }, { id: "fa", type: "FrequencyAcquisition", label: "Frequency acquisition" },
            { id: "car", type: "CarrierRecovery", label: "Carrier recovery" }, { id: "fs", type: "FrameSync", label: "Frame sync" }, { id: "dem", type: "Demapper" },
            { id: "dil", type: "Deinterleaver" }, { id: "dec", type: "Decoder", label: "FEC decoder" }, { id: "dsc", type: "Descrambler", params: { type: "additive dvb" } },
            { id: "ber", type: "BerMeter", label: "Error meter", from: ["dsc"], reference: true }],
    },
    {
        id: "txpath", label: "Transmit path", summary: "The transmit side of a ground station: up-converter from L band to 14.25 GHz, filter, power amplifier and dish.",
        parts: [{ id: "up", type: "Converter", label: "Up-converter", params: { direction: "up", loHz: 13.05e9, gainDb: 0, nfDb: 10, phaseNoise: false }, ref10: true },
            { id: "filt", type: "BandFilter", label: "RF filter", params: { centerHz: 14.25e9, bandwidthHz: 39.6e6, insertionLossDb: 1 } },
            { id: "pa", type: "Amplifier", label: "Power amplifier", params: { model: "rapp", gainDb: 40, psatDbm: 46, smoothness: 2, nfDb: 0 } },
            { id: "ant", type: "Antenna", label: "Ground dish", params: { role: "tx", diameterM: 3, tiltDeg: 0 } }],
    },
    {
        id: "uplink", label: "Uplink", summary: "Free space and atmosphere on the way up to a geostationary satellite.",
        parts: [{ id: "fspl", type: "FreeSpacePath", label: "Free space", params: { distanceM: 37577388.2054 } }, { id: "atm", type: "Atmosphere", params: { gasDb: 0.3 } }],
    },
    {
        id: "satellite", label: "Satellite (bent pipe)", summary: "A transponder that receives at 14.25 GHz, converts to 11.95 GHz, amplifies and retransmits.",
        parts: [{ id: "rxant", type: "Antenna", label: "Receive dish", params: { role: "rx", diameterM: 0.3, antennaTempK: 290 } },
            { id: "rxfilt", type: "BandFilter", label: "Receive band filter", params: { centerHz: 14.25e9, bandwidthHz: 500e6, insertionLossDb: 1, order: 4, physTempK: 290 } },
            { id: "lna", type: "Amplifier", label: "LNA", params: { model: "cubic", gainDb: 30, nfDb: 1.5, p1dbDbm: 20 } },
            { id: "xlat", type: "Converter", label: "Translator", params: { direction: "down", loHz: 2.3e9, nfDb: 8, gainDb: 0, phaseNoise: false } },
            { id: "imux", type: "BandFilter", label: "Input multiplexer (IMUX)", params: { centerHz: 11.95e9, bandwidthHz: 39.6e6, insertionLossDb: 1, order: 4, physTempK: 290 } },
            { id: "alc", type: "Agc", label: "ALC", params: { targetDbm: -9, rate: 0.002 } },
            { id: "twta", type: "Amplifier", label: "TWTA", params: { model: "saleh", gainDb: 40, satInDbm: 0, psatDbm: 50, nfDb: 5 } },
            { id: "omux", type: "BandFilter", label: "Output filter (OMUX)", params: { centerHz: 11.95e9, bandwidthHz: 39.6e6, insertionLossDb: 1, order: 4, physTempK: 290 } },
            { id: "txant", type: "Antenna", label: "Transmit dish", params: { role: "tx", diameterM: 0.35, tiltDeg: 90 } }],
    },
    {
        id: "downlink", label: "Downlink", summary: "Free space and atmosphere on the way down from a geostationary satellite.",
        parts: [{ id: "fspl", type: "FreeSpacePath", label: "Free space", params: { distanceM: 37314402.9126 } }, { id: "atm", type: "Atmosphere", params: { gasDb: 0.2 } }],
    },
    {
        id: "rxpath", label: "Receive path", summary: "The receive side of a ground station: dish, low-noise amplifier, filter and down-converter to L band.",
        parts: [{ id: "ant", type: "Antenna", label: "Ground dish", params: { role: "rx", diameterM: 1.2, tiltDeg: 90, antennaTempK: 40 } },
            { id: "lna", type: "Lna", label: "Low-noise amplifier", params: { gainDb: 40, nfDb: 1 } },
            { id: "filt", type: "BandFilter", label: "RF filter", params: { centerHz: 11.95e9, bandwidthHz: 39.6e6, insertionLossDb: 0.5 } },
            { id: "down", type: "Converter", label: "Down-converter", params: { direction: "down", loHz: 10.75e9, gainDb: 0, nfDb: 12, phaseNoise: false }, ref10: true }],
    },
];

export interface Inserted { group: string; input: string; output: string; ids: string[] }

/**
 * Adds a library item to a document, as a group of its own, left collapsed or not. Its nodes get names that no other
 * block has. `at` is where the first part goes.
 */
export function insertLibrary(doc: GraphDoc, itemId: string, at: { x: number; y: number }, opts: { collapsed?: boolean; name?: string } = {}): Inserted {
    const item = LIBRARY.find(i => i.id === itemId);
    if (!item) throw new Error(`no library item '${itemId}'`);
    const taken = new Set([...doc.nodes.map(n => n.id), ...doc.groups.map(g => g.id)]);
    let k = 1, base = opts.name ?? item.id;
    while (taken.has(`${base}${k}`)) k++;
    const prefix = `${base}${k}`, label = k === 1 && !opts.name ? item.label : `${item.label} ${k}`;
    const group: GroupDoc = { id: prefix, label, item: item.id, ...(opts.collapsed ? { collapsed: true } : {}) };
    doc.groups.push(group);
    // the bits an error meter compares with: those of the newest transmit modem
    const sent = [...doc.nodes].reverse().find(n => n.type === "BitSource")?.id;
    const parts = item.parts.filter(p => !p.reference || sent);
    const ids = parts.map(p => `${prefix}_${p.id}`);
    parts.forEach((p, i) => {
        const node: NodeDoc = { id: ids[i]!, type: p.type, params: { ...(p.params ?? {}) }, x: at.x + i * 190, y: at.y, group: prefix, label: p.label ?? p.type };
        doc.nodes.push(node);
        const from = (p.from ?? (i > 0 ? [parts[i - 1]!.id] : [])).map(f => `${prefix}_${f}`);
        if (p.reference) from.unshift(sent!);
        from.forEach((f, port) => doc.edges.push({ from: f, to: node.id, port } satisfies EdgeDoc));
    });
    const timed = ids.filter((_, i) => parts[i]!.ref10);
    if (timed.length) wireReference(doc, timed, at);
    const last = parts.map(p => !p.reference).lastIndexOf(true);
    return { group: prefix, input: ids[0]!, output: ids[last]!, ids };
}

/**
 * Wires the units to the station's 10 MHz source, which stands on its own so that removing one piece of equipment leaves
 * the others their reference. Adding the first source takes the shared station out of use, so the units that relied on it
 * are wired to the new one as well.
 */
function wireReference(doc: GraphDoc, units: string[], at: { x: number; y: number }) {
    let source = doc.nodes.find(n => n.type === "ReferenceSource")?.id;
    if (!source) {
        const relied = doc.nodes.filter(n => !units.includes(n.id) && typeOf(n.type)?.usesReference
            && (n.params.reference ?? typeOf(n.type)!.params.find(p => p.name === "reference")?.default) !== "internal").map(n => n.id);
        units = [...relied, ...units];
        let k = 1;
        while (doc.nodes.some(n => n.id === `ref10_${k}`)) k++;
        source = `ref10_${k}`;
        doc.nodes.push({ id: source, type: "ReferenceSource", params: {}, x: at.x, y: at.y - 100, label: "10 MHz reference" });
    }
    const wires = (doc.osc ??= []);
    for (const to of units) if (!wires.some(w => w.to === to && w.input === "ref")) wires.push({ from: source, to, input: "ref" });
}

/** the block types an item may add */
export const libraryTypes = (item: LibraryItem): string[] => [...item.parts.map(p => p.type), ...(item.parts.some(p => p.ref10) ? ["ReferenceSource"] : [])];

/** the nodes of a group */
export const membersOf = (doc: GraphDoc, group: string): NodeDoc[] => doc.nodes.filter(n => n.group === group);

/**
 * Seals a group: a student cannot open it, and no setting, reading, plot or true value of its parts is shown, apart from
 * the items that were shown before it was sealed (`show`). An instructor opens it, and can show single items.
 */
export function sealGroup(doc: GraphDoc, v: Visibility, group: string, on: boolean): void {
    const g = doc.groups.find(x => x.id === group);
    if (!g) throw new Error(`no group '${group}'`);
    if (on) { g.sealed = true; g.collapsed = true; } else delete g.sealed;
    for (const n of membersOf(doc, group)) setHideAll(v, n.id, on);
}
