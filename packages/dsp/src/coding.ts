// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Forward error correction and related bit operations.
 * Soft values are log-likelihood ratios, log P(0)/P(1): positive means 0, and 0 means "no information" (an erasure).
 */

export const hardDecision = (llr: ArrayLike<number>): Uint8Array => Uint8Array.from(llr as ArrayLike<number>, v => v < 0 ? 1 : 0);
/** bits as ideal soft values (+1 for 0, -1 for 1) */
export const toSoft = (bits: ArrayLike<number>): Float32Array => Float32Array.from(bits as ArrayLike<number>, b => b ? -1 : 1);

// ---- repetition -----------------------------------------------------------
export function repetitionEncode(bits: ArrayLike<number>, n = 3): Uint8Array {
    const out = new Uint8Array(bits.length * n);
    for (let i = 0; i < out.length; i++) out[i] = bits[Math.floor(i / n)]! & 1;
    return out;
}
/** soft combining (majority vote when the inputs are +/-1) */
export function repetitionDecode(llr: ArrayLike<number>, n = 3): Uint8Array {
    const out = new Uint8Array(Math.floor(llr.length / n));
    for (let i = 0; i < out.length; i++) {
        let s = 0;
        for (let j = 0; j < n; j++) s += llr[i * n + j]!;
        out[i] = s < 0 ? 1 : 0;
    }
    return out;
}

// ---- Hamming(7,4) ---------------------------------------------------------
/** systematic codeword d1 d2 d3 d4 p1 p2 p3 of a 4-bit message (d1 is the most significant) */
const HAMMING: Uint8Array[] = Array.from({ length: 16 }, (_, m) => {
    const d = [(m >> 3) & 1, (m >> 2) & 1, (m >> 1) & 1, m & 1] as [number, number, number, number];
    return Uint8Array.from([...d, d[0] ^ d[1] ^ d[3], d[0] ^ d[2] ^ d[3], d[1] ^ d[2] ^ d[3]]);
});
export function hammingEncode(bits: ArrayLike<number>): Uint8Array {
    if (bits.length % 4) throw new Error("Hamming(7,4) takes a multiple of 4 bits");
    const out = new Uint8Array(bits.length / 4 * 7);
    for (let i = 0; i < bits.length / 4; i++) {
        let m = 0;
        for (let j = 0; j < 4; j++) m = (m << 1) | (bits[4 * i + j]! & 1);
        out.set(HAMMING[m]!, 7 * i);
    }
    return out;
}
/** maximum-likelihood decoding; with +/-1 inputs it corrects any single error per codeword */
export function hammingDecode(llr: ArrayLike<number>): Uint8Array {
    const words = Math.floor(llr.length / 7), out = new Uint8Array(words * 4);
    for (let w = 0; w < words; w++) {
        let best = 0, score = -Infinity;
        for (let m = 0; m < 16; m++) {
            let s = 0;
            const c = HAMMING[m]!;
            for (let j = 0; j < 7; j++) s += c[j] ? -llr[7 * w + j]! : llr[7 * w + j]!;
            if (s > score) { score = s; best = m; }
        }
        out.set(HAMMING[best]!.subarray(0, 4), 4 * w);
    }
    return out;
}

// ---- convolutional code K=7 (171, 133) ------------------------------------
export type ConvRate = "1/2" | "2/3" | "3/4" | "5/6" | "7/8";
/** DVB-S puncturing patterns: [output of 171, output of 133], 1 = sent (EN 300 421) */
export const PUNCTURE: Record<ConvRate, [string, string]> = {
    "1/2": ["1", "1"], "2/3": ["10", "11"], "3/4": ["101", "110"], "5/6": ["10101", "11010"], "7/8": ["1000101", "1111010"],
};
const K = 7, STATES = 64, G = [0o171, 0o133];
const parity = (v: number) => { v ^= v >> 4; v ^= v >> 2; v ^= v >> 1; return v & 1; };
/** the two code bits for register value (input in the most significant of K bits) */
const OUTPUTS: Uint8Array = Uint8Array.from({ length: 2 * (1 << K) }, (_, i) => parity((i >> 1) & G[i & 1]!));

/** for state s and oldest bit b of the predecessor: which of the four code-bit pairs that branch sends */
const BRANCH: Uint8Array = Uint8Array.from({ length: 2 * STATES }, (_, i) => {
    const s = i >> 1, reg = ((s >> (K - 2)) << (K - 1)) | ((s << 1) & (STATES - 1)) | (i & 1);
    return 2 * OUTPUTS[2 * reg]! + OUTPUTS[2 * reg + 1]!;
});

/** number of code bits produced for `n` message bits, including the zero tail */
export function convLength(n: number, rate: ConvRate = "1/2"): number {
    const p = PUNCTURE[rate], period = p[0].length;
    let out = 0;
    for (let i = 0; i < n + K - 1; i++) out += Number(p[0][i % period]) + Number(p[1][i % period]);
    return out;
}
/** encode one frame from the zero state and flush it back to zero with K-1 tail bits */
export function convEncode(bits: ArrayLike<number>, rate: ConvRate = "1/2"): Uint8Array {
    const p = PUNCTURE[rate], period = p[0].length, n = bits.length + K - 1;
    const out = new Uint8Array(convLength(bits.length, rate));
    let state = 0, j = 0;
    for (let i = 0; i < n; i++) {
        const reg = ((i < bits.length ? bits[i]! & 1 : 0) << (K - 1)) | state;
        for (let g = 0; g < 2; g++) if (p[g]![i % period] === "1") out[j++] = OUTPUTS[2 * reg + g]!;
        state = reg >> 1;
    }
    return out;
}
/** Viterbi decoding of one terminated frame of `n` message bits. Pass `toSoft(bits)` for hard-decision decoding. */
export function viterbiDecode(llr: ArrayLike<number>, n: number, rate: ConvRate = "1/2"): Uint8Array {
    const { choice, steps } = trellis(llr, n, rate), out = new Uint8Array(n);
    let s = 0;                                            // the tail ends the path in state 0
    for (let i = steps - 1; i >= 0; i--) {
        if (i < n) out[i] = s >> (K - 2);
        s = ((s << 1) & (STATES - 1)) | choice[i * STATES + s]!;
    }
    return out;
}
/**
 * The survivor paths of the decoder after `depth` steps of a frame: for every state it could be in then, the states of
 * the best path that leads there, from step 0 to step `depth`. Further back, the paths have merged into one.
 */
export function viterbiSurvivors(llr: ArrayLike<number>, n: number, rate: ConvRate = "1/2", depth = 48): Uint8Array[] {
    const { choice, steps } = trellis(llr, n, rate), d = Math.min(depth, steps);
    return Array.from({ length: STATES }, (_, end) => {
        const path = new Uint8Array(d + 1);
        let s = path[d] = end;
        for (let i = d - 1; i >= 0; i--) s = path[i] = ((s << 1) & (STATES - 1)) | choice[i * STATES + s]!;
        return path;
    });
}
function trellis(llr: ArrayLike<number>, n: number, rate: ConvRate) {
    const p = PUNCTURE[rate], period = p[0].length, steps = n + K - 1;
    if (llr.length < convLength(n, rate)) throw new Error("viterbiDecode: not enough input");
    let metric = new Float64Array(STATES).fill(-Infinity), next = new Float64Array(STATES);
    metric[0] = 0;
    const branch = new Float64Array(4);
    const choice = new Uint8Array(steps * STATES);       // the oldest bit of the surviving predecessor
    let j = 0;
    for (let i = 0; i < steps; i++) {
        const l0 = p[0][i % period] === "1" ? llr[j++]! : 0, l1 = p[1][i % period] === "1" ? llr[j++]! : 0;
        branch[0] = l0 + l1; branch[1] = l0 - l1; branch[2] = l1 - l0; branch[3] = -l0 - l1;
        for (let s = 0; s < STATES; s++) {
            // state s is reached from predecessors ((s << 1) & 63) | b
            const base = (s << 1) & (STATES - 1);
            const a = metric[base]! + branch[BRANCH[2 * s]!]!, b = metric[base | 1]! + branch[BRANCH[2 * s + 1]!]!;
            if (b > a) { next[s] = b; choice[i * STATES + s] = 1; } else next[s] = a;
        }
        [metric, next] = [next, metric];
    }
    return { choice, steps };
}

// ---- Reed-Solomon over GF(256) --------------------------------------------
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {                    // primitive polynomial x^8 + x^4 + x^3 + x^2 + 1
    EXP[i] = EXP[i + 255] = x; LOG[x] = i;
    x <<= 1; if (x & 0x100) x ^= 0x11d;
}
const mul = (a: number, b: number) => a && b ? EXP[LOG[a]! + LOG[b]!]! : 0;
const div = (a: number, b: number) => a ? EXP[(LOG[a]! + 255 - LOG[b]!) % 255]! : 0;

/**
 * Systematic Reed-Solomon code over GF(256) with generator roots alpha^0 ... alpha^(n-k-1) (as in DVB). (n, k) may be a
 * shortened code, e.g. (204, 188). Corrects up to (n-k)/2 byte errors per codeword.
 */
export class ReedSolomon {
    readonly parity: number;
    readonly t: number;
    private gen: Uint8Array;                              // highest degree first, monic
    constructor(readonly n = 255, readonly k = 223) {
        this.parity = n - k; this.t = this.parity >> 1;
        if (n > 255 || k < 1 || this.parity < 2) throw new Error(`Reed-Solomon (${n}, ${k}) is not a valid GF(256) code`);
        let g = Uint8Array.from([1]);
        for (let i = 0; i < this.parity; i++) {
            const next = new Uint8Array(g.length + 1);
            for (let j = 0; j < g.length; j++) { next[j] = next[j]! ^ g[j]!; next[j + 1] = next[j + 1]! ^ mul(g[j]!, EXP[i]!); }
            g = next;
        }
        this.gen = g;
    }
    /** message bytes (up to k; fewer shortens the code further) to message followed by parity */
    encode(msg: ArrayLike<number>): Uint8Array {
        if (msg.length > this.k) throw new Error(`Reed-Solomon: at most ${this.k} message bytes`);
        const r = new Uint8Array(this.parity);
        for (let i = 0; i < msg.length; i++) {
            const f = msg[i]! ^ r[0]!;
            r.copyWithin(0, 1); r[r.length - 1] = 0;
            if (f) for (let j = 0; j < r.length; j++) r[j] = r[j]! ^ mul(this.gen[j + 1]!, f);
        }
        const out = new Uint8Array(msg.length + this.parity);
        out.set(msg as ArrayLike<number>); out.set(r, msg.length);
        return out;
    }
    /** correct a received word; `errors` is the number of bytes corrected, or -1 when it is beyond repair */
    decode(word: ArrayLike<number>): { data: Uint8Array; errors: number } {
        const w = Uint8Array.from(word as ArrayLike<number>), N = w.length, p = this.parity;
        const fail = () => ({ data: Uint8Array.from(word as ArrayLike<number>).subarray(0, N - p), errors: -1 });
        const S = new Uint8Array(p);
        let dirty = false;
        for (let i = 0; i < p; i++) {
            let s = 0;
            for (let j = 0; j < N; j++) s = mul(s, EXP[i]!) ^ w[j]!;
            S[i] = s; dirty ||= s !== 0;
        }
        if (!dirty) return { data: w.subarray(0, N - p), errors: 0 };
        // Berlekamp-Massey: error locator, lowest degree first
        let C = new Uint8Array(p + 1), B = new Uint8Array(p + 1), L = 0, m = 1, b = 1;
        C[0] = B[0] = 1;
        for (let n = 0; n < p; n++) {
            let d = S[n]!;
            for (let i = 1; i <= L; i++) d ^= mul(C[i]!, S[n - i]!);
            if (!d) { m++; continue; }
            const T = C.slice(), f = div(d, b);
            for (let i = 0; i + m <= p; i++) C[i + m] = C[i + m]! ^ mul(f, B[i]!);
            if (2 * L <= n) { L = n + 1 - L; B = T; b = d; m = 1; } else m++;
        }
        if (L > this.t) return fail();
        // Chien search over the positions of the (possibly shortened) word; X = alpha^(N-1-j)
        const at: number[] = [];
        for (let j = 0; j < N; j++) {
            const inv = (255 - (N - 1 - j)) % 255;
            let v = 0;
            for (let i = 0; i <= L; i++) if (C[i]) v ^= EXP[(LOG[C[i]!]! + i * inv) % 255]!;
            if (!v) at.push(j);
        }
        if (at.length !== L) return fail();
        // Forney: Omega = S C mod x^p
        const omega = new Uint8Array(p);
        for (let i = 0; i < p; i++) for (let j = 0; j <= Math.min(i, L); j++) omega[i] = omega[i]! ^ mul(C[j]!, S[i - j]!);
        for (const j of at) {
            const e = N - 1 - j, inv = (255 - e) % 255;
            let num = 0, den = 0;
            for (let i = 0; i < p; i++) if (omega[i]) num ^= EXP[(LOG[omega[i]!]! + i * inv) % 255]!;
            for (let i = 1; i <= L; i += 2) if (C[i]) den ^= EXP[(LOG[C[i]!]! + (i - 1) * inv) % 255]!;
            if (!den) return fail();
            w[j] = w[j]! ^ mul(EXP[e]!, div(num, den));
        }
        return { data: w.subarray(0, N - p), errors: L };
    }
}

/** pack bits (most significant first) into bytes; the length must be a multiple of 8 */
export function packBytes(bits: ArrayLike<number>): Uint8Array {
    if (bits.length % 8) throw new Error("packBytes needs a multiple of 8 bits");
    const out = new Uint8Array(bits.length / 8);
    for (let i = 0; i < bits.length; i++) out[i >> 3] = (out[i >> 3]! << 1) | (bits[i]! & 1);
    return out;
}
export function unpackBytes(bytes: ArrayLike<number>): Uint8Array {
    const out = new Uint8Array(bytes.length * 8);
    for (let i = 0; i < out.length; i++) out[i] = (bytes[i >> 3]! >> (7 - (i & 7))) & 1;
    return out;
}

// ---- interleaving, CRC, differential coding -------------------------------
/**
 * Permutation of a block of `n` items written row by row into `depth` rows and read column by column (cells past the
 * end of the block are skipped). `perm[i]` is the input index of output i. A burst of up to `depth` errors on the
 * channel lands in different stretches of about n/depth items after de-interleaving.
 */
export function interleaverPermutation(n: number, depth: number): Int32Array {
    const rows = Math.max(1, Math.min(depth, n)), cols = Math.ceil(n / rows), perm = new Int32Array(n);
    // rows are filled to equal length except that the first (n mod rows) get one more
    const long = n % rows, short = Math.floor(n / rows);
    const start = (r: number) => r * short + Math.min(r, long), length = (r: number) => short + (r < long ? 1 : 0);
    let i = 0;
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) if (c < length(r)) perm[i++] = start(r) + c;
    return perm;
}
export function interleave<T extends Uint8Array | Float32Array>(x: T, perm: Int32Array): T {
    const out = x.slice() as T;
    for (let i = 0; i < perm.length; i++) out[i] = x[perm[i]!]!;
    return out;
}
export function deinterleave<T extends Uint8Array | Float32Array>(x: T, perm: Int32Array): T {
    const out = x.slice() as T;
    for (let i = 0; i < perm.length; i++) out[perm[i]!] = x[i]!;
    return out;
}

/** CRC-16/CCITT-FALSE (polynomial 0x1021, initial 0xFFFF) over a bit sequence */
export function crc16(bits: ArrayLike<number>): number {
    let c = 0xffff;
    for (let i = 0; i < bits.length; i++) {
        const top = ((c >> 15) ^ bits[i]!) & 1;
        c = (c << 1) & 0xffff;
        if (top) c ^= 0x1021;
    }
    return c;
}

/** differential encoding: y[n] = d[n] ^ y[n-1]; an inverted stream still decodes correctly */
export class Differential {
    private last = 0;
    reset() { this.last = 0; }
    encode(bits: ArrayLike<number>): Uint8Array {
        return Uint8Array.from(bits as ArrayLike<number>, b => (this.last ^= b & 1));
    }
    decode(bits: ArrayLike<number>): Uint8Array {
        return Uint8Array.from(bits as ArrayLike<number>, b => { const v = (b ^ this.last) & 1; this.last = b & 1; return v; });
    }
}
