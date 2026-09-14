# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Anonoei
"""numpy.fft reference vectors for @rsl/fft."""
import json, pathlib
import numpy as np
from gen_ndarray import il, OUT

def main():
    rng = np.random.default_rng(99)
    d = {"sizes": [1, 2, 8, 1024, 1000, 997, 6], "cases": {}}
    for n in d["sizes"]:
        x = rng.standard_normal(n) + 1j * rng.standard_normal(n)
        r = rng.standard_normal(n)
        d["cases"][str(n)] = {
            "x": il(x), "fft": il(np.fft.fft(x)), "ifft": il(np.fft.ifft(x)),
            "r": r.tolist(), "rfft": il(np.fft.rfft(r)), "fft_r": il(np.fft.fft(r)),
        }
    d["freq"] = {
        "fftfreq_8_0.5": np.fft.fftfreq(8, 0.5).tolist(), "fftfreq_7": np.fft.fftfreq(7).tolist(),
        "rfftfreq_8": np.fft.rfftfreq(8).tolist(), "rfftfreq_7": np.fft.rfftfreq(7).tolist(),
        "fftshift_7": np.fft.fftshift(np.arange(7)).tolist(), "ifftshift_7": np.fft.ifftshift(np.arange(7)).tolist(),
        "fftshift_8": np.fft.fftshift(np.arange(8)).tolist(), "ifftshift_8": np.fft.ifftshift(np.arange(8)).tolist(),
    }
    (OUT / "fft.json").write_text(json.dumps(d))

if __name__ == "__main__":
    main()
