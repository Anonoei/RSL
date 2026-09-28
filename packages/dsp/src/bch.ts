// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Binary BCH codes over GF(2^m) as in DVB-S2's outer code (EN 302 307-1 5.3.1): a shortened primitive narrow-sense code
 * correcting t errors, whose generator is the product of the minimal polynomials of alpha^1, alpha^3, ..., alpha^(2t-1).
 * Encoding is systematic (the message first, most significant bit first, then the remainder); decoding finds the error
 * locator with Berlekamp-Massey and its roots by a Chien search.
 */
export class Bch {
    readonly size: number;                       // 2^m - 1
    private exp: Uint16Array;
    private log: Uint16Array;
    /** generator polynomial coefficients over GF(2), highest degree first (degree n - k, leading 1 included) */
    readonly generator: Uint8Array;

    /** `m` and `poly` (the primitive polynomial with the x^m term, e.g. 0x1002D) define the field; `t` is the number of errors corrected */
    constructor(readonly m: number, poly: number, readonly t: number) {
        this.size = (1 << m) - 1;
        this.exp = new Uint16Array(2 * this.size);
        this.log = new Uint16Array(this.size + 1);
        let x = 1;
        for (let i = 0; i < this.size; i++) {
            this.exp[i] = x; this.log[x] = i;
            x <<= 1;
            if (x & (1 << m)) x ^= poly;
        }
        for (let i = this.size; i < 2 * this.size; i++) this.exp[i] = this.exp[i - this.size]!;
        this.generator = this.makeGenerator();
    }
    get parityBits() { return this.generator.length - 1; }

    private mul(a: number, b: number) { return a && b ? this.exp[this.log[a]! + this.log[b]!]! : 0; }
    private inv(a: number) { return this.exp[this.size - this.log[a]!]!; }

    private makeGenerator(): Uint8Array {
        // multiply the minimal polynomials of the odd powers of alpha up to 2t - 1 (once per cyclotomic coset)
        const seen = new Set<number>();
        let g: number[] = [1];                                           // coefficients in GF(2^m), lowest degree first
        for (let j = 1; j < 2 * this.t; j += 2) {
            if (seen.has(j)) continue;
            const coset: number[] = [];
            for (let e = j; !seen.has(e); e = (e * 2) % this.size) { seen.add(e); coset.push(e); }
            for (const e of coset) {                                     // g(x) * (x + alpha^e)
                const r = new Array<number>(g.length + 1).fill(0), root = this.exp[e]!;
                for (let i = 0; i < g.length; i++) { r[i + 1] = r[i + 1]! ^ g[i]!; r[i] = r[i]! ^ this.mul(g[i]!, root); }
                g = r;
            }
        }
        if (g.some(c => c > 1)) throw new Error("BCH: the generator is not binary (the polynomial is not primitive)");
        return Uint8Array.from(g.reverse());
    }

    /** the parity bits of a message of any length up to n - parity (shortened) */
    parity(msg: ArrayLike<number>): Uint8Array {
        const r = this.parityBits, reg = new Uint8Array(r), g = this.generator;
        for (let i = 0; i < msg.length; i++) {
            const fb = (msg[i]! & 1) ^ reg[0]!;
            reg.copyWithin(0, 1);
            reg[r - 1] = 0;
            if (fb) for (let j = 0; j < r; j++) reg[j]! ^= g[j + 1]!;
        }
        return reg;
    }
    /** the message followed by its parity bits */
    encode(msg: ArrayLike<number>): Uint8Array {
        const out = new Uint8Array(msg.length + this.parityBits);
        for (let i = 0; i < msg.length; i++) out[i] = msg[i]! & 1;
        out.set(this.parity(msg), msg.length);
        return out;
    }

    /** corrects up to t bit errors in a (shortened) codeword; `errors` is the number corrected, or -1 if there were more than could be found */
    decode(word: ArrayLike<number>): { bits: Uint8Array; errors: number } {
        const n = word.length, bits = Uint8Array.from(word as ArrayLike<number>, b => b & 1), t2 = 2 * this.t;
        // syndromes S_j = r(alpha^j) by Horner's rule along the word
        const S = new Array<number>(t2 + 1).fill(0);
        for (let j = 1; j <= t2; j++) {
            let s = 0;
            const a = this.exp[j]!, la = this.log[a]!;
            for (let i = 0; i < n; i++) s = (s ? this.exp[this.log[s]! + la]! : 0) ^ bits[i]!;
            S[j] = s;
        }
        if (S.every(v => v === 0)) return { bits, errors: 0 };
        // Berlekamp-Massey
        let C = [1], B = [1], L = 0, mShift = 1, b = 1;
        for (let i = 0; i < t2; i++) {
            let d = S[i + 1]!;
            for (let j = 1; j <= L; j++) d ^= this.mul(C[j] ?? 0, S[i + 1 - j]!);
            if (d === 0) { mShift++; continue; }
            const T = C.slice(), coef = this.mul(d, this.inv(b));
            while (C.length < B.length + mShift) C.push(0);
            for (let j = 0; j < B.length; j++) C[j + mShift] = C[j + mShift]! ^ this.mul(coef, B[j]!);
            if (2 * L <= i) { L = i + 1 - L; B = T; b = d; mShift = 1; } else mShift++;
        }
        if (L > this.t) return { bits, errors: -1 };
        // Chien search: position i of the word (counted from the start) is the power x^(n-1-i); an error there is a root alpha^-(n-1-i)
        let found = 0;
        for (let i = 0; i < n; i++) {
            const e = (this.size - ((n - 1 - i) % this.size)) % this.size;
            let v = 0;
            for (let j = 0; j <= L; j++) if (C[j]) v ^= this.exp[(this.log[C[j]!]! + (j * e) % this.size) % this.size]!;
            if (v === 0) { bits[i]! ^= 1; found++; }
        }
        return found === L ? { bits, errors: found } : { bits: Uint8Array.from(word as ArrayLike<number>, b2 => b2 & 1), errors: -1 };
    }
}
