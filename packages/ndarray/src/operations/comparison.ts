// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar, complex } from "../scalar";

export function leGet(a: scalar, b: scalar) { return _le[utils.LUT(a, b)]; }
export function ltGet(a: scalar, b: scalar) { return _lt[utils.LUT(a, b)]; }
export function geGet(a: scalar, b: scalar) { return _ge[utils.LUT(a, b)]; }
export function gtGet(a: scalar, b: scalar) { return _gt[utils.LUT(a, b)]; }

export function le(a: scalar, b: scalar) { return leGet(a, b)(a, b); }
export function lt(a: scalar, b: scalar) { return ltGet(a, b)(a, b); }
export function ge(a: scalar, b: scalar) { return geGet(a, b)(a, b); }
export function gt(a: scalar, b: scalar) { return gtGet(a, b)(a, b); }

export const _le: utils.op_lut = {
    [utils.OP.SIMPLE]: function(a: number, b: number) {
        return a <= b;
    },
    [utils.OP.COMPLEX]: function(a: complex, b: complex) {
        return a.real <= b.real && a.imag <= b.imag;
    },
    [utils.OP.MIXED_L]: function(a: complex, b: number) {
        return a.real <= b;
    },
    [utils.OP.MIXED_R]: function(a: number, b: complex) {
        return a <= b.real;
    }
}
export const _lt: utils.op_lut = {
    [utils.OP.SIMPLE]: function(a: number, b: number) {
        return a < b;
    },
    [utils.OP.COMPLEX]: function(a: complex, b: complex) {
        return a.real < b.real && a.imag < b.imag;
    },
    [utils.OP.MIXED_L]: function(a: complex, b: number) {
        return a.real < b;
    },
    [utils.OP.MIXED_R]: function(a: number, b: complex) {
        return a < b.real;
    },
}

export const _ge: utils.op_lut = {
    [utils.OP.SIMPLE]: function(a: number, b: number) {
        return a >= b;
    },
    [utils.OP.COMPLEX]: function(a: complex, b: complex) {
        return a.real >= b.real && a.imag >= b.imag;
    },
    [utils.OP.MIXED_L]: function(a: complex, b: number) {
        return a.real >= b;
    },
    [utils.OP.MIXED_R]: function(a: number, b: complex) {
        return a >= b.real;
    },
}

export const _gt: utils.op_lut = {
    [utils.OP.SIMPLE]: function(a: number, b: number) {
        return a > b;
    },
    [utils.OP.COMPLEX]: function(a: complex, b: complex) {
        return a.real > b.real && a.imag > b.imag;
    },
    [utils.OP.MIXED_L]: function(a: complex, b: number) {
        return a.real > b;
    },
    [utils.OP.MIXED_R]: function(a: number, b: complex) {
        return a > b.real;
    },
}
