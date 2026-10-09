// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Noise that blocks add: reproducible random streams, and the density of thermal noise. */
import * as dsp from "@rsl/dsp";
import type { Meta } from "./meta";

const K_B = 1.380649e-23;
/** streams kept per source: far more than the bands in use, few enough that retuning cannot pile them up */
const MAX_STREAMS = 256;

let nextUid = 1;
/** a distinct, reproducible seed per block instance, so two noise sources never share a stream by accident */
export function uniqueSeed(): number { return 0x5eed0000 + 7919 * nextUid++; }

/** FNV-1a */
function hash(text: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return h >>> 0;
}

/**
 * Noise streams for a block: seeded by the parameter `seed` if non-zero, else by this instance's unique seed. A block
 * that serves several bands asks for one stream per band (`key`), so what a band receives does not depend on how the
 * stream was cut into chunks. The first key gets the seed itself.
 */
export class NoiseSource {
    private streams = new Map<string, dsp.RNG>();
    private seeded = -1;
    private first: string | null = null;
    private uid = uniqueSeed();
    reset() { this.seeded = -1; }
    get(seedParam: number, key = ""): dsp.RNG {
        const want = seedParam !== 0 ? seedParam : this.uid;
        if (want !== this.seeded) { this.streams.clear(); this.first = null; this.seeded = want; }
        let rng = this.streams.get(key);
        if (rng) { this.streams.delete(key); this.streams.set(key, rng); return rng; }     // the oldest use stays first
        this.first ??= key;
        rng = new dsp.RNG(key === this.first ? want : (want ^ hash(key)) >>> 0);
        this.streams.set(key, rng);
        if (this.streams.size > MAX_STREAMS) this.streams.delete(this.streams.keys().next().value!);
        return rng;
    }
}

/**
 * Density (W/Hz) of thermal noise at `tempK` in a band's samples: kT for a complex envelope, whose bandwidth is Fs, and
 * kT/2 for a real signal, which has only Fs/2. The noise power per sample is this times Fs.
 */
export function thermalDensity(m: Meta, tempK: number): number { return K_B * tempK * (m.domain === "real-if" ? 0.5 : 1); }
