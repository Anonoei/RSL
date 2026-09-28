// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { ndarray, dt } from "@rsl/ndarray";
import { RNG } from "./random";

/** Gaussian noise. For complex dtypes `power` is the total E|n|^2 (split evenly between I and Q). */
export function noise(n: number, power: number, rng: RNG, dtype: Parameters<typeof dt.resolve>[0] = "cf32"): ndarray {
    const d = dt.resolve(dtype), out = ndarray._raw(d, [n]);
    const sigma = Math.sqrt(d.complex ? power / 2 : power);
    for (let i = 0; i < out.data.length; i++) out.data[i] = sigma * rng.normal();
    return out;
}

/** x + white Gaussian noise of the given power (E|n|^2) */
export function awgn(x: ndarray, power: number, rng: RNG): ndarray {
    return x.add(noise(x.size, power, rng, x.dtype.float ? x.dtype : dt.f64).reshape(...x.shape));
}
