// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Single readings of a node's signal, for goals and for the readings tables. */
import { carrierToNoise } from "@rsl/block";
import type { Built } from "./doc";

export interface Power { watts: number; dbm: number; peakDbm: number; paprDb: number }

/** a reading of a node, or null if there is nothing (yet) to read */
export function measure(built: Built, node: string, metric: "powerDbm" | "paprDb" | "ber" | "merDb" | "cnDb", bandwidthHz?: number): number | null {
    const b = built.blocks.get(node), p = built.probes.get(node);
    if (!b || !p) return null;
    if (metric === "cnDb") {
        // the carrier against the noise in the bandwidth asked for (one symbol rate if none), from the spectrum of the block's output (not its samples)
        if (!p.count) return null;
        const band = built.graph.spectrum(256).get(node)?.[0], rate = bandwidthHz ?? band?.meta.symbolRate;
        if (!band || !rate) return null;
        const v = carrierToNoise(band, rate).cnDb;
        return Number.isFinite(v) ? v : null;
    }
    if (metric === "ber") {
        const s = (b as unknown as { stats?: { bits: number; errors: number } }).stats;
        return s && s.bits ? s.errors / s.bits : null;
    }
    if (metric === "merDb") {
        // a demapper behind a synchronizer that has lost the frames still shows its last value: that says nothing now
        if (syncLost(built, node)) return null;
        const v = (b as unknown as { merDb?: number }).merDb;
        return v === undefined || !Number.isFinite(v) ? null : v;
    }
    const domain = p.meta?.domain;
    if (!p.count || (domain !== "baseband" && domain !== "real-if")) return null;
    const w = p.power() as Power;
    return metric === "powerDbm" ? w.dbm : w.paprDb;
}

/** whether a frame synchronizer that feeds the node is searching */
function syncLost(built: Built, node: string): boolean {
    const seen = new Set<string>(), next = [node];
    while (next.length) {
        const id = next.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const b = built.blocks.get(id) as unknown as { locked?: boolean; params: Record<string, unknown> } | undefined;
        if (b?.locked === false && b.params.enabled !== false) return true;
        for (const e of built.doc.edges) if (e.to === id) next.push(e.from);
    }
    return false;
}

/** the power of a node's signal, if it is a waveform */
export function powerOf(built: Built, node: string): Power | null {
    const p = built.probes.get(node);
    const domain = p?.meta?.domain;
    return p && p.count && (domain === "baseband" || domain === "real-if") ? p.power() as Power : null;
}
