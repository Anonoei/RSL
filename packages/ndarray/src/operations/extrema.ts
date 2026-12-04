// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar } from "../scalar";

/** the extreme of a single value is the value; complex numbers have no order */
function only(name: string): Partial<utils.op_lut> {
    return {
        [utils.OP.SIMPLE]: (a: number) => a,
        [utils.OP.COMPLEX]: () => { throw new Error(`${name}: complex input not supported`); },
    };
}

export const _min = only("min");
export const _max = only("max");

export function minGet(a: scalar) { return _min[utils.LUT_S(a)]!; }
export function maxGet(a: scalar) { return _max[utils.LUT_S(a)]!; }

export function min(a: scalar) { return minGet(a)(a); }
export function max(a: scalar) { return maxGet(a)(a); }
