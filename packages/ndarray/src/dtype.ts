// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
export type TypedArray =
    Int8Array | Int16Array | Int32Array |
    Uint8Array | Uint16Array | Uint32Array |
    Float32Array | Float64Array;

export type Kind = "i" | "u" | "f" | "c";

/** A dtype descriptor. Complex dtypes store interleaved [re, im] pairs in a base float array. */
export class Dtype {
    constructor(
        readonly name: string,
        readonly kind: Kind,
        readonly base: { new (x: any, off?: number, len?: number): TypedArray; BYTES_PER_ELEMENT: number },
    ) {}
    get complex() { return this.kind === "c"; }
    get float() { return this.kind === "f" || this.kind === "c"; }
    /** components per element (2 for complex) */
    get ncomp() { return this.kind === "c" ? 2 : 1; }
    /** bytes per element */
    get itemsize() { return this.base.BYTES_PER_ELEMENT * this.ncomp; }
    alloc(n: number): TypedArray { return new this.base(n * this.ncomp); }
    toString() { return this.name; }
}
export type Tdtype = Dtype;
export type Udtype = Dtype | string;

export const i8 = new Dtype("i8", "i", Int8Array);
export const i16 = new Dtype("i16", "i", Int16Array);
export const i32 = new Dtype("i32", "i", Int32Array);
export const ui8 = new Dtype("ui8", "u", Uint8Array);
export const ui16 = new Dtype("ui16", "u", Uint16Array);
export const ui32 = new Dtype("ui32", "u", Uint32Array);
export const f32 = new Dtype("f32", "f", Float32Array);
export const f64 = new Dtype("f64", "f", Float64Array);
export const cf32 = new Dtype("cf32", "c", Float32Array);
export const cf64 = new Dtype("cf64", "c", Float64Array);

export const from_complex = new Map<Dtype, Dtype>([[cf32, f32], [cf64, f64]]);
export const to_complex = new Map<Dtype, Dtype>([[f32, cf32], [f64, cf64]]);

export const map = new Map<string, Dtype>([
    ["i8", i8], ["int8", i8], ["i16", i16], ["int16", i16], ["i32", i32], ["int32", i32],
    ["ui8", ui8], ["uint8", ui8], ["ui16", ui16], ["uint16", ui16], ["ui32", ui32], ["uint32", ui32],
    ["f32", f32], ["float32", f32], ["f64", f64], ["float64", f64],
    ["cf32", cf32], ["complex64", cf32], ["cf64", cf64], ["complex128", cf64],
]);

export function from_str(name: string): Dtype {
    const d = map.get(name);
    if (d === undefined) throw new Error(`Unknown dtype '${name}'`);
    return d;
}
export function resolve(d: Udtype): Dtype { return typeof d === "string" ? from_str(d) : d; }
export function is_complex(d: Udtype) { return resolve(d).complex; }

/** dtype matching a typed array's constructor (real only) */
export function from_array(a: TypedArray): Dtype {
    for (const d of [i8, i16, i32, ui8, ui16, ui32, f32, f64]) if (a instanceof d.base) return d;
    throw new Error("Unsupported typed array");
}

/** numpy-like result dtype for a binary operation. `div` forces a float result. */
export function promote(a: Dtype, b: Dtype, div = false): Dtype {
    if (a === b && !(div && !a.float)) return a;
    const wide = a.base === Float64Array || b.base === Float64Array;
    if (a.complex || b.complex) {
        const bigInt = (d: Dtype) => !d.float && d.base.BYTES_PER_ELEMENT > 2;
        return wide || bigInt(a) || bigInt(b) ? cf64 : cf32;
    }
    if (a.float || b.float) {
        const small = (d: Dtype) => d.float ? d === f32 : d.base.BYTES_PER_ELEMENT <= 2;
        return small(a) && small(b) ? f32 : f64;
    }
    if (div) return f64;
    const sa = a.base.BYTES_PER_ELEMENT, sb = b.base.BYTES_PER_ELEMENT;
    if (a.kind === b.kind) return sa >= sb ? a : b;
    return i32;
}
