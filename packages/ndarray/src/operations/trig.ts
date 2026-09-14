// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar, complex } from "../scalar";

export function  sinGet(a: scalar) { return utils.NI[utils.LUT_S(a)]!; }
export function  cosGet(a: scalar) { return utils.NI[utils.LUT_S(a)]!; }
export function  tanGet(a: scalar) { return utils.NI[utils.LUT_S(a)]!; }
export function asinGet(a: scalar) { return utils.NI[utils.LUT_S(a)]!; }
export function acosGet(a: scalar) { return utils.NI[utils.LUT_S(a)]!; }
export function atanGet(a: scalar) { return utils.NI[utils.LUT_S(a)]!; }

export function  sin(a: scalar) { return  sinGet(a)(a); }
export function  cos(a: scalar) { return  cosGet(a)(a); }
export function  tan(a: scalar) { return  tanGet(a)(a); }
export function asin(a: scalar) { return asinGet(a)(a); }
export function acos(a: scalar) { return acosGet(a)(a); }
export function atan(a: scalar) { return atanGet(a)(a); }
