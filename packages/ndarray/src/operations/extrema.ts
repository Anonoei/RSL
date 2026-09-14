// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar, complex } from "../scalar";

export function minGet(a: scalar) { return _min[utils.LUT_S(a)]!; }
export function maxGet(a: scalar) { return _max[utils.LUT_S(a)]!; }

export function min(a: scalar) { return minGet(a)(a); }
export function max(a: scalar) { return maxGet(a)(a); }

export const _min: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        throw new Error("Not implemented!");
    },
    [utils.OP.COMPLEX]: function(a: complex): number {
        throw new Error("Not implemented!");
    }
}

export const _max: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        throw new Error("Not implemented!");
    },
    [utils.OP.COMPLEX]: function(a: complex): number {
        throw new Error("Not implemented!");
    }
}
