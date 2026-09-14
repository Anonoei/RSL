// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import {leGet, ltGet, geGet, gtGet,
    le, lt, ge, gt} from "./comparison";

import {addGet, subGet, mulGet, divGet,
    add, sub, mul, div} from "./arithmetic";
import {sinGet, cosGet, tanGet, asinGet, acosGet, atanGet,
    sin, cos, tan, asin, acos, atan} from "./trig";
import {angleGet, conjGet,
    angle, conj} from "./complex";
import {minGet, maxGet,
    min, max} from "./extrema";
import {expGet, log2Get, log10Get,
    exp, log2, log10} from "./log";
import {absGet, sqrtGet, clipGet,
    abs, sqrt, clip} from "./misc";


const op = {
    leGet, ltGet, geGet, gtGet,
        le, lt, ge, gt,
    addGet, subGet, mulGet, divGet,
        add, sub, mul, div,
    sinGet, cosGet, tanGet, asinGet, acosGet, atanGet,
        sin, cos, tan, asin, acos, atan,
    angleGet, conjGet,
        angle, conj,
    minGet, maxGet,
        min, max,
    expGet, log2Get, log10Get,
        exp, log2, log10,
    absGet, sqrtGet, clipGet,
        abs, sqrt, clip,
}

export default op;
