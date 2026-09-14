# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Anonoei
"""Generate numpy reference vectors for @rsl/ndarray tests. Complex data is interleaved [re, im, ...]."""
import json, pathlib
import numpy as np

OUT = pathlib.Path(__file__).parent / "data"

def il(z):
    z = np.asarray(z)
    return np.stack([z.real, z.imag], -1).ravel().tolist()

def main():
    rng = np.random.default_rng(1234)
    n = 16
    a = rng.standard_normal(n) + 1j * rng.standard_normal(n)
    b = rng.standard_normal(n) + 1j * rng.standard_normal(n)
    r = rng.standard_normal(n)
    data = {
        "a": il(a), "b": il(b), "r": r.tolist(),
        "add": il(a + b), "sub": il(a - b), "mul": il(a * b), "div": il(a / b),
        "mul_real": il(a * r), "div_real": il(a / r), "real_div_c": il(r / b),
        "conj": il(np.conj(a)), "abs": np.abs(a).tolist(), "angle": np.angle(a).tolist(),
        "exp": il(np.exp(a)), "sqrt_c": il(np.sqrt(a)),
        "sum": il([a.sum()]), "mean": il([a.mean()]),
        "cumsum": il(np.cumsum(a)),
        "slice_neg": il(a[-5:-1:2]), "slice_step": il(a[1::3]),
    }
    (OUT / "ndarray.json").write_text(json.dumps(data))

if __name__ == "__main__":
    main()
