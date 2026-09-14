// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar, complex } from "../scalar";

export function angleGet(a: scalar) { return _angle[utils.LUT_S(a)]!; }
export function  conjGet(a: scalar) { return  _conj[utils.LUT_S(a)]!; }

export function angle(a: scalar) { return angleGet(a)(a); }
export function  conj(a: scalar) { return  conjGet(a)(a); }

export const _angle: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        return Math.atan2(0, a);
    },
    [utils.OP.COMPLEX]: function(a: complex): number {
        return Math.atan2(a.imag, a.real);
    }
}

export const _conj: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        return a;
    },
    [utils.OP.COMPLEX]: function(a: complex): complex {
        return {
            real: a.real,
            imag: -a.imag
        }
    }
}
