# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Anonoei
"""Regenerate the generated golden data files: python3 tests/golden/gen_all.py

Two files in data/ are not generated here, because they are published reference results (see THIRD-PARTY.md):
sgp4.json, the verification element sets and ephemerides of AIAA 2006-6753, and itm.json, the test cases of
https://github.com/NTIA/itm.
"""
import gen_ndarray, gen_fft, gen_dsp, gen_antenna, gen_modem

for m in (gen_ndarray, gen_fft, gen_dsp, gen_antenna, gen_modem):
    m.main()
