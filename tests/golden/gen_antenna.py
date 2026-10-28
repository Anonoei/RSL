# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Anonoei
"""Physical-optics reference for the offset-fed reflector model in packages/rf/src/antennas/pattern.ts.

The JS model is a first-order closed form (beam squint, cross-polar lobes). This script computes the same antenna
from first principles, independently of it: a paraboloid section is lit by an ideal Huygens (Ludwig-3) feed at the
focus, the field is reflected off the metal surface (E_r = 2 (n.E) n - E), and the aperture field is Fourier
transformed to the far field. It fixes the direction of the circular-polarization beam squint and checks its size
and the cross-polar level.

Frame: the parent paraboloid axis +z is the transmit boresight, +y is "up" (the reflector is above the vertex and
the feed below it), so for an observer behind the dish looking along +z, +x points LEFT.
Time convention exp(+j w t): a right-hand circular wave travelling along +z is (x - j y) / sqrt(2) (IEEE).
"""
import json
import pathlib

import numpy as np

C = 299792458.0
OUT = pathlib.Path(__file__).parent / "data"


def aperture_field(D, f_over_d, offset_deg, feed_pol, edge_taper_db=10.0, n=241):
    """Aperture-plane field (x, y components) of the offset section, for a feed polarization given in feed axes."""
    theta0 = np.radians(offset_deg)
    F = f_over_d * D
    y0 = 2 * F * np.tan(theta0 / 2)                  # height of the aperture center
    a = D / 2
    g = (np.arange(n) + 0.5) / n * D - a
    x, y = np.meshgrid(g, g + y0)
    inside = x**2 + (y - y0)**2 <= a**2
    x, y = x[inside], y[inside]

    P = np.stack([x, y, (x**2 + y**2) / (4 * F)], axis=1) - np.array([0, 0, F])
    r = np.linalg.norm(P, axis=1)
    rhat = P / r[:, None]

    zf = np.array([0.0, np.sin(theta0), -np.cos(theta0)])   # feed axis, toward the aperture center
    xf = np.array([1.0, 0.0, 0.0])
    yf = np.cross(zf, xf)
    cos_t = rhat @ zf
    # Ludwig-3 basis of the feed: the field of an x- (y-) polarized Huygens source in direction rhat
    px, py = rhat @ xf, rhat @ yf
    k = 1 / (1 + cos_t)
    ex = (xf[None, :] - (px * k)[:, None] * (rhat + zf))
    ey = (yf[None, :] - (py * k)[:, None] * (rhat + zf))
    Ei = feed_pol[0] * ex + feed_pol[1] * ey

    # Gaussian feed taper, edge_taper_db down at the half angle subtended by the aperture (symmetry plane)
    top = np.array([0, y0 + a, (y0 + a)**2 / (4 * F) - F])
    half = np.arccos(top @ zf / np.linalg.norm(top))
    theta = np.arccos(np.clip(cos_t, -1, 1))
    amp = 10 ** (-edge_taper_db * (theta / half)**2 / 20) / r

    N = np.stack([-x / (2 * F), -y / (2 * F), np.ones_like(x)], axis=1)
    N /= np.linalg.norm(N, axis=1)[:, None]
    Er = 2 * np.sum(N * Ei, axis=1)[:, None] * N - Ei
    return x, y - y0, Er[:, 0] * amp, Er[:, 1] * amp, F, theta0


def cut(x, y, field, lam, u):
    """far field along the azimuth cut (direction cosine u along +x, v = 0)"""
    k = 2 * np.pi / lam
    return np.array([np.sum(field * np.exp(1j * k * ui * x)) for ui in u])


def peak(u, p):
    """parabolic interpolation of the maximum of p(u)"""
    i = int(np.argmax(p))
    l, c, r = np.log(p[i - 1:i + 2])
    return u[i] + 0.5 * (l - r) / (l - 2 * c + r) * (u[1] - u[0])


def case(D, f_over_d, offset_deg, freq):
    lam = C / freq
    hp = 1.2 * lam / D
    u = np.linspace(-3 * hp, 3 * hp, 1201)
    s = 1 / np.sqrt(2)
    out = {"diameterM": D, "fOverD": f_over_d, "offsetDeg": offset_deg, "freqHz": freq}

    # circular: which feed hand gives which reflected hand, then where each reflected hand's beam peaks
    for name, feed in (("feedRight", (s, -1j * s)), ("feedLeft", (s, 1j * s))):
        x, y, Ex, Ey, F, th0 = aperture_field(D, f_over_d, offset_deg, feed)
        right = (Ex + 1j * Ey) * s                       # projection on conj((x - j y)/sqrt 2)
        left = (Ex - 1j * Ey) * s
        pr, pl = np.sum(np.abs(right)**2), np.sum(np.abs(left)**2)
        hand, co = ("rhcp", right) if pr > pl else ("lhcp", left)
        p = np.abs(cut(x, y, co, lam, u))**2
        out[hand] = {"squintRad": float(peak(u, p)), "fedBy": name}
    out["formulaRad"] = float(np.arcsin(lam * np.sin(th0) / (4 * np.pi * F)))

    # linear (field in the symmetry plane, "vertical"): co and cross cuts normalized to the co-polar peak
    x, y, Ex, Ey, F, th0 = aperture_field(D, f_over_d, offset_deg, (0, 1))
    co, cx = np.abs(cut(x, y, Ey, lam, u)), np.abs(cut(x, y, Ex, lam, u))
    norm = co.max()
    i = int(np.argmax(cx))
    out["linear"] = {"crossPeakDb": float(20 * np.log10(cx[i] / norm)), "crossPeakRad": float(abs(u[i])),
                     "crossOnAxisDb": float(20 * np.log10(max(cx[len(u) // 2] / norm, 1e-12)))}
    return out


def main():
    cases = [case(1.2, 0.6, 40.0, 12e9), case(0.9, 0.8, 35.0, 20e9), case(2.4, 0.5, 50.0, 12e9)]
    OUT.mkdir(exist_ok=True)
    (OUT / "antenna.json").write_text(json.dumps({"offsetReflector": cases}, indent=1))
    for c in cases:
        print(json.dumps(c))


if __name__ == "__main__":
    main()
