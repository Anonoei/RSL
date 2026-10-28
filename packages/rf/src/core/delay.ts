// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, dt } from "@rsl/ndarray";

/** half the length of the interpolating filter */
const HALF = 8;
/** every delay line adds this many samples on top of the requested delay, which keeps it causal */
export const DELAY_BULK = HALF;

/** Hann-windowed sinc that delays by HALF - 1 + frac samples, 0 <= frac < 1, with unit gain at 0 Hz */
function interpolator(frac: number): Float64Array {
    const h = new Float64Array(2 * HALF);
    let sum = 0;
    for (let i = 0; i < h.length; i++) {
        const t = i - (HALF - 1) - frac;
        const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
        h[i] = Math.abs(t) < HALF ? sinc * (0.5 + 0.5 * Math.cos(Math.PI * t / HALF)) : 0;
        sum += h[i]!;
    }
    for (let i = 0; i < h.length; i++) h[i] = h[i]! / sum;
    return h;
}

/** split a delay into the whole samples to shift by and the filter that does the rest */
function split(delay: number): { shift: number; taps: Float64Array } {
    if (!(delay >= 0)) throw new Error("delay must be non-negative");
    const whole = Math.floor(delay);
    // total = shift + (HALF - 1 + frac) = DELAY_BULK + delay
    return { shift: whole + 1, taps: interpolator(delay - whole) };
}

/** the full impulse response of a delay of `delay` (+ DELAY_BULK) samples */
export function delayTaps(delay: number): Float64Array {
    const { shift, taps } = split(delay), out = new Float64Array(shift + taps.length);
    out.set(taps, shift);
    return out;
}

/**
 * Streaming delay of a complex signal by `delay` samples (fractional allowed) plus the fixed DELAY_BULK. Output
 * length equals input length, so delayed copies of one signal can be added. Flat to about 0.8 of Nyquist. The delay
 * may be changed between chunks; the signal history is kept.
 */
export class DelayLine {
    private shift = 0;
    private taps: Float64Array = new Float64Array(0);
    private current = -1;
    private history = new Float64Array(0);      // most recent input samples, interleaved
    constructor(delay: number) { this.delay = delay; }
    get delay(): number { return this.current; }
    set delay(d: number) {
        if (d === this.current) return;
        const s = split(d);
        this.shift = s.shift; this.taps = s.taps; this.current = d;
    }
    reset() { this.history = new Float64Array(0); }

    process(x: ndarray): ndarray {
        const need = this.shift + this.taps.length - 1, have = this.history.length / 2, keep = Math.max(need, have);
        const u = new Float64Array(2 * (keep + x.size));
        u.set(this.history, 2 * (keep - have));
        u.set(x.data as ArrayLike<number>, 2 * keep);
        const y = ndarray._raw(dt.cf64, [x.size]), h = this.taps;
        for (let n = 0; n < x.size; n++) {
            let re = 0, im = 0;
            for (let i = 0, j = keep + n - this.shift; i < h.length; i++, j--) { re += h[i]! * u[2 * j]!; im += h[i]! * u[2 * j + 1]!; }
            y.data[2 * n] = re; y.data[2 * n + 1] = im;
        }
        this.history = u.slice(u.length - 2 * keep);
        return y;
    }
}
