# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Anonoei
"""scipy/RPPS reference vectors for @rsl/dsp."""
import json
import numpy as np
from scipy import signal, special
from gen_ndarray import il, OUT

def lfsr_fib(taps, n, length, seed_ones=True):
    reg = [1] * n
    out = []
    for _ in range(length):
        fb = 0
        for t in taps:
            fb ^= reg[t - 1]
        reg = [fb] + reg[:-1]
        out.append(reg[-1])
    return out

def main():
    import os, sys
    # RPPS is expected in a checkout beside this one; override with RPPS_SRC=/path/to/RPPS/src
    sys.path.insert(0, os.environ.get("RPPS_SRC", os.path.join(os.path.dirname(__file__), "../../../RPPS/src")))
    from rpps.signal.filters.shaping import rrc_pulse, rc_pulse
    d = {}
    w = {}
    for name, f in [("hann", signal.windows.hann), ("hamming", signal.windows.hamming),
                    ("blackman", signal.windows.blackman), ("blackmanharris", signal.windows.blackmanharris),
                    ("flattop", signal.windows.flattop), ("rect", signal.windows.boxcar)]:
        w[name] = {"sym": f(33, sym=True).tolist(), "per": f(32, sym=False).tolist()}
    w["kaiser"] = {"sym": signal.windows.kaiser(33, 8.6).tolist()}
    d["windows"] = w
    d["firwin"] = {
        "lowpass": signal.firwin(51, 0.3, window="hamming").tolist(),
        "bandpass": signal.firwin(51, [0.2, 0.4], window="hann", pass_zero=False).tolist(),
        "highpass": signal.firwin(51, 0.25, window=("kaiser", 8.0), pass_zero=False).tolist(),
        "lowpass_fs": signal.firwin(41, 1e3, window="blackman", fs=8e3).tolist(),
    }
    def centred(taps, sps): return (np.arange(taps) - (taps - 1) / 2) / sps
    d["pulses"] = {
        "rrc_101_4_035": (rrc_pulse(centred(101, 4), 0.35) / 4).tolist(),
        "rrc_65_4_025": (rrc_pulse(centred(65, 4), 0.25) / 4).tolist(),     # t = 1/(4 beta) lands on a tap
        "rc_101_4_035": rc_pulse(centred(101, 4), 0.35).tolist(),
        "rc_65_4_05": rc_pulse(centred(65, 4), 0.5).tolist(),               # t = 1/(2 beta) lands on a tap
    }
    rng = np.random.default_rng(5)
    b, a = signal.butter(4, 0.2)
    x = rng.standard_normal(200)
    z = rng.standard_normal(200) + 1j * rng.standard_normal(200)
    h = signal.firwin(31, 0.3)
    d["iir"] = {"b": b.tolist(), "a": a.tolist(), "x": x.tolist(), "y": signal.lfilter(b, a, x).tolist(),
                "xc": il(z), "yc": il(signal.lfilter(b, a, z))}
    d["fir"] = {"h": h.tolist(), "x": x.tolist(), "y": signal.lfilter(h, [1.0], x).tolist(),
                "xc": il(z), "yc": il(signal.lfilter(h, [1.0], z))}
    xs = np.array([0, 0.1, 0.5, 1, 2, 3, 5, 8])
    d["special"] = {"x": xs.tolist(), "erfc": special.erfc(xs).tolist(), "erf": special.erf(xs).tolist(),
                    "i0": special.i0(xs).tolist()}
    zc = rng.standard_normal(1000) + 1j * rng.standard_normal(1000)
    zr = rng.standard_normal(1000)
    for tag, v in (("c", zc), ("r", zr)):
        f, p = signal.welch(v, fs=250.0, window="hann", nperseg=128, noverlap=64, return_onesided=False,
                            detrend=False, scaling="density")
        d["welch_" + tag] = {"x": il(v) if tag == "c" else v.tolist(), "freq": np.fft.fftshift(f).tolist(),
                             "psd": np.fft.fftshift(p).tolist()}
    # resampling
    rs = np.random.default_rng(8)
    xr = rs.standard_normal(97); xc = rs.standard_normal(97) + 1j * rs.standard_normal(97)
    h7 = signal.firwin(23, 0.3)
    d["upfirdn"] = {"h": h7.tolist(), "x": xr.tolist(), "xc": il(xc), "cases": {}}
    for up, down in [(1, 1), (3, 1), (1, 3), (3, 2), (5, 7), (2, 5)]:
        d["upfirdn"]["cases"][f"{up}_{down}"] = {"y": signal.upfirdn(h7, xr, up, down).tolist(),
                                                 "yc": il(signal.upfirdn(h7, xc, up, down))}
    d["resample_poly"] = {"x": xr.tolist(), "cases": {f"{u}_{v}": signal.resample_poly(xr, u, v).tolist()
                                                      for u, v in [(2, 1), (1, 2), (3, 2), (5, 3), (4, 5)]}}
    d["firwin2"] = {
        "a": signal.firwin2(31, [0, .3, .5, 1], [1, 1, .1, 0]).tolist(),
        "b": signal.firwin2(101, [0, .1, .2, .6, 1], [1, .5, .25, .01, .001], window="blackman").tolist(),
        "c": signal.firwin2(64, [0, 1000.0, 2000.0], [0, 1, 0], fs=4000.0, window="hann").tolist(),
    }
    from rpps import sequence as rseq
    d["seq"] = {"dvb_energy": np.asarray(rseq.load("dvb_energy").bits(3000)).astype(int).tolist(),
                "ccsds": np.asarray(rseq.load("ccsds").bits(1024)).astype(int).tolist()}
    xs2 = np.concatenate([np.linspace(0, 30, 61), [40, 55.5, 80, 99.9]])
    d["bessel"] = {"x": xs2.tolist(), "j0": special.j0(xs2).tolist(), "j1": special.j1(xs2).tolist()}
    hc = rng.standard_normal(17) + 1j * rng.standard_normal(17)
    d["fir_complex"] = {"h": il(hc), "x": x.tolist(), "y": il(signal.lfilter(hc, [1.0], x)),
                        "xc": il(z), "yc": il(signal.lfilter(hc, [1.0], z))}
    d["prbs7"] = lfsr_fib([7, 6], 7, 254)
    d["prbs9"] = lfsr_fib([9, 5], 9, 1022)
    (OUT / "dsp.json").write_text(json.dumps(d))

if __name__ == "__main__":
    main()
