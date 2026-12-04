// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as utils from "./utils";
import { scalar, complex } from "../scalar";

export function  absGet(a: scalar) { return _abs[utils.LUT_S(a)]!; }
export function sqrtGet(a: scalar) { return _sqrt[utils.LUT_S(a)]!; }
export function clipGet(a: scalar) { return _clip[utils.LUT_S(a)]!; }

export function  abs(a: scalar) { return absGet(a)(a); }
export function sqrt(a: scalar) { return sqrtGet(a)(a); }
/** limits a real number to [lo, hi] */
export function clip(a: scalar, lo: number, hi: number) { return clipGet(a)(a, lo, hi); }

export const _abs: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        return Math.abs(a);
    },
    [utils.OP.COMPLEX]: function(a: complex): number {
        return Math.sqrt(a.real**2 + a.imag**2);
    }
}

export const _sqrt: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number): number {
        return Math.sqrt(a);
    },
    /** the principal root */
    [utils.OP.COMPLEX]: function(a: complex): complex {
        const r = Math.hypot(a.real, a.imag);
        return {
            real: Math.sqrt((r + a.real) / 2),
            imag: (a.imag < 0 || Object.is(a.imag, -0) ? -1 : 1) * Math.sqrt((r - a.real) / 2),
        };
    }
}

export const _clip: Partial<utils.op_lut> = {
    [utils.OP.SIMPLE]: function(a: number, lo: number, hi: number): number {
        return a < lo ? lo : a > hi ? hi : a;
    },
    [utils.OP.COMPLEX]: function(): never {
        throw new Error("clip: complex input not supported");
    }
}
