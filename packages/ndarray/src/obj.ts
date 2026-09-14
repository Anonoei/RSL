// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
export type { scalar, complex } from "./scalar";
import { complex } from "./scalar";

export type dtype_name =
    | "i8" | "i16" | "i32" | "i64"
    | "ui8" | "ui16" | "ui32" | "ui64"
    | "f32" | "f64"
    | "cf32" | "cf64";

export enum dtype_lut {
    "i8"  = "i8",  "int8"  = "i8",
    "i16" = "i16", "int16" = "i16",
    "i32" = "i32", "int32" = "i32",
    "i64" = "i64", "int64" = "i64",

    "ui8"  = "ui8",  "uint8" = "ui8",
    "ui16" = "ui16", "uint16" = "ui16",
    "ui32" = "ui32", "uint32" = "ui32",
    "ui64" = "ui64", "uint64" = "ui64",

    "f32"  = "f32",  "float32" = "f32",
    "f64"  = "f64",  "float64" = "f64",
    "cf32" = "cf32", "complexfloat32" = "cf32",
    "cf64" = "cf64", "complexfloat64" = "cf64",
}

export type data = DataView |
    Int8Array | Int16Array | Int32Array | BigInt64Array |
    Uint8Array | Uint16Array | Uint32Array | BigUint64Array |
    Float32Array | Float64Array |
    complex[];

export type shape = number[];
export type strides = number[];
