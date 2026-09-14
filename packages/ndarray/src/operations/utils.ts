// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { scalar, complex } from "../scalar";

export const enum OP {
    SIMPLE,
    COMPLEX,
    MIXED_L,
    MIXED_R
}

export type op_key = "simple" | "complex" | "mixed_l" | "mixed_r" | string;
export type op_lut = Record<OP, Function>;

export function isNum(a: scalar) {
    return typeof a === "number";           // NaN included
}

export function LUT(a: scalar, b: scalar): OP {
    let a_isnum = isNum(a);
    let b_isnum = isNum(b);
    if (a_isnum && b_isnum)     return OP.SIMPLE;
    if (!a_isnum && !b_isnum)   return OP.COMPLEX;
    if (!a_isnum && b_isnum)    return OP.MIXED_L;
    if (a_isnum && !b_isnum)    return OP.MIXED_R;
    throw new Error(`Incompatible variables ${typeof a} ${typeof b}`);
}
export function LUT_S(a: scalar): OP {
    let isnum = isNum(a);
    if (isnum) return OP.SIMPLE;
    return OP.COMPLEX;
}

export const NI: Partial<op_lut> = {
    [OP.SIMPLE]: function(a: number): number {
        throw new Error("Not implemented!");
    },
    [OP.COMPLEX]: function(a: complex): number {
        throw new Error("Not implemented!");
    },
    [OP.MIXED_L]: function(a: complex): number {
        throw new Error("Not implemented!");
    },
    [OP.MIXED_R]: function(a: complex): number {
        throw new Error("Not implemented!");
    }
}
