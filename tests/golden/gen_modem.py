# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Anonoei
"""Reference vectors for scramblers, FEC, interleaving and soft demapping.

Scrambler sequences and the Reed-Solomon / convolutional codes come from RPPS (an independent
implementation); the Hamming code, interleaver and soft demapper are computed here with numpy.
"""
import json, os, sys
import numpy as np
from gen_ndarray import OUT

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "RPPS", "src"))


def main():
    from rpps import code, sequence
    from rpps.code.scram import load as scram

    rng = np.random.default_rng(11)
    bits = rng.integers(0, 2, 752).astype(np.uint8)
    out = {"bits": bits}
    out["dvb"] = sequence.load("dvb_energy").bits(600)
    out["ccsds"] = sequence.load("ccsds").bits(600)
    for name in ("v35", "g3ruh"):
        out[name] = scram(f"feedthrough/{name}").encode(bits)
    for rate in ("1_2", "2_3", "3_4", "5_6", "7_8"):
        # 414 message bits and the six zeros that return the register to state 0: 420, a whole number of every puncture period
        # (RPPS encodes whole periods only)
        encoder = code.load(f"conv/k7_171_133/{rate}").encoder
        out[f"conv_{rate}"] = encoder.encode(np.concatenate((bits[:414], np.zeros(6, np.uint8))))
    for name in ("204_188", "255_223"):
        n, k = (int(v) for v in name.split("_"))
        msg = rng.integers(0, 256, k).astype(np.uint8)
        out[f"rs_{name}_msg"] = msg
        if name == "204_188":
            out["rs_204_188"] = code.load("rs/204_188").encoder.encode(msg, symbols=True)

    # Hamming(7,4), systematic with parity p1 = d1 d2 d4, p2 = d1 d3 d4, p3 = d2 d3 d4
    G = np.array([[1,0,0,0,1,1,0],[0,1,0,0,1,0,1],[0,0,1,0,0,1,1],[0,0,0,1,1,1,1]])
    out["hamming"] = (bits[:400].reshape(-1, 4) @ G % 2).reshape(-1)

    # max-log LLRs of noisy 16QAM points; labels as in @rsl/dsp (Gray per axis, I in the high bits)
    gray = np.array([i ^ (i >> 1) for i in range(4)])
    points = np.zeros(16, complex)
    for i in range(4):
        for q in range(4):
            points[(gray[i] << 2) | gray[q]] = ((2*i - 3) + 1j*(2*q - 3)) / np.sqrt(10)
    y = (rng.standard_normal(40) + 1j*rng.standard_normal(40)) * 0.7
    d = np.abs(y[:, None] - points[None, :])**2
    llr = [(d[:, (np.arange(16) >> (3 - j)) & 1 == 1].min(1) - d[:, (np.arange(16) >> (3 - j)) & 1 == 0].min(1)) / 0.2 for j in range(4)]
    out["soft_symbols"] = np.column_stack((y.real, y.imag)).reshape(-1)
    out["soft_llr"] = np.column_stack(llr).reshape(-1)

    with open(os.path.join(OUT, "modem.json"), "w") as f:
        json.dump({k: np.asarray(v).astype(float if np.asarray(v).dtype.kind == "f" else int).tolist() for k, v in out.items()}, f)


if __name__ == "__main__":
    main()
