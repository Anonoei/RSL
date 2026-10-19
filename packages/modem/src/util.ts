// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Frame, Meta, Domain, withMeta } from "@rsl/block";
import { ndarray, dt } from "@rsl/ndarray";

/** growable queue of items with `comps` numbers each, for blocks that work on fixed-size groups */
export class Fifo {
    private buf: Float64Array;
    private n = 0;
    constructor(readonly comps = 1) { this.buf = new Float64Array(256 * comps); }
    get size() { return this.n; }
    clear() { this.n = 0; }
    push(data: ArrayLike<number>) {
        const items = data.length / this.comps, need = (this.n + items) * this.comps;
        if (need > this.buf.length) {
            const next = new Float64Array(Math.max(need, 2 * this.buf.length));
            next.set(this.buf.subarray(0, this.n * this.comps)); this.buf = next;
        }
        this.buf.set(data, this.n * this.comps);
        this.n += items;
    }
    /** a view of items [i, j) */
    view(i: number, j: number) { return this.buf.subarray(i * this.comps, j * this.comps); }
    drop(items: number) {
        this.buf.copyWithin(0, items * this.comps, this.n * this.comps);
        this.n -= items;
    }
    /** remove and return the first `items` */
    take(items: number): Float64Array { const out = this.view(0, items).slice(); this.drop(items); return out; }
}

/** the newest values of a set of named series (synchronizer loop variables and the like) */
export class Trace {
    /** each series is a ring holding the newest `capacity` of the `total` values pushed */
    private series = new Map<string, { ring: Float64Array; total: number }>();
    constructor(readonly capacity = 4000) {}
    clear() { this.series.clear(); }
    /** how many values of a series came before the oldest one still held (counted from the last clear) */
    start(name: string) { return Math.max(0, (this.series.get(name)?.total ?? 0) - this.capacity); }
    push(name: string, values: ArrayLike<number> | number) {
        let s = this.series.get(name);
        if (!s) { s = { ring: new Float64Array(this.capacity), total: 0 }; this.series.set(name, s); }
        if (typeof values === "number") { s.ring[s.total++ % this.capacity] = values; return; }
        const skip = Math.max(0, values.length - this.capacity);
        s.total += skip;
        for (let i = skip; i < values.length; i++) s.ring[s.total++ % this.capacity] = values[i]!;
    }
    get names() { return [...this.series.keys()]; }
    get(name: string): Float64Array {
        const s = this.series.get(name);
        if (!s) return new Float64Array(0);
        if (s.total <= this.capacity) return s.ring.slice(0, s.total);
        const head = s.total % this.capacity, out = new Float64Array(this.capacity);
        out.set(s.ring.subarray(head)); out.set(s.ring.subarray(0, head), this.capacity - head);
        return out;
    }
}

/** output of a block that changes the item rate: keeps its own running item count */
export class Output {
    pos = 0;
    reset() { this.pos = 0; }
    private frame(data: ndarray, meta: Meta, domain: Domain, Fs: number, patch: Partial<Meta>): Frame {
        const out = { data, meta: withMeta(meta, { domain, Fs, pos: this.pos, ...patch }) };
        this.pos += data.size;
        return out;
    }
    bits(x: ArrayLike<number>, meta: Meta, Fs: number): Frame | null {
        if (!x.length) return null;
        const d = ndarray._raw(dt.ui8, [x.length]);
        d.data.set(x);
        return this.frame(d, meta, "bits", Fs, {});
    }
    soft(x: ArrayLike<number>, meta: Meta, Fs: number): Frame | null {
        if (!x.length) return null;
        const d = ndarray._raw(dt.f32, [x.length]);
        d.data.set(x);
        return this.frame(d, meta, "soft", Fs, {});
    }
    /** interleaved complex values */
    complex(x: ArrayLike<number>, meta: Meta, domain: "symbols" | "baseband", Fs: number, patch: Partial<Meta> = {}): Frame | null {
        if (!x.length) return null;
        const d = ndarray._raw(dt.cf64, [x.length / 2]);
        d.data.set(x);
        return this.frame(d, meta, domain, Fs, patch);
    }
}
