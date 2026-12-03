// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Irregular repeat-accumulate LDPC codes in the form of DVB-S2 (EN 302 307-1 5.3.2): the parity bits are an accumulator
 * fed by the information bits, and a table lists, for each group of 360 information bits, the parity addresses that the
 * first bit of the group touches; the rest of the group touches them shifted by q = (n - k) / 360 per bit. Decoding is
 * normalized min-sum on the code's check graph.
 */
export interface LdpcResult {
    /** the n code bits as decided */
    bits: Uint8Array;
    /** every parity check holds */
    ok: boolean;
    iterations: number;
    /** parity checks failing before the first iteration and after each one */
    unsatisfied: number[];
}

const GROUP = 360;

export class IraLdpc {
    readonly parity: number;
    readonly q: number;
    private cnPtr: Int32Array;           // checks' edge ranges
    private cnVar: Int32Array;           // the variable of each edge, edges ordered by check
    private vnPtr: Int32Array;           // variables' edge lists
    private vnEdge: Int32Array;
    /** the parity addresses of every information bit */
    private addr: Int32Array[] = [];

    constructor(readonly n: number, readonly k: number, rows: number[][]) {
        this.parity = n - k;
        if (this.parity % GROUP) throw new Error("LDPC: n - k has to be a multiple of 360");
        this.q = this.parity / GROUP;
        if (rows.length * GROUP !== k) throw new Error(`LDPC: ${rows.length} address rows do not cover ${k} information bits`);
        for (let i = 0; i < k; i++) {
            const row = rows[Math.floor(i / GROUP)]!, shift = (i % GROUP) * this.q;
            this.addr.push(Int32Array.from(row, x => (x + shift) % this.parity));
        }
        // the check graph: info bit i is in the checks of its addresses, parity bit j in checks j and j + 1
        const checks: number[][] = Array.from({ length: this.parity }, () => []);
        for (let i = 0; i < k; i++) for (const c of this.addr[i]!) checks[c]!.push(i);
        for (let j = 0; j < this.parity; j++) { checks[j]!.push(k + j); if (j + 1 < this.parity) checks[j + 1]!.push(k + j); }
        let edges = 0;
        for (const c of checks) edges += c.length;
        this.cnPtr = new Int32Array(this.parity + 1);
        this.cnVar = new Int32Array(edges);
        const deg = new Int32Array(n);
        let e = 0;
        checks.forEach((c, i) => { this.cnPtr[i] = e; for (const v of c) { this.cnVar[e++] = v; deg[v]!++; } });
        this.cnPtr[this.parity] = e;
        this.vnPtr = new Int32Array(n + 1);
        for (let v = 0; v < n; v++) this.vnPtr[v + 1] = this.vnPtr[v]! + deg[v]!;
        this.vnEdge = new Int32Array(edges);
        const fill = new Int32Array(n);
        for (let c = 0; c < this.parity; c++) for (let x = this.cnPtr[c]!; x < this.cnPtr[c + 1]!; x++) { const v = this.cnVar[x]!; this.vnEdge[this.vnPtr[v]! + fill[v]!++] = x; }
    }

    /** the codeword: the k information bits, then the n - k parity bits */
    encode(info: ArrayLike<number>): Uint8Array {
        if (info.length !== this.k) throw new Error(`LDPC: ${this.k} information bits, not ${info.length}`);
        const out = new Uint8Array(this.n);
        for (let i = 0; i < this.k; i++) {
            const b = info[i]! & 1;
            out[i] = b;
            if (b) for (const c of this.addr[i]!) out[this.k + c]! ^= 1;
        }
        for (let j = 1; j < this.parity; j++) out[this.k + j]! ^= out[this.k + j - 1]!;
        return out;
    }

    /** whether every parity check of these bits holds */
    syndromeZero(bits: ArrayLike<number>): boolean {
        for (let c = 0; c < this.parity; c++) {
            let s = 0;
            for (let x = this.cnPtr[c]!; x < this.cnPtr[c + 1]!; x++) s ^= bits[this.cnVar[x]!]!;
            if (s) return false;
        }
        return true;
    }

    /** normalized min-sum; `llr` is log P(0)/P(1) of each code bit (negative for a 1) */
    private unsatisfied(total: Float32Array): number {
        let failing = 0;
        for (let c = 0; c < this.parity; c++) {
            let odd = 0;
            for (let x = this.cnPtr[c]!; x < this.cnPtr[c + 1]!; x++) if (total[this.cnVar[x]!]! < 0) odd ^= 1;
            failing += odd;
        }
        return failing;
    }

    decode(llr: ArrayLike<number>, maxIter = 50, alpha = 0.8): LdpcResult {
        const n = this.n, E = this.cnVar.length, v2c = new Float32Array(E), c2v = new Float32Array(E), total = new Float32Array(n), bits = new Uint8Array(n);
        for (let x = 0; x < E; x++) v2c[x] = llr[this.cnVar[x]!]!;
        for (let v = 0; v < n; v++) total[v] = llr[v]!;
        let it = 0;
        const decide = () => { for (let v = 0; v < n; v++) bits[v] = total[v]! < 0 ? 1 : 0; return this.syndromeZero(bits); };
        // parity checks still failing before the first iteration and after each one
        const unsatisfied: number[] = [this.unsatisfied(total)];
        if (decide()) return { bits, ok: true, iterations: 0, unsatisfied };
        for (it = 1; it <= maxIter; it++) {
            for (let c = 0; c < this.parity; c++) {
                const a = this.cnPtr[c]!, b = this.cnPtr[c + 1]!;
                let min1 = Infinity, min2 = Infinity, at = -1, sign = 1;
                for (let x = a; x < b; x++) {
                    const m = v2c[x]!, abs = m < 0 ? -m : m;
                    if (m < 0) sign = -sign;
                    if (abs < min1) { min2 = min1; min1 = abs; at = x; } else if (abs < min2) min2 = abs;
                }
                for (let x = a; x < b; x++) {
                    const m = v2c[x]!, s = m < 0 ? -sign : sign;
                    c2v[x] = alpha * s * (x === at ? min2 : min1);
                }
            }
            for (let v = 0; v < n; v++) {
                let t = llr[v]!;
                for (let p = this.vnPtr[v]!; p < this.vnPtr[v + 1]!; p++) t += c2v[this.vnEdge[p]!]!;
                total[v] = t;
                for (let p = this.vnPtr[v]!; p < this.vnPtr[v + 1]!; p++) v2c[this.vnEdge[p]!] = t - c2v[this.vnEdge[p]!]!;
            }
            const done = decide();
            unsatisfied.push(done ? 0 : this.unsatisfied(total));
            if (done) return { bits, ok: true, iterations: it, unsatisfied };
        }
        return { bits, ok: false, iterations: maxIter, unsatisfied };
    }
}
