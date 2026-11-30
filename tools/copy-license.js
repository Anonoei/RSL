// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Run by `npm pack` in a package folder: puts the license and notices into the package.
import { copyFileSync } from "node:fs";

for (const name of ["LICENSE", "THIRD-PARTY.md"]) copyFileSync(new URL(`../${name}`, import.meta.url), name);
