// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, dt } from "@rsl/ndarray";

/** Numerically controlled oscillator; phase is continuous across calls, even if the frequency changes. */
export class NCO {
    /** phase in turns, [0, 1) */
    phase = 0;
    reset(phase = 0) { this.phase = phase; }

    private advance(freq: number | ArrayLike<number>, fs: number, n: number, emit: (i: number, cos: number, sin: number) => void) {
        let ph = this.phase;
        for (let i = 0; i < n; i++) {
            const a = 2 * Math.PI * ph;
            emit(i, Math.cos(a), Math.sin(a));
            ph += (typeof freq === "number" ? freq : freq[i]!) / fs;
            ph -= Math.floor(ph);
        }
        this.phase = ph;
    }

    /** n samples of exp(j*phase) at frequency freq (Hz; negative allowed) for sample rate fs; a real dtype gets cos(phase) */
    generate(n: number, freq: number | ArrayLike<number>, fs: number, dtype: "cf32" | "cf64" | "f32" | "f64" = "cf32"): ndarray {
        const out = ndarray._raw(dt.resolve(dtype), [n]);
        if (out.dtype.complex) this.advance(freq, fs, n, (i, c, s) => { out.data[2 * i] = c; out.data[2 * i + 1] = s; });
        else this.advance(freq, fs, n, (i, c) => { out.data[i] = c; });
        return out;
    }

    /** x * exp(j*phase): shifts the spectrum of x up by freq */
    mix(x: ndarray, freq: number | ArrayLike<number>, fs: number): ndarray {
        const d = x.dtype.complex ? x.dtype : (x.dtype === dt.f64 ? dt.cf64 : x.dtype === dt.f32 ? dt.cf32 : dt.cf64);
        const out = ndarray._raw(d, [...x.shape]);
        const cplx = x.dtype.complex;
        this.advance(freq, fs, x.size, (i, c, s) => {
            const re = cplx ? x.data[2 * i]! : x.data[i]!, im = cplx ? x.data[2 * i + 1]! : 0;
            out.data[2 * i] = re * c - im * s; out.data[2 * i + 1] = re * s + im * c;
        });
        return out;
    }
}
