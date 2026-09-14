// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar, complex } from "../scalar";

export function  absGet(a: scalar) { return _abs[utils.LUT_S(a)]!; }
export function sqrtGet(a: scalar) { return utils.NI[utils.LUT_S(a)]!; }
export function clipGet(a: scalar, b: scalar) { return utils.NI[utils.LUT(a, b)]!; }

export function  abs(a: scalar) { return absGet(a)(a); }
export function sqrt(a: scalar) { return sqrtGet(a)(a); }
export function clip(a: scalar, b: scalar) { return clipGet(a, b)(a, b); }

export const _abs: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        return Math.abs(a);
    },
    [utils.OP.COMPLEX]: function(a: complex): number {
        return Math.sqrt(a.real**2 + a.imag**2);
    }
}
