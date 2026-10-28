# Builds packages/rf/src/propagation/climate-data.ts from monthly climatologies of the ERA5 reanalysis (CC BY 4.0):
#   A. Grinsted, "ERA5 monthly climatologies 1950-2025, lapse rates and invariant fields",
#   https://doi.org/10.5281/zenodo.24079220
# Download these files into one directory and give it as the first argument (needs numpy and h5py):
#   era5_t2m_climatology.nc, era5_d2m_climatology.nc, era5_tp_climatology.nc, era5_q_climatology.nc, era5_orography.nc,
#   era5_{t,z}{850,700,500}_climatology.nc
#
# The ITU-R climate maps are not used: the Recommendations reserve their reproduction. The methods below are
# implemented from the formulas the Recommendations give.
#   rain rate exceeded 0.01 % : P.837-7 Annex 1, from monthly mean rain totals and temperatures
#   wet refractivity          : P.453-14 equations 4, 8 and 9, from monthly temperature and dewpoint
#   water vapour              : specific humidity integrated over pressure, from the surface through 850 and 700 hPa,
#                               falling as the cube of pressure above
#   0 degree isotherm height  : where each month's temperature profile (surface, 850, 700, 500 hPa) first reaches
#                               0 deg C, 0 where the surface is colder; months weighted by their precipitation
# The other annual values are means over the months, weighted by their days. Each grid is point-sampled from ERA5's
# 0.25 degrees.
import sys
import numpy as np
import h5py

root = sys.argv[1]
DAYS = np.array([31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[:, None, None]


def load(file, name):
    with h5py.File(f"{root}/{file}") as f:
        v = f[name][()].astype(float)
        # latitude from -90 to +90
        return v[..., ::-1, :]


def annual(monthly):
    return (monthly * DAYS).sum(axis=0) / DAYS.sum()


def q(x):
    """the Gaussian tail probability"""
    erfc = np.frompyfunc(__import__("math").erfc, 1, 1)
    return 0.5 * erfc(x / np.sqrt(2)).astype(float)


def rain_rate(total_mm, t_c, percent=0.01):
    r = np.where(t_c >= 0, 0.5874 * np.exp(0.0883 * t_c), 0.5874)
    p0 = 100 * total_mm / (24 * DAYS * r)
    r = np.where(p0 > 70, 100 / 70 * total_mm / (24 * DAYS), r)
    p0 = np.minimum(p0, 70)

    def exceeded(rate):
        return (DAYS * p0 * q((np.log(rate) + 0.7938 - np.log(r)) / 1.26)).sum(axis=0) / DAYS.sum()

    dry = (DAYS * p0).sum(axis=0) / DAYS.sum() < percent
    low, high = np.full(total_mm.shape[1:], 1e-4), np.full(total_mm.shape[1:], 2000.0)
    r = np.where(r > 0, r, 0.5874)
    for _ in range(40):
        mid = np.sqrt(low * high)
        above = exceeded(mid) > percent
        low, high = np.where(above, mid, low), np.where(above, high, mid)
    return np.where(dry, 0, low)


def vapour_pressure(dewpoint_c, pressure_hpa=1013.25):
    """over water, hPa"""
    t = dewpoint_c
    enhancement = 1 + 1e-4 * (7.2 + pressure_hpa * (0.0320 + 5.9e-6 * t * t))
    return enhancement * 6.1121 * np.exp((18.678 - t / 234.5) * t / (t + 257.14))


def sample(field, step):
    every = int(round(step / 0.25))
    return field[..., ::every, ::every]


def freezing_height_km(heights, temperatures):
    """of each month and point: heights (m) and temperatures (K), from the surface up"""
    below_h, below_t = heights[0], temperatures[0]
    found = below_t <= 273.15
    h0 = np.zeros_like(below_t)
    for z, t in zip(heights[1:], temperatures[1:]):
        above = z > below_h                          # a pressure level under the ground is left out
        cross = ~found & above & (t <= 273.15)
        fraction = (below_t - 273.15) / np.where(cross, below_t - t, 1)
        h0 = np.where(cross, below_h + fraction * (z - below_h), h0)
        found |= cross
        below_h, below_t = np.where(above, z, below_h), np.where(above, t, below_t)
    h0 = np.where(found, h0, below_h + (below_t - 273.15) / 6.5e-3)
    return np.maximum(h0, 0) / 1000


def column_kg_m2(surface_hpa, surface_q, q850, q700):
    """specific humidity integrated over pressure"""
    p8, p7 = np.minimum(surface_hpa, 850.0), np.minimum(surface_hpa, 700.0)
    a = np.where(surface_hpa > 850, q850, surface_q)
    b = np.where(surface_hpa > 700, q700, surface_q)
    total = (surface_hpa - p8) * (surface_q + a) / 2 + (p8 - p7) * (a + b) / 2 + p7 * b / 4
    return total * 100 / 9.80665


# grid: 1.5 degrees for rain and isotherm height, 3 degrees for the rest
t_k = load("era5_t2m_climatology.nc", "t2m")
td_k = load("era5_d2m_climatology.nc", "d2m")
tp = np.maximum(load("era5_tp_climatology.nc", "tp"), 0)      # m of water per year, for each month
month_mm = tp * 1000 / 365.25 * DAYS
orography = load("era5_orography.nc", "z").reshape(t_k.shape[1:])

rain_mm = sample(month_mm, 1.5)
rain = rain_rate(rain_mm, sample(t_k, 1.5) - 273.15)

heights = [np.broadcast_to(sample(orography, 1.5), rain_mm.shape)]
temperatures = [sample(t_k, 1.5)]
for level in (850, 700, 500):
    heights.append(sample(load(f"era5_z{level}_climatology.nc", f"z{level}"), 1.5))
    temperatures.append(sample(load(f"era5_t{level}_climatology.nc", f"t{level}"), 1.5))
h0 = freezing_height_km(heights, temperatures)
height_km = (h0 * rain_mm).sum(axis=0) / np.maximum(rain_mm.sum(axis=0), 1e-9)

e = vapour_pressure(sample(td_k, 3.0) - 273.15)
temperature = sample(t_k, 3.0)
n_wet = annual(72 * e / temperature + 3.75e5 * e / temperature ** 2)

with h5py.File(f"{root}/era5_q_climatology.nc") as f:
    levels = list(f["level"][()])
q = load("era5_q_climatology.nc", "q")
# standard atmosphere pressure at the ground's height
surface_hpa = 1013.25 * np.clip(1 - 2.25577e-5 * sample(orography, 3.0), 0.4, None) ** 5.2559
surface_q = 0.622 * e / (surface_hpa - 0.378 * e)
vapour = annual(column_kg_m2(surface_hpa, surface_q, sample(q[:, levels.index(850)], 3.0),
                             sample(q[:, levels.index(700)], 3.0)))

maps = {
    "rain": (rain, 1.5, 100, "rain rate exceeded 0.01 % of an average year, mm/h"),
    "rainHeight": (height_km, 1.5, 1000, "mean 0 deg C isotherm height h0, km above sea level; the rain height is h0 + 0.36"),
    "nWet": (n_wet, 3.0, 100, "wet term of the surface refractivity, annual mean, N-units"),
    "vapour": (vapour, 3.0, 100, "integrated water vapour, annual mean, kg/m^2"),
}

out = [
    "// SPDX-License-Identifier: GPL-3.0-or-later",
    "// Copyright (C) 2026 Anonoei",
    "// Generated by tools/gen-climate.py; do not edit.",
    "// Contains modified Copernicus Climate Change Service information (ERA5, 1950-2025), from the monthly climatologies of",
    "// A. Grinsted, https://doi.org/10.5281/zenodo.24079220 (CC BY 4.0). Neither the European Commission nor ECMWF is",
    "// responsible for any use made of it.",
    "// Each map is a regular grid (rows from -90 to +90 degrees latitude, columns from 0 to 360 degrees east, `step`",
    "// degrees apart) of 16-bit integers, little endian, in hexadecimal; the value is the integer divided by `scale`.",
    "export interface ClimateMap { step: number; scale: number; rows: number; cols: number; data: string; what: string }",
    "export const CLIMATE_MAPS: Record<string, ClimateMap> = {",
]
for name, (field, step, scale, what) in maps.items():
    values = np.round(field * scale)
    assert np.isfinite(values).all() and values.min() >= -32768 and values.max() <= 32767, name
    data = values.astype("<i2").tobytes().hex()
    out.append(f'    {name}: {{ step: {step}, scale: {scale}, rows: {field.shape[0]}, cols: {field.shape[1]}, what: "{what}", data: "{data}" }},')
    print(name, field.shape, float(field.min()), float(field.max()))
out.append("};")
open("packages/rf/src/propagation/climate-data.ts", "w").write("\n".join(out) + "\n")
