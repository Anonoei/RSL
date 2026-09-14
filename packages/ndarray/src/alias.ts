// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import type { scalar } from "./scalar";
import type { shape } from "./obj";
import { ndarray, dt } from "./ndarray";

/** the same data with another shape (`ndarray.reshape`) */
export const reshape = (a: ndarray, shape: shape) => a.reshape(...shape);
/** the same memory read as another dtype */
export const view = (a: ndarray, d: dt.Udtype) => a.view(d);
/** a converted copy */
export const to = (a: ndarray, d: dt.Udtype) => a.astype(d);
/** a converted copy (NumPy `astype`) */
export const astype = to;
/** an independent copy */
export const copy = (a: ndarray) => a.copy();
/** the elements as a plain array, in row-major order */
export const flatten = (a: ndarray) => a.flatten();

/** smallest element of a real array */
export const min = (a: ndarray) => a.min();
/** largest element of a real array */
export const max = (a: ndarray) => a.max();
/** flat index of the smallest element */
export const argmin = (a: ndarray) => a.argmin();
/** flat index of the largest element */
export const argmax = (a: ndarray) => a.argmax();
/** sum of all elements */
export const sum = (a: ndarray) => a.sum();
/** mean of all elements */
export const mean = (a: ndarray) => a.mean();
/** running sum of the flattened array */
export const cumsum = (a: ndarray) => a.cumsum();

/** magnitude, element by element */
export const abs = (a: ndarray) => a.abs();
/** squared magnitude, element by element */
export const mag2 = (a: ndarray) => a.mag2();
/** phase in radians, element by element */
export const angle = (a: ndarray) => a.angle();
/** complex conjugate */
export const conj = (a: ndarray) => a.conj();
/** e to the power of each element */
export const exp = (a: ndarray) => a.exp();
/** natural logarithm */
export const log = (a: ndarray) => a.log();
/** base 2 logarithm */
export const log2 = (a: ndarray) => a.log2();
/** base 10 logarithm */
export const log10 = (a: ndarray) => a.log10();
/** principal square root */
export const sqrt = (a: ndarray) => a.sqrt();
/** sine of a real array */
export const sin = (a: ndarray) => a.sin();
/** cosine of a real array */
export const cos = (a: ndarray) => a.cos();
/** tangent of a real array */
export const tan = (a: ndarray) => a.tan();
/** limits each element of a real array to [lo, hi] */
export const clip = (a: ndarray, lo: number, hi: number) => a.clip(lo, hi);

/** a + b, with broadcasting */
export const add = (a: ndarray, b: scalar | ndarray) => a.add(b);
/** a - b, with broadcasting */
export const sub = (a: ndarray, b: scalar | ndarray) => a.sub(b);
/** a * b, element by element, with broadcasting */
export const mul = (a: ndarray, b: scalar | ndarray) => a.mul(b);
/** a / b, with broadcasting */
export const div = (a: ndarray, b: scalar | ndarray) => a.div(b);
/** inner or matrix product of 1-D and 2-D arrays, without conjugation */
export const dot = (a: ndarray, b: ndarray) => a.dot(b);
