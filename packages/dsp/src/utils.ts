// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
export function sinc(x: number) { return x == 0 ? 1 : Math.sin(Math.PI*x)/(Math.PI*x) }
