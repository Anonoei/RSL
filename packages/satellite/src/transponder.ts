// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Graph, BandFilter, Gain } from "@rsl/block";
import { Antenna, Amplifier, Converter, Attenuator, Agc } from "@rsl/rf";
import type { PhaseNoiseMask } from "@rsl/rf";

/** an ovenized-crystal-referenced transponder local oscillator (illustrative; use the operator's specification) */
export const TRANSPONDER_LO_PHASE_NOISE: PhaseNoiseMask = [[10, -40], [100, -70], [1e3, -85], [10e3, -95], [100e3, -105], [1e6, -115]];

/**
 * Flux density at the satellite (dBW/m^2) that a power at the receive antenna's output corresponds to:
 * P = flux + 10 log10(lambda^2 / 4 pi) + G.
 */
export function powerFromFluxDbm(fluxDbWm2: number, freqHz: number, antennaGainDbi: number): number {
    const lambda = 299792458 / freqHz;
    return fluxDbWm2 + 10 * Math.log10(lambda * lambda / (4 * Math.PI)) + antennaGainDbi + 30;
}

export interface TransponderOptions {
    /** uplink frequency window and the down-conversion that makes the downlink: f_dl = f_ul - translationHz */
    translationHz: number;
    uplinkCenterHz: number;
    channelBandwidthHz: number;
    rxAntenna?: Record<string, number | boolean | string>;
    txAntenna?: Record<string, number | boolean | string>;
    /** IMUX / OMUX band-pass filters */
    imux?: Record<string, number | boolean | string>;
    omux?: Record<string, number | boolean | string>;
    lna?: Record<string, number | boolean | string>;
    /** channel amplifier gain step (SFD setting) as an attenuator before the TWTA, dB */
    gainStepDb?: number;
    /** automatic level control target (dBm at the TWTA input); omit for fixed-gain mode */
    alcTargetDbm?: number;
    /**
     * saturation flux density, dBW/m^2: sets a fixed gain ahead of the TWTA so that this uplink flux drives it to
     * saturation (replaces `gainStepDb`; leave out `alcTargetDbm` for fixed-gain operation)
     */
    sfdDbWm2?: number;
    /** switch on LO phase noise with this mask (default mask when `true`) */
    loPhaseNoise?: PhaseNoiseMask | true;
    twta?: Record<string, number | boolean | string>;
    lo?: Record<string, number | boolean | string>;
}

/**
 * Adds a bent-pipe satellite transponder (TTF: everything that turns the uplink into the downlink) to a graph, built
 * from the individual blocks: receive antenna, IMUX filter, LNA, translation converter, gain step / ALC, TWTA,
 * OMUX filter and transmit antenna. Returns the node ids so any point can be probed or its parameters changed.
 */
export function addTransponder(g: Graph, prefix: string, from: string, o: TransponderOptions): Record<string, string> {
    const id = (s: string) => `${prefix}_${s}`;
    const ids: Record<string, string> = {};
    const add = (key: string, block: ConstructorParameters<typeof Object>[0], input: string) => {
        g.add(id(key), block as never, [input]); ids[key] = id(key); return id(key);
    };
    const filt = { bandwidthHz: o.channelBandwidthHz * 1.1, insertionLossDb: 1, order: 4, physTempK: 290 };
    let last = add("rxant", new Antenna({ role: "rx", diameterM: 0.6, antennaTempK: 290, ...o.rxAntenna }), from);
    last = add("imux", new BandFilter({ centerHz: o.uplinkCenterHz, ...filt, ...o.imux }), last);
    last = add("lna", new Amplifier({ model: "cubic", gainDb: 30, nfDb: 1.5, p1dbDbm: 20, ...o.lna }), last);
    const mask = o.loPhaseNoise === true || o.loPhaseNoise === undefined ? TRANSPONDER_LO_PHASE_NOISE : o.loPhaseNoise;
    last = add("ttf", new Converter({ direction: "down", loHz: o.translationHz, nfDb: 8, gainDb: 0, phaseNoise: o.loPhaseNoise !== undefined, ...o.lo }, mask), last);
    if (o.sfdDbWm2 !== undefined) {
        const rx = g.block(ids.rxant!) as Antenna, lna = g.block(ids.lna!) as Amplifier;
        const atAntenna = powerFromFluxDbm(o.sfdDbWm2, o.uplinkCenterHz, rx.effectiveGainDbi(o.uplinkCenterHz, 0));
        const satIn = (o.twta?.satInDbm as number | undefined) ?? 0;
        // everything between the antenna and the TWTA input, apart from the gain to be set
        const chain = -((o.imux?.insertionLossDb as number | undefined) ?? 1) + lna.smallSignalGainDb() + ((o.lo?.gainDb as number | undefined) ?? 0);
        last = add("sfd", new Gain({ gainDb: satIn - atAntenna - chain }), last);
    }
    if (o.gainStepDb) last = add("gainstep", new Attenuator({ lossDb: o.gainStepDb }), last);
    if (o.alcTargetDbm !== undefined) last = add("alc", new Agc({ targetDbm: o.alcTargetDbm, rate: 2e-3 }), last);
    last = add("twta", new Amplifier({ model: "saleh", gainDb: 40, satInDbm: 0, psatDbm: 40, nfDb: 5, ...o.twta }), last);
    last = add("omux", new BandFilter({ centerHz: o.uplinkCenterHz - o.translationHz, ...filt, ...o.omux }), last);
    add("txant", new Antenna({ role: "tx", diameterM: 0.6, tiltDeg: 90, ...o.txAntenna }), last);
    return ids;
}
