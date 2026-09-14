// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
export interface complex {
    real: number;
    imag: number;
}
export type scalar = number | complex;
export type bigscalar = number | bigint | complex;
