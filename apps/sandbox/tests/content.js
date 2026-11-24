// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Loads the content files into the package, as the page's script tags do.
import { readFileSync } from "node:fs";
import { parse } from "../../../packages/content/dist/rsl.content.esm.js";
import * as sb from "../dist/sandbox.esm.js";

for (const name of ["catalog.js", "scenarios.js", "links.js"])
    sb.addContent(parse(readFileSync(new URL(`../content/${name}`, import.meta.url), "utf8"), name), name);
