// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar, complex } from "../scalar";

import { _mul } from "./arithmetic";

export function   expGet(a: scalar) { return _exp[utils.LUT_S(a)]!; }
export function  log2Get(a: scalar) { return _log2[utils.LUT_S(a)]!; }
export function log10Get(a: scalar) { return _log10[utils.LUT_S(a)]!; }

export function   exp(a: scalar) { return   expGet(a)(a); }
export function  log2(a: scalar) { return  log2Get(a)(a); }
export function log10(a: scalar) { return log10Get(a)(a); }

export const _exp: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        return Math.exp(a);
    },
    [utils.OP.COMPLEX]: function(a: complex): complex {
        return _mul[utils.OP.MIXED_L](
            {real: Math.cos(a.imag), imag: Math.sin(a.imag)},
            Math.exp(a.real)
        )
    }
}

export const _log2: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        return Math.log2(a);
    },
    [utils.OP.COMPLEX]: function(a: complex): complex {
        return { real: Math.log(Math.hypot(a.real, a.imag)) / Math.LN2, imag: Math.atan2(a.imag, a.real) / Math.LN2 };
    }
}

export const _log10: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        return Math.log10(a);
    },
    [utils.OP.COMPLEX]: function(a: complex): complex {
        return { real: Math.log(Math.hypot(a.real, a.imag)) / Math.LN10, imag: Math.atan2(a.imag, a.real) / Math.LN10 };
    }
}
