// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Reusable FFT plan for a fixed length, operating in place on interleaved Float64 [re, im, ...] data. */
export class FFTPlan {
    readonly n: number;
    private pow2: boolean;
    private tw!: Float64Array;       // exp(-2*pi*i*k/m), k < m/2
    private rev!: Uint32Array;
    private m = 0;                   // radix-2 length (n, or the Bluestein padded length)
    private chirp?: Float64Array;    // exp(-i*pi*k^2/n)
    private bfft?: Float64Array;     // FFT of the conjugate chirp, zero padded to m
    private work?: Float64Array;

    constructor(n: number) {
        if (!Number.isInteger(n) || n < 1) throw new Error(`FFT length must be a positive integer, got ${n}`);
        this.n = n;
        this.pow2 = (n & (n - 1)) === 0;
        if (this.pow2) this.initRadix2(n);
        else this.initBluestein();
    }

    private initRadix2(m: number) {
        this.m = m;
        this.tw = new Float64Array(m);
        for (let k = 0; k < m / 2; k++) {
            const a = -2 * Math.PI * k / m;
            this.tw[2 * k] = Math.cos(a); this.tw[2 * k + 1] = Math.sin(a);
        }
        this.rev = new Uint32Array(m);
        const bits = Math.log2(m);
        for (let i = 0; i < m; i++) {
            let r = 0;
            for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
            this.rev[i] = r;
        }
    }

    private initBluestein() {
        const n = this.n;
        let m = 1;
        while (m < 2 * n - 1) m <<= 1;
        this.initRadix2(m);
        this.chirp = new Float64Array(2 * n);
        for (let k = 0; k < n; k++) {
            const a = -Math.PI * ((k * k) % (2 * n)) / n;   // reduce k^2 mod 2n for accuracy
            this.chirp[2 * k] = Math.cos(a); this.chirp[2 * k + 1] = Math.sin(a);
        }
        const b = new Float64Array(2 * m);
        b[0] = this.chirp[0]!; b[1] = -this.chirp[1]!;
        for (let k = 1; k < n; k++) {
            const re = this.chirp[2 * k]!, im = -this.chirp[2 * k + 1]!;
            b[2 * k] = re; b[2 * k + 1] = im;
            b[2 * (m - k)] = re; b[2 * (m - k) + 1] = im;
        }
        this.radix2(b);
        this.bfft = b;
        this.work = new Float64Array(2 * m);
    }

    private radix2(x: Float64Array) {
        const m = this.m, rev = this.rev, tw = this.tw;
        for (let i = 0; i < m; i++) {
            const j = rev[i]!;
            if (j > i) {
                const tr = x[2 * i]!, ti = x[2 * i + 1]!;
                x[2 * i] = x[2 * j]!; x[2 * i + 1] = x[2 * j + 1]!;
                x[2 * j] = tr; x[2 * j + 1] = ti;
            }
        }
        for (let len = 2; len <= m; len <<= 1) {
            const half = len >> 1, step = m / len;
            for (let i = 0; i < m; i += len) {
                for (let j = 0, t = 0; j < half; j++, t += step) {
                    const wr = tw[2 * t]!, wi = tw[2 * t + 1]!;
                    const a = 2 * (i + j), b = 2 * (i + j + half);
                    const xr = x[b]! * wr - x[b + 1]! * wi, xi = x[b]! * wi + x[b + 1]! * wr;
                    x[b] = x[a]! - xr; x[b + 1] = x[a + 1]! - xi;
                    x[a] = x[a]! + xr; x[a + 1] = x[a + 1]! + xi;
                }
            }
        }
    }

    /** forward transform in place (x holds n complex values, length 2n) */
    forward(x: Float64Array): void {
        if (x.length !== 2 * this.n) throw new Error(`expected ${2 * this.n} floats, got ${x.length}`);
        if (this.pow2) { this.radix2(x); return; }
        const n = this.n, m = this.m, c = this.chirp!, w = this.work!, B = this.bfft!;
        w.fill(0);
        for (let k = 0; k < n; k++) {
            const xr = x[2 * k]!, xi = x[2 * k + 1]!;
            w[2 * k] = xr * c[2 * k]! - xi * c[2 * k + 1]!;
            w[2 * k + 1] = xr * c[2 * k + 1]! + xi * c[2 * k]!;
        }
        this.radix2(w);
        for (let k = 0; k < m; k++) {
            const r = w[2 * k]!, i = w[2 * k + 1]!, br = B[2 * k]!, bi = B[2 * k + 1]!;
            // multiply and conjugate, so a forward transform performs the inverse convolution
            w[2 * k] = r * br - i * bi; w[2 * k + 1] = -(r * bi + i * br);
        }
        this.radix2(w);
        for (let k = 0; k < n; k++) {
            const r = w[2 * k]! / m, i = -w[2 * k + 1]! / m;
            x[2 * k] = r * c[2 * k]! - i * c[2 * k + 1]!;
            x[2 * k + 1] = r * c[2 * k + 1]! + i * c[2 * k]!;
        }
    }

    /** inverse transform in place, scaled by 1/n */
    inverse(x: Float64Array): void {
        const n = this.n;
        for (let i = 1; i < 2 * n; i += 2) x[i] = -x[i]!;
        this.forward(x);
        for (let i = 0; i < 2 * n; i += 2) { x[i] = x[i]! / n; x[i + 1] = -x[i + 1]! / n; }
    }
}

const cache = new Map<number, FFTPlan>();
export function plan(n: number): FFTPlan {
    let p = cache.get(n);
    if (!p) { p = new FFTPlan(n); if (cache.size > 32) cache.clear(); cache.set(n, p); }
    return p;
}
