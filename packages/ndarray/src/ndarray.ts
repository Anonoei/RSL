// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as dt from "./dtype";
import * as utils from "./utils";
import type { Dtype, TypedArray } from "./dtype";
import type { scalar, complex } from "./scalar";
import type { shape } from "./obj";

export { dt };

export interface ndarrayOpts {
    dtype: dt.Udtype;
    shape?: shape;
}

const ADD = 0, SUB = 1, MUL = 2, DIV = 3;

function broadcastShapes(a: shape, b: shape): shape {
    const n = Math.max(a.length, b.length);
    const out: shape = [];
    for (let i = 0; i < n; i++) {
        const ia = i - (n - a.length), ib = i - (n - b.length);
        const da = ia >= 0 ? a[ia]! : 1, db = ib >= 0 ? b[ib]! : 1;
        if (da !== db && da !== 1 && db !== 1) {
            throw new Error(`operands could not be broadcast together with shapes (${a}) (${b})`);
        }
        out.push(da === 1 ? db : da);
    }
    return out;
}

/** flat source index for every flat output index when broadcasting `shape` to `out` */
function broadcastIndex(shape: shape, out: shape): Int32Array {
    const n = utils.calculateSize(out), nd = out.length, pad = nd - shape.length;
    const idx = new Int32Array(n);
    const st = new Array<number>(nd).fill(0);
    let s = 1;
    for (let d = shape.length - 1; d >= 0; d--) { st[d + pad] = shape[d] === 1 ? 0 : s; s *= shape[d]!; }
    const ctr = new Array<number>(nd).fill(0);
    let cur = 0;
    for (let k = 0; k < n; k++) {
        idx[k] = cur;
        for (let d = nd - 1; d >= 0; d--) {
            ctr[d]!++; cur += st[d]!;
            if (ctr[d]! < out[d]!) break;
            cur -= st[d]! * out[d]!; ctr[d] = 0;
        }
    }
    return idx;
}

/** whether an integer dtype holds the number exactly */
function fits(v: number, d: Dtype): boolean {
    const bits = 8 * d.base.BYTES_PER_ELEMENT, lo = d.kind === "u" ? 0 : -(2 ** (bits - 1));
    return Number.isInteger(v) && v >= lo && v < lo + 2 ** bits;
}

function coerce(b: scalar | ndarray, like: Dtype): ndarray {
    if (b instanceof ndarray) return b;
    if (typeof b === "number") {
        // a number that an integer array cannot hold must not wrap around: -1 beside ui8 is -1, not 255
        const d = like.float || fits(b, like) ? like : fits(b, dt.i32) ? dt.i32 : dt.f64;
        const r = ndarray._raw(d, [], d.alloc(1));
        r.data[0] = b;
        return r;
    }
    const d = like.complex ? like : (like.base === Float32Array ? dt.cf32 : dt.cf64);
    const r = ndarray._raw(d, [], d.alloc(1));
    r.data[0] = b.real; r.data[1] = b.imag;
    return r;
}

function binop(code: number, x: scalar | ndarray, y: scalar | ndarray): ndarray {
    const a = x instanceof ndarray ? x : coerce(x, (y as ndarray).dtype);
    const b = coerce(y, a.dtype);
    const outShape = broadcastShapes(a.shape, b.shape);
    const n = utils.calculateSize(outShape);
    const out = ndarray._raw(dt.promote(a.dtype, b.dtype, code === DIV), outShape);
    const access = (arr: ndarray): [Int32Array | null, number] =>
        arr.size === n ? [null, 1] : arr.size === 1 ? [null, 0] : [broadcastIndex(arr.shape, outShape), 0];
    const [ia, sa] = access(a), [ib, sb] = access(b);
    const A = a.data, B = b.data, O = out.data, ac = a.dtype.complex, bc = b.dtype.complex;
    if (!out.dtype.complex) {
        for (let k = 0; k < n; k++) {
            const p = A[ia ? ia[k]! : k * sa]!, q = B[ib ? ib[k]! : k * sb]!;
            O[k] = code === ADD ? p + q : code === SUB ? p - q : code === MUL ? p * q : p / q;
        }
        return out;
    }
    if (ac && bc && !ia && !ib && sa === 1 && sb === 1) {
        const m = 2 * n;
        if (code === ADD) for (let k = 0; k < m; k++) O[k] = A[k]! + B[k]!;
        else if (code === SUB) for (let k = 0; k < m; k++) O[k] = A[k]! - B[k]!;
        else if (code === MUL) {
            for (let k = 0; k < m; k += 2) {
                const p = A[k]!, q = A[k + 1]!, r = B[k]!, s = B[k + 1]!;
                O[k] = p * r - q * s; O[k + 1] = p * s + q * r;
            }
        } else {
            for (let k = 0; k < m; k += 2) {
                const p = A[k]!, q = A[k + 1]!, r = B[k]!, s = B[k + 1]!, d = r * r + s * s;
                O[k] = (p * r + q * s) / d; O[k + 1] = (q * r - p * s) / d;
            }
        }
        return out;
    }
    for (let k = 0; k < n; k++) {
        const i = ia ? ia[k]! : k * sa, j = ib ? ib[k]! : k * sb;
        const ar = ac ? A[2 * i]! : A[i]!, ai = ac ? A[2 * i + 1]! : 0;
        const br = bc ? B[2 * j]! : B[j]!, bi = bc ? B[2 * j + 1]! : 0;
        switch (code) {
            case ADD: O[2 * k] = ar + br; O[2 * k + 1] = ai + bi; break;
            case SUB: O[2 * k] = ar - br; O[2 * k + 1] = ai - bi; break;
            case MUL: O[2 * k] = ar * br - ai * bi; O[2 * k + 1] = ar * bi + ai * br; break;
            default: {
                const d = br * br + bi * bi;
                O[2 * k] = (ar * br + ai * bi) / d; O[2 * k + 1] = (ai * br - ar * bi) / d;
            }
        }
    }
    return out;
}

function fmtComplex(re: number, im: number) {
    return `${re}${im < 0 || Object.is(im, -0) ? "-" : "+"}${Math.abs(im)}j`;
}

export class ndarray {
    data!: TypedArray;
    dtype!: Dtype;
    shape!: shape;
    size!: number;

    constructor(data: Array<any> | ndarray | ArrayBuffer | TypedArray | number, opts: Partial<ndarrayOpts> = {}) {
        let d: Dtype | undefined = opts.dtype === undefined ? undefined : dt.resolve(opts.dtype);
        let shp: shape | undefined = opts.shape;
        let store: TypedArray;

        if (typeof data === "number") {
            d ??= dt.f32;
            shp ??= [data];
            store = d.alloc(utils.calculateSize(shp));
        } else if (data instanceof ndarray) {
            d ??= data.dtype;
            const c = data.astype(d);
            store = c.data; shp ??= [...data.shape];
        } else if (data instanceof ArrayBuffer) {
            d ??= dt.f32;
            store = new d.base(data);
            shp ??= [store.length / d.ncomp];
        } else if (ArrayBuffer.isView(data) && !(data instanceof DataView)) {
            const src = data as TypedArray;
            d ??= dt.from_array(src);
            store = d.alloc(src.length / d.ncomp);
            store.set(src as any);
            shp ??= [src.length / d.ncomp];
        } else {
            const flat = utils.flatten(data as any[]);
            const objs = flat.length > 0 && typeof flat[0] === "object";
            d ??= objs ? dt.cf32 : dt.f32;
            if (objs) {
                if (!d.complex) throw new Error("complex values need a complex dtype");
                shp ??= utils.findShape(data as any[]);
                store = d.alloc(flat.length);
                for (let i = 0; i < flat.length; i++) { store[2 * i] = flat[i].real; store[2 * i + 1] = flat[i].imag; }
            } else if (d.complex) {
                // flat numbers are interleaved [re, im, ...]
                if (flat.length % 2) throw new Error("interleaved complex data must have even length");
                if (shp === undefined) {
                    shp = utils.findShape(data as any[]);
                    if (shp.length) shp[shp.length - 1] = shp[shp.length - 1]! / 2;
                }
                store = d.alloc(flat.length / 2);
                store.set(flat);
            } else {
                shp ??= utils.findShape(data as any[]);
                store = d.alloc(flat.length);
                store.set(flat);
            }
        }
        const size = utils.calculateSize(shp);
        if (size * d.ncomp !== store.length) throw new Error(`shape (${shp}) does not match data size`);
        this.data = store; this.dtype = d; this.shape = shp; this.size = size;
    }

    /** wrap existing storage without copying (internal) */
    static _raw(dtype: Dtype, shape: shape, data?: TypedArray): ndarray {
        const a = Object.create(ndarray.prototype) as ndarray;
        const size = utils.calculateSize(shape);
        a.dtype = dtype; a.shape = shape; a.size = size;
        a.data = data ?? dtype.alloc(size);
        return a;
    }
    /** wrap a typed array as an ndarray, sharing memory */
    static wrap(data: TypedArray, dtype?: dt.Udtype, shape?: shape): ndarray {
        const d = dtype === undefined ? dt.from_array(data) : dt.resolve(dtype);
        return ndarray._raw(d, shape ?? [data.length / d.ncomp], data);
    }

    /** number of dimensions */
    get ndim() { return this.shape.length; }
    /** size of the first dimension */
    get length() { return this.shape.length ? this.shape[0]! : 1; }
    /** elements between neighbours along each dimension */
    get strides() { return utils.calculateStrides(this.shape); }
    /** the underlying ArrayBuffer */
    get buffer() { return this.data.buffer as ArrayBuffer; }
    /** bytes used by the elements */
    get nbytes() { return this.data.byteLength; }
    /** whether the elements are complex */
    isComplex() { return this.dtype.complex; }

    /** row-major position of an index; negative entries count from the end. Throws outside the array */
    toFlatIndex(index: number[]): number {
        if (index.length !== this.ndim) throw new RangeError(`index [${index}] does not match shape (${this.shape})`);
        const st = this.strides;
        let flat = 0;
        for (let i = 0; i < index.length; i++) {
            const v = index[i]! < 0 ? index[i]! + this.shape[i]! : index[i]!;
            if (!Number.isInteger(v) || v < 0 || v >= this.shape[i]!) throw new RangeError(`index [${index}] is out of bounds for shape (${this.shape})`);
            flat += v * st[i]!;
        }
        return flat;
    }
    /** the index of a row-major position */
    fromFlatIndex(flat: number): number[] {
        const st = this.strides, out: number[] = [];
        for (let i = 0; i < st.length; i++) { out.push(Math.floor(flat / st[i]!)); flat %= st[i]!; }
        return out;
    }

    /** element at a row-major position: a number, or {real, imag} */
    getFlat(i: number): any {
        return this.dtype.complex ? { real: this.data[2 * i]!, imag: this.data[2 * i + 1]! } : this.data[i];
    }
    /** stores an element at a row-major position */
    setFlat(i: number, v: scalar): void {
        if (this.dtype.complex) {
            if (typeof v === "number") { this.data[2 * i] = v; this.data[2 * i + 1] = 0; }
            else { this.data[2 * i] = v.real; this.data[2 * i + 1] = v.imag; }
        } else {
            if (typeof v !== "number") throw new Error("cannot store a complex value in a real array");
            this.data[i] = v;
        }
    }
    /** element at an index such as [row, column] */
    get(index: number[]): any { return this.getFlat(this.toFlatIndex(index)); }
    /** stores an element at an index */
    set(index: number[], value: scalar): void { this.setFlat(this.toFlatIndex(index), value); }

    /** sets every element, in place */
    fill(value: scalar) { for (let i = 0; i < this.size; i++) this.setFlat(i, value); return this; }
    /** an independent copy */
    copy() { return ndarray._raw(this.dtype, [...this.shape], this.data.slice()); }

    /** a copy converted to the dtype; complex to real keeps the real part */
    astype(dtype: dt.Udtype): ndarray {
        const d = dt.resolve(dtype);
        if (d === this.dtype) return this.copy();
        const out = ndarray._raw(d, [...this.shape]);
        const n = this.size, S = this.data, O = out.data;
        if (d.complex && this.dtype.complex) for (let i = 0; i < 2 * n; i++) O[i] = S[i]!;
        else if (d.complex) for (let i = 0; i < n; i++) { O[2 * i] = S[i]!; O[2 * i + 1] = 0; }
        else if (this.dtype.complex) for (let i = 0; i < n; i++) O[i] = S[2 * i]!;
        else O.set(S as any);
        return out;
    }
    /** the same as `astype` */
    to(dtype: dt.Udtype) { return this.astype(dtype); }
    /** reinterpret the same memory as another dtype */
    view(dtype: dt.Udtype) {
        const d = dt.resolve(dtype);
        const store = new d.base(this.data.buffer, this.data.byteOffset, this.data.byteLength / d.base.BYTES_PER_ELEMENT);
        return ndarray._raw(d, [store.length / d.ncomp], store);
    }

    /** another shape over the same memory; one dimension may be -1 */
    reshape(...newShape: Array<number | number[]>) {
        const flat = (Array.isArray(newShape[0]) ? newShape[0] : newShape) as number[];
        const shp = utils.resolveShape(flat, this.size);
        if (utils.calculateSize(shp) !== this.size) throw new Error("Shape change would change total number of elements");
        return ndarray._raw(this.dtype, shp, this.data);
    }
    /** the elements as a plain array */
    flatten(): Array<any> {
        const out = new Array(this.size);
        for (let i = 0; i < this.size; i++) out[i] = this.getFlat(i);
        return out;
    }
    /** a 1-D array over the same memory */
    ravel() { return ndarray._raw(this.dtype, [this.size], this.data); }

    /** python-style slice along the first axis (negative indices and steps supported); copies */
    slice(start?: number | null, stop?: number | null, step: number = 1) {
        if (step === 0) throw new Error("slice step cannot be zero");
        const n = this.length, rows = this.shape.length ? this.size / (n || 1) : 1;
        const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
        const norm = (v: number) => v < 0 ? v + n : v;
        let s: number, e: number;
        if (step > 0) {
            s = start == null ? 0 : clamp(norm(start), 0, n);
            e = stop == null ? n : clamp(norm(stop), 0, n);
        } else {
            s = start == null ? n - 1 : clamp(norm(start), -1, n - 1);
            e = stop == null ? -1 : clamp(norm(stop), -1, n - 1);
        }
        const count = Math.max(0, Math.ceil((e - s) / step));
        const rowLen = rows * this.dtype.ncomp;
        const out = ndarray._raw(this.dtype, [count, ...this.shape.slice(1)]);
        for (let i = 0, src = s; i < count; i++, src += step) {
            out.data.set(this.data.subarray(src * rowLen, (src + 1) * rowLen), i * rowLen);
        }
        if (this.shape.length <= 1) out.shape = [count];
        return out;
    }

    /** this array followed by `other` along the first axis */
    concat(other: ndarray, dtype?: dt.Udtype) {
        if (this.ndim !== other.ndim || this.shape.some((n, i) => i > 0 && n !== other.shape[i])) {
            throw new Error(`cannot concatenate shapes (${this.shape}) and (${other.shape}) along the first axis`);
        }
        const d = dtype === undefined ? dt.promote(this.dtype, other.dtype) : dt.resolve(dtype);
        const a = this.astype(d), b = other.astype(d);
        const out = ndarray._raw(d, [a.length + b.length, ...this.shape.slice(1)]);
        out.data.set(a.data); out.data.set(b.data, a.data.length);
        return out;
    }

    /** nested plain arrays */
    toArray(): Array<any> {
        const get = (i: number) => this.getFlat(i);
        let idx = 0;
        const build = (dim: number): any => {
            if (dim === this.shape.length) return get(idx++);
            return Array.from({ length: this.shape[dim]! }, () => build(dim + 1));
        };
        return build(0);
    }
    /** text in the manner of NumPy */
    toString(): string {
        const el = (i: number) => this.dtype.complex ? fmtComplex(this.data[2 * i]!, this.data[2 * i + 1]!) : String(this.data[i]);
        let idx = 0;
        const fmt = (dim: number): string => {
            if (dim === this.shape.length) return el(idx++);
            const parts = Array.from({ length: this.shape[dim]! }, () => fmt(dim + 1));
            if (dim === this.shape.length - 1) return "[" + parts.join(" ") + "]";
            return "[" + parts.join("\n".repeat(this.shape.length - dim - 1) + " ".repeat(dim + 1)) + "]";
        };
        return fmt(0);
    }

    // ---- real/imag ----
    /** the real parts, as a new array */
    get real(): ndarray { return this._part(0); }
    /** the imaginary parts, as a new array */
    get imag(): ndarray { return this._part(1); }
    private _part(which: number): ndarray {
        const rd = dt.from_complex.get(this.dtype) ?? this.dtype;
        const out = ndarray._raw(rd, [...this.shape]);
        if (!this.dtype.complex) { if (!which) out.data.set(this.data as any); return out; }
        for (let i = 0; i < this.size; i++) out.data[i] = this.data[2 * i + which]!;
        return out;
    }

    // ---- unary ----
    private _map(fn: (x: number) => number, out: Dtype): ndarray {
        const r = ndarray._raw(out, [...this.shape]);
        for (let i = 0; i < this.size; i++) r.data[i] = fn(this.data[i]!);
        return r;
    }
    private _floatReal(name: string): Dtype {
        if (this.dtype.complex) throw new Error(`${name}: complex input not supported`);
        return this.dtype.float ? this.dtype : dt.f64;
    }
    private _cmap(fn: (re: number, im: number, o: Float64Array) => void): ndarray {
        const r = ndarray._raw(this.dtype, [...this.shape]);
        const o = new Float64Array(2);
        for (let i = 0; i < this.size; i++) {
            fn(this.data[2 * i]!, this.data[2 * i + 1]!, o);
            r.data[2 * i] = o[0]!; r.data[2 * i + 1] = o[1]!;
        }
        return r;
    }

    /** each element negated */
    neg() { return this.mul(-1); }
    /** magnitude */
    abs(): ndarray {
        if (!this.dtype.complex) return this._map(Math.abs, this.dtype);
        const r = ndarray._raw(dt.from_complex.get(this.dtype)!, [...this.shape]);
        for (let i = 0; i < this.size; i++) r.data[i] = Math.sqrt(this.data[2 * i]! ** 2 + this.data[2 * i + 1]! ** 2);
        return r;
    }
    /** |x|^2 (instantaneous power) */
    mag2(): ndarray {
        if (!this.dtype.complex) return this.mul(this);
        const r = ndarray._raw(dt.from_complex.get(this.dtype)!, [...this.shape]);
        for (let i = 0; i < this.size; i++) r.data[i] = this.data[2 * i]! ** 2 + this.data[2 * i + 1]! ** 2;
        return r;
    }
    /** phase in radians */
    angle(): ndarray {
        const out = this.dtype.complex ? dt.from_complex.get(this.dtype)! : this._floatReal("angle");
        const r = ndarray._raw(out, [...this.shape]);
        for (let i = 0; i < this.size; i++) {
            r.data[i] = this.dtype.complex ? Math.atan2(this.data[2 * i + 1]!, this.data[2 * i]!) : Math.atan2(0, this.data[i]!);
        }
        return r;
    }
    /** complex conjugate */
    conj(): ndarray {
        const r = this.copy();
        if (r.dtype.complex) for (let i = 0; i < r.size; i++) r.data[2 * i + 1] = -r.data[2 * i + 1]!;
        return r;
    }
    /** e to the power of each element */
    exp(): ndarray {
        if (!this.dtype.complex) return this._map(Math.exp, this._floatReal("exp"));
        return this._cmap((x, y, o) => { const m = Math.exp(x); o[0] = m * Math.cos(y); o[1] = m * Math.sin(y); });
    }
    /** natural logarithm */
    log(): ndarray {
        if (!this.dtype.complex) return this._map(Math.log, this._floatReal("log"));
        return this._cmap((x, y, o) => { o[0] = Math.log(Math.hypot(x, y)); o[1] = Math.atan2(y, x); });
    }
    /** base 2 logarithm */
    log2() { return this.dtype.complex ? this.log().div(Math.LN2) : this._map(Math.log2, this._floatReal("log2")); }
    /** base 10 logarithm */
    log10() { return this.dtype.complex ? this.log().div(Math.LN10) : this._map(Math.log10, this._floatReal("log10")); }
    /** principal square root */
    sqrt(): ndarray {
        if (!this.dtype.complex) return this._map(Math.sqrt, this._floatReal("sqrt"));
        return this._cmap((x, y, o) => {
            const r = Math.hypot(x, y);
            o[0] = Math.sqrt((r + x) / 2);
            o[1] = (y < 0 || Object.is(y, -0) ? -1 : 1) * Math.sqrt((r - x) / 2);
        });
    }
    /** sine (real arrays) */
    sin() { return this._map(Math.sin, this._floatReal("sin")); }
    /** cosine (real arrays) */
    cos() { return this._map(Math.cos, this._floatReal("cos")); }
    /** tangent (real arrays) */
    tan() { return this._map(Math.tan, this._floatReal("tan")); }
    /** arcsine (real arrays) */
    asin() { return this._map(Math.asin, this._floatReal("asin")); }
    /** arccosine (real arrays) */
    acos() { return this._map(Math.acos, this._floatReal("acos")); }
    /** arctangent (real arrays) */
    atan() { return this._map(Math.atan, this._floatReal("atan")); }
    /** limits each element to [lo, hi] */
    clip(lo: number, hi: number) {
        if (this.dtype.complex) throw new Error("clip: complex input not supported");
        return this._map(x => x < lo ? lo : x > hi ? hi : x, this.dtype);
    }

    // ---- reductions ----
    /** sum of all elements */
    sum(): scalar {
        const n = this.size;
        if (this.dtype.complex) {
            let re = 0, im = 0;
            for (let i = 0; i < n; i++) { re += this.data[2 * i]!; im += this.data[2 * i + 1]!; }
            return { real: re, imag: im };
        }
        let t = 0;
        for (let i = 0; i < n; i++) t += this.data[i]!;
        return t;
    }
    /** mean of all elements */
    mean(): scalar {
        const s = this.sum();
        return typeof s === "number" ? s / this.size : { real: s.real / this.size, imag: s.imag / this.size };
    }
    private _extreme(sign: 1 | -1): number {
        if (this.dtype.complex) throw new Error("min/max: complex input not supported");
        if (!this.size) throw new Error("min/max: the array is empty");
        let best = 0;
        for (let i = 0; i < this.size; i++) {
            if (Number.isNaN(this.data[i]!)) return i;          // as in NumPy, a NaN wins
            if (sign * this.data[i]! > sign * this.data[best]!) best = i;
        }
        return best;
    }
    /** smallest element; NaN if any is NaN */
    min(): number { return this.data[this._extreme(-1)]!; }
    /** largest element; NaN if any is NaN */
    max(): number { return this.data[this._extreme(1)]!; }
    /** flat index of the smallest element */
    argmin() { return this._extreme(-1); }
    /** flat index of the largest element */
    argmax() { return this._extreme(1); }
    /** running sum of the flattened array */
    cumsum(): ndarray {
        const r = this.copy().ravel();
        const k = this.dtype.ncomp;
        for (let i = 1; i < this.size; i++) for (let c = 0; c < k; c++) r.data[i * k + c] = r.data[i * k + c]! + r.data[(i - 1) * k + c]!;
        return r;
    }

    // ---- arithmetic ----
    /** this + o, with broadcasting */
    add(o: scalar | ndarray) { return binop(ADD, this, o); }
    /** this - o */
    sub(o: scalar | ndarray) { return binop(SUB, this, o); }
    /** this * o, element by element */
    mul(o: scalar | ndarray) { return binop(MUL, this, o); }
    /** this / o */
    div(o: scalar | ndarray) { return binop(DIV, this, o); }
    /** o - this */
    rsub(o: scalar) { return binop(SUB, o, this); }
    /** o / this */
    rdiv(o: scalar) { return binop(DIV, o, this); }

    /** inner product of 1-D arrays (no conjugation), or matrix product of 1-D/2-D arrays */
    dot(other: ndarray): ndarray | scalar {
        const a = this, b = other;
        const d = dt.promote(a.dtype, b.dtype);
        const A = a.astype(d), B = b.astype(d), k = d.ncomp;
        const m = a.ndim === 2 ? a.shape[0]! : 1, K = a.shape[a.ndim - 1]!;
        const nn = b.ndim === 2 ? b.shape[1]! : 1;
        if (b.shape[0] !== K) throw new Error(`shapes (${a.shape}) and (${b.shape}) not aligned`);
        const out = ndarray._raw(d, a.ndim === 2 ? (b.ndim === 2 ? [m, nn] : [m]) : (b.ndim === 2 ? [nn] : []));
        for (let i = 0; i < m; i++) for (let j = 0; j < nn; j++) {
            let re = 0, im = 0;
            for (let t = 0; t < K; t++) {
                const ia = (i * K + t) * k, ib = (t * nn + j) * k;
                if (k === 1) re += A.data[ia]! * B.data[ib]!;
                else {
                    const p = A.data[ia]!, q = A.data[ia + 1]!, r = B.data[ib]!, s = B.data[ib + 1]!;
                    re += p * r - q * s; im += p * s + q * r;
                }
            }
            out.data[(i * nn + j) * k] = re;
            if (k === 2) out.data[(i * nn + j) * k + 1] = im;
        }
        return out.ndim === 0 ? out.getFlat(0) : out;
    }
}
