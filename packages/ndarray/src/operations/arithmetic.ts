// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar, complex } from "../scalar";

export function addGet(a: scalar, b: scalar) { return _add[utils.LUT(a, b)]; }
export function subGet(a: scalar, b: scalar) { return _sub[utils.LUT(a, b)]; }
export function mulGet(a: scalar, b: scalar) { return _mul[utils.LUT(a, b)]; }
export function divGet(a: scalar, b: scalar) { return _div[utils.LUT(a, b)]; }

export function add(a: scalar, b: scalar) { return addGet(a, b)(a, b); }
export function sub(a: scalar, b: scalar) { return subGet(a, b)(a, b); }
export function mul(a: scalar, b: scalar) { return mulGet(a, b)(a, b); }
export function div(a: scalar, b: scalar) { return divGet(a, b)(a, b); }


function conj(a: complex) { return {real: a.real, imag: -a.imag}; }
export function _cM(a: number, b: number, c: number, d: number): complex {
    return {
        real: a*c - b*d,
        imag: a*d + b*c
    }
}
export function _cD(a: number, b: number, c: number, d: number): complex {
    return {
        real: (a*c + b*d)/(c**2+d**2),
        imag: (b*c - a*d)/(c**2+d**2)
    }
}

export const _add: utils.op_lut = {
    [utils.OP.SIMPLE]: function(a: number, b: number): number {
        return a + b;
    },
    [utils.OP.COMPLEX]: function(a: complex, b: complex): complex {
        return {
            real: a.real + b.real,
            imag: a.imag + b.imag
        };
    },
    [utils.OP.MIXED_L]: function(a: complex, b: number): complex {
        return {
            real: a.real + b,
            imag: a.imag
        }
    },
    [utils.OP.MIXED_R]: function(a: number, b: complex): complex {
        // return a + b.real
        return {
            real: a + b.real,
            imag: b.imag,
        }
    }
}

export const _sub: utils.op_lut = {
    [utils.OP.SIMPLE]: function(a: number, b: number): number {
        return a - b;
    },
    [utils.OP.COMPLEX]: function(a: complex, b: complex): complex {
        return {
            real: a.real - b.real,
            imag: a.imag - b.imag
        };
    },
    [utils.OP.MIXED_L]: function(a: complex, b: number): complex {
        return _add[utils.OP.MIXED_L](a, -b);
    },
    [utils.OP.MIXED_R]: function(a: number, b: complex): complex {
        return _add[utils.OP.MIXED_R](a, {real: -b.real, imag: -b.imag});
    }
}

export const _mul: utils.op_lut = {
    [utils.OP.SIMPLE]: function(a: number, b: number): number {
        return a * b;
    },
    [utils.OP.COMPLEX]: function(a: complex, b: complex): complex {
        return _cM(a.real, a.imag, b.real, b.imag);
    },
    [utils.OP.MIXED_L]: function(a: complex, b: number): complex {
        return {
            real: a.real * b,
            imag: a.imag * b
        }
    },
    [utils.OP.MIXED_R]: function(a: number, b: complex): complex {
        // return a * b.real
        return {
            real: a * b.real,
            imag: a * b.imag,
        }
    }
}

export const _div: utils.op_lut = {
    [utils.OP.SIMPLE]: function(a: number, b: number): number {
        return a / b;
    },
    [utils.OP.COMPLEX]: function(a: complex, b: complex): complex {
        return _cD(a.real, a.imag, b.real, b.imag);
    },
    [utils.OP.MIXED_L]: function(a: complex, b: number): complex {
        return {
            real: a.real / b,
            imag: a.imag / b
        }
    },
    [utils.OP.MIXED_R]: function(a: number, b: complex): complex {
        return _cD(a, 0, b.real, b.imag);
    },
}
