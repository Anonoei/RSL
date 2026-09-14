// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { shape, strides } from "./obj";

export const findShape = function(arr: Array<any>): shape {
    const out: shape = [];
    let cur: any = arr;
    while (Array.isArray(cur)) { out.push(cur.length); cur = cur[0]; }
    return out;
}
export const flatten = function(arr: Array<any>, out: Array<any> = []): Array<any> {
    for (let i = 0; i < arr.length; i++) {
        if (Array.isArray(arr[i])) flatten(arr[i], out);
        else out.push(arr[i]);
    }
    return out;
}
export const calculateStrides = function(shape: shape): strides {
    const strides: strides = new Array(shape.length);
    let stride = 1;
    for (let i = shape.length - 1; i >= 0; i--) { strides[i] = stride; stride *= shape[i]!; }
    return strides;
}
export const calculateSize = function(shape: shape): number {
    return shape.reduce((a, b) => a * b, 1);
}
/** Resolve a single -1 in a requested shape against a total size */
export const resolveShape = function(newShape: shape, size: number): shape {
    const out = [...newShape];
    const unknown = out.indexOf(-1);
    if (unknown >= 0) {
        const known = calculateSize(out.filter((_, i) => i !== unknown) as number[]);
        out[unknown] = known === 0 ? 0 : size / known;
    }
    return out;
}
