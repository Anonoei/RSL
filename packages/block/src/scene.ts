// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import type { Frame, Meta, Scene } from "./meta";
import { withMeta } from "./meta";

export function toScene(x: Frame | Frame[] | null | undefined): Scene {
    return x == null ? [] : Array.isArray(x) ? x : [x];
}

/** absolute RF frequency range covered by a band, [low, high] in Hz */
export function absRange(m: Meta): [number, number] {
    return [m.fc - m.Fs / 2, m.fc + m.Fs / 2];
}

/** bands with the same key cover the same window and orientation, so their samples can be added */
export function bandKey(m: Meta): string {
    return `${m.fc}|${m.Fs}|${m.inverted ? 1 : 0}`;
}

/** absolute RF frequency of baseband frequency f in this band */
export function toRf(m: Meta, f: number): number { return m.inverted ? m.fc - f : m.fc + f; }

/**
 * A real signal at -f is the same as its mirror at +f, conjugated. So a band whose window is entirely below
 * 0 Hz is re-expressed above 0 Hz by negating `fc` and toggling `inverted` (the samples do not change).
 * A window straddling 0 Hz is left alone and tagged, because its negative part would overlap its own image.
 */
export function foldBand(f: Frame): Frame {
    const meta = foldMeta(f.meta);
    return meta === f.meta ? f : { data: f.data, meta };
}

/** the metadata side of `foldBand` */
export function foldMeta(m: Meta): Meta {
    const [lo, hi] = absRange(m);
    if (hi <= 0) return withMeta(m, { fc: -m.fc, inverted: !m.inverted });
    if (lo < 0) return withMeta(m, { tags: { ...m.tags, straddlesDC: true } });
    return m;
}

/** Shift the band's spectrum by `delta` Hz (relabels fc; samples unchanged), folding at 0 Hz if needed */
export function translate(f: Frame, delta: number): Frame {
    return foldBand({ data: f.data, meta: withMeta(f.meta, { fc: f.meta.fc + delta }) });
}

/** Same signal expressed without the lazy conjugate: inverted bands are conjugated so that fc + f applies. */
export function orient(f: Frame): Frame {
    if (!f.meta.inverted) return f;
    return { data: f.data.conj(), meta: withMeta(f.meta, { inverted: false }) };
}

/**
 * Where a real signal at absolute frequency `f` lands when sampled at `fs` (Nyquist-zone folding).
 * zone 0 is [0, fs/2]; odd zones are mirrored.
 */
export function foldFrequency(f: number, fs: number): { f: number; inverted: boolean; zone: number } {
    const a = Math.abs(f), half = fs / 2, zone = Math.floor(a / half);
    const inverted = (zone % 2 === 1) !== (f < 0);
    return { f: zone % 2 === 0 ? a - zone * half : (zone + 1) * half - a, inverted, zone };
}

/**
 * The reason to give the bands of a scene that cover some of the same frequencies without sharing a window. Bands add
 * only when they share one (`bandKey`), so what the others hold is not added where they overlap.
 */
export function overlapNote(a: Meta, b: Meta): string | null {
    if (bandKey(a) === bandKey(b)) return null;
    const [al, ah] = absRange(a), [bl, bh] = absRange(b);
    const shared = Math.min(ah, bh) - Math.max(al, bl);
    return shared > 0.05 * Math.min(a.Fs, b.Fs) ? "overlaps another band, which it is not added to" : null;
}
/** the metas of a scene's bands, tagged `approx` where they overlap another band without adding to it (a tag the band came with stays) */
export function markOverlaps(metas: Meta[]): Meta[] {
    return metas.map((m, i) => {
        const note = metas.map((o, j) => (j === i ? null : overlapNote(m, o))).find(Boolean);
        if (!note) return m;
        const had = m.tags.approx;
        return withMeta(m, { tags: { ...m.tags, approx: had ? `${had}; ${note}` : note } });
    });
}

/** add bands that share a window and orientation (their noise temperatures add, as their noise powers do); the rest stay separate */
export function combine(scene: Scene): Scene {
    const out: Scene = [], index = new Map<string, number>();
    for (const f of scene) {
        const key = bandKey(f.meta), at = index.get(key);
        if (at === undefined) { index.set(key, out.length); out.push(f); continue; }
        const prev = out[at]!;
        if (prev.data.size !== f.data.size) throw new Error("cannot combine bands of different length");
        const label = [prev.meta.label, f.meta.label].filter(Boolean).join("+") || undefined;
        const carriers = [...(prev.meta.carriers ?? []), ...(f.meta.carriers ?? [])];
        const patch: Partial<Meta> = { carriers, noiseTemp: prev.meta.noiseTemp + f.meta.noiseTemp };
        if (label !== undefined) patch.label = label;
        out[at] = { data: prev.data.add(f.data).astype(prev.data.dtype), meta: withMeta(prev.meta, patch) };
    }
    const metas = markOverlaps(out.map(f => f.meta));
    return out.map((f, i) => (metas[i] === f.meta ? f : { data: f.data, meta: metas[i]! }));
}
