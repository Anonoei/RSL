// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
export class LFSR {
    _seed: Array<number>;
    lfsr: Array<number>;
    constructor(seed: Array<number>) {
        this._seed = seed;
        this.lfsr = [...seed];
    }

    reset() { this.lfsr = [...this._seed]; }
    get_bit(): number { return 0; }
}

export class Fibonacci extends LFSR {
    taps: Array<number>;
    constructor(seed: Array<number>, taps: Array<number>) {
        super(seed);
        this.taps = taps;
    }

    get_bit() {
        const tapIndices = this.taps.map(t => t -1);
        const feedback = tapIndices.reduce((acc, idx) => acc ^ this.lfsr[idx],0);
        const newBit = feedback & 1;

        for (let i = this.lfsr.length - 1; i > 0; i--) {
            this.lfsr[i] = this.lfsr[i-1];
        }

        this.lfsr[0] = newBit;

        return this.lfsr[this.lfsr.length-1];
    }
}

export class Galois extends LFSR {
    toggle: Array<number>;
    constructor(seed: Array<number>, toggle: Array<number>) {
        super(seed);
        this.toggle = toggle;
    }
}

/** shifts toward index 0: the bit leaving there is the output and, when set, flips the cells named by `toggle` */
export class GaloisLeft extends Galois {
    get_bit() {
        const out = this.lfsr[0]!;
        for (let i = 1; i < this.lfsr.length; i++) this.lfsr[i-1] = this.lfsr[i]!;
        this.lfsr[this.lfsr.length-1] = 0;
        if (out) for (let i = 0; i < this.lfsr.length; i++) this.lfsr[i]! ^= this.toggle[i]!;
        return out;
    }
}

/** shifts toward the last index: the bit leaving there is the output and, when set, flips the cells in `toggle` */
export class GaloisRight extends Galois {
    get_bit() {
        const out = this.lfsr[this.lfsr.length - 1]!;
        for (let i = this.lfsr.length - 1; i > 0; i--) this.lfsr[i] = this.lfsr[i-1]!;
        this.lfsr[0] = 0;
        if (out) for (let i = 0; i < this.lfsr.length; i++) this.lfsr[i]! ^= this.toggle[i]!;
        return out;
    }
}

const PRBS_TAPS: Record<number, number[]> = { 7: [7, 6], 9: [9, 5], 11: [11, 9], 15: [15, 14], 20: [20, 3], 23: [23, 18], 31: [31, 28] };

/** Standard PRBS-n bits from a Fibonacci LFSR (default seed: all ones) */
export function prbs(order: number, length: number, seed?: Array<number>): Uint8Array {
    const taps = PRBS_TAPS[order];
    if (!taps) throw new Error(`Unsupported PRBS order ${order}`);
    const lfsr = new Fibonacci(seed ?? new Array(order).fill(1), taps);
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = lfsr.get_bit();
    return out;
}

/** Linear recurrence x[k+L] = XOR(x[k+t] for t in taps), emitting x from index `skip` (the RPPS form of a sequence) */
export function recurrence(taps: number[], init: number[], n: number, skip = 0): Uint8Array {
    const L = init.length, x = new Uint8Array(L + skip + n);
    for (let i = 0; i < L; i++) x[i] = init[i]! & 1;
    for (let k = 0; k + L < x.length; k++) {
        let b = 0;
        for (const t of taps) b ^= x[k + t]!;
        x[k + L] = b;
    }
    return x.slice(skip, skip + n);
}

/** DVB-S/S2 energy dispersal / baseband scrambler sequence, 1 + x^14 + x^15 (EN 302 307) */
export const dvbEnergy = (n: number) => recurrence([0, 1], [0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1], n, 15);
/** CCSDS pseudo-randomizer, 1 + x^3 + x^5 + x^7 + x^8 (CCSDS 131.0-B) */
export const ccsds = (n: number) => recurrence([0, 3, 5, 7], [0, 1, 0, 1, 1, 0, 0, 0], n, 8);

/** XOR bits with a scrambling sequence (the same call scrambles and descrambles). The sequence restarts at bit 0. */
export function scramble(bits: ArrayLike<number>, seq: (n: number) => Uint8Array): Uint8Array {
    const s = seq(bits.length), out = new Uint8Array(bits.length);
    for (let i = 0; i < out.length; i++) out[i] = (bits[i]! ^ s[i]!) & 1;
    return out;
}
