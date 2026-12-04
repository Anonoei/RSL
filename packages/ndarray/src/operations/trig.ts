// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar } from "../scalar";

/** a function of a real number; complex input is refused, as the array methods do */
function real(name: string, fn: (x: number) => number): Partial<utils.op_lut> {
    return {
        [utils.OP.SIMPLE]: fn,
        [utils.OP.COMPLEX]: () => { throw new Error(`${name}: complex input not supported`); },
    };
}

const _sin = real("sin", Math.sin);
const _cos = real("cos", Math.cos);
const _tan = real("tan", Math.tan);
const _asin = real("asin", Math.asin);
const _acos = real("acos", Math.acos);
const _atan = real("atan", Math.atan);

export function sinGet(a: scalar) { return _sin[utils.LUT_S(a)]!; }
export function cosGet(a: scalar) { return _cos[utils.LUT_S(a)]!; }
export function tanGet(a: scalar) { return _tan[utils.LUT_S(a)]!; }
export function asinGet(a: scalar) { return _asin[utils.LUT_S(a)]!; }
export function acosGet(a: scalar) { return _acos[utils.LUT_S(a)]!; }
export function atanGet(a: scalar) { return _atan[utils.LUT_S(a)]!; }

export function sin(a: scalar) { return sinGet(a)(a); }
export function cos(a: scalar) { return cosGet(a)(a); }
export function tan(a: scalar) { return tanGet(a)(a); }
export function asin(a: scalar) { return asinGet(a)(a); }
export function acos(a: scalar) { return acosGet(a)(a); }
export function atan(a: scalar) { return atanGet(a)(a); }
