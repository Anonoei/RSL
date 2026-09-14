// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, dt } from "@rsl/ndarray";
import { plan } from "./plan";

function outDtype(x: ndarray): ndarray["dtype"] {
    if (x.dtype === dt.cf64 || x.dtype === dt.f64) return dt.cf64;
    if (x.dtype === dt.cf32 || x.dtype === dt.f32) return dt.cf32;
    return dt.cf64;
}

/** run `inverse`/forward over the last axis of x (rows are independent) */
function transform(x: ndarray, inverse: boolean): ndarray {
    if (x.ndim === 0) throw new Error("FFT needs at least a 1-D array");
    const n = x.shape[x.ndim - 1]!;
    const out = ndarray._raw(outDtype(x), [...x.shape]);
    if (n === 0) return out;
    const p = plan(n), rows = x.size / n, buf = new Float64Array(2 * n);
    const cplx = x.dtype.complex;
    for (let r = 0; r < rows; r++) {
        const o = r * n;
        if (cplx) for (let i = 0; i < 2 * n; i++) buf[i] = x.data[2 * o + i]!;
        else for (let i = 0; i < n; i++) { buf[2 * i] = x.data[o + i]!; buf[2 * i + 1] = 0; }
        if (inverse) p.inverse(buf); else p.forward(buf);
        for (let i = 0; i < 2 * n; i++) out.data[2 * o + i] = buf[i]!;
    }
    return out;
}

/** Discrete Fourier transform along the last axis (any length; numpy.fft.fft) */
export function fft(x: ndarray): ndarray { return transform(x, false); }
/** Inverse DFT along the last axis, scaled by 1/n (numpy.fft.ifft) */
export function ifft(x: ndarray): ndarray { return transform(x, true); }

/** FFT of real input, keeping the n/2+1 non-negative frequencies (numpy.fft.rfft) */
export function rfft(x: ndarray): ndarray {
    if (x.dtype.complex) throw new Error("rfft expects real input");
    const full = fft(x), n = x.shape[x.ndim - 1]!, keep = Math.floor(n / 2) + 1;
    const rows = full.size / n;
    const out = ndarray._raw(full.dtype, [...x.shape.slice(0, -1), keep]);
    for (let r = 0; r < rows; r++) {
        out.data.set(full.data.subarray(2 * r * n, 2 * (r * n + keep)), 2 * r * keep);
    }
    return out;
}

/** sample frequencies for an n-point FFT with sample spacing d (numpy.fft.fftfreq) */
export function fftfreq(n: number, d: number = 1): ndarray {
    const out = ndarray._raw(dt.f64, [n]);
    const half = Math.floor((n - 1) / 2) + 1;
    for (let i = 0; i < n; i++) out.data[i] = (i < half ? i : i - n) / (n * d);
    return out;
}
export function rfftfreq(n: number, d: number = 1): ndarray {
    const m = Math.floor(n / 2) + 1, out = ndarray._raw(dt.f64, [m]);
    for (let i = 0; i < m; i++) out.data[i] = i / (n * d);
    return out;
}

function roll(x: ndarray, shift: number): ndarray {
    const n = x.length;
    const out = ndarray._raw(x.dtype, [...x.shape]);
    const row = x.size / (n || 1) * x.dtype.ncomp;
    for (let i = 0; i < n; i++) {
        const j = (((i + shift) % n) + n) % n;
        out.data.set(x.data.subarray(i * row, (i + 1) * row), j * row);
    }
    return out;
}
/** move the zero-frequency bin to the center along axis 0 (numpy.fft.fftshift) */
export function fftshift(x: ndarray): ndarray { return roll(x, Math.floor(x.length / 2)); }
export function ifftshift(x: ndarray): ndarray { return roll(x, -Math.floor(x.length / 2)); }
