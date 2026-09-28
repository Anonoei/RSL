// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
const rotl = (x: number, k: number) => ((x << k) | (x >>> (32 - k))) >>> 0;

/** Seeded xoshiro128** generator, so every random block is reproducible. */
export class RNG {
    private s = new Uint32Array(4);
    private spare: number | null = null;

    constructor(seed: number = 0x9e3779b9) { this.seed(seed); }

    seed(seed: number) {
        let x = seed >>> 0;
        for (let i = 0; i < 4; i++) {   // splitmix32
            x = (x + 0x9e3779b9) >>> 0;
            let z = x;
            z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
            z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
            this.s[i] = (z ^ (z >>> 16)) >>> 0;
        }
        this.spare = null;
    }
    /** snapshot / restore, for stateful blocks */
    getState(): number[] { return [...this.s, this.spare ?? NaN]; }
    setState(st: number[]) { this.s.set(st.slice(0, 4)); this.spare = Number.isNaN(st[4]!) ? null : st[4]!; }

    nextU32(): number {
        const s = this.s;
        const r = Math.imul(rotl(Math.imul(s[1]!, 5), 7), 9) >>> 0;
        const t = s[1]! << 9;
        s[2] = s[2]! ^ s[0]!; s[3] = s[3]! ^ s[1]!; s[1] = s[1]! ^ s[2]!; s[0] = s[0]! ^ s[3]!;
        s[2] = s[2]! ^ t; s[3] = rotl(s[3]!, 11);
        return r;
    }
    /** uniform in [0, 1) */
    uniform(): number { return this.nextU32() / 4294967296; }
    /** standard normal (Box-Muller) */
    normal(): number {
        if (this.spare !== null) { const v = this.spare; this.spare = null; return v; }
        let u = this.uniform();
        while (u === 0) u = this.uniform();
        const r = Math.sqrt(-2 * Math.log(u)), a = 2 * Math.PI * this.uniform();
        this.spare = r * Math.sin(a);
        return r * Math.cos(a);
    }
    /** integer in [low, high) */
    int(low: number, high: number): number { return low + Math.floor(this.uniform() * (high - low)); }
    bits(n: number): Uint8Array {
        const out = new Uint8Array(n);
        for (let i = 0; i < n; i++) out[i] = this.nextU32() >>> 31;
        return out;
    }
}
