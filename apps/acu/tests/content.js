// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Loads the content files into the package, as the page's script tags do.
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "../../../packages/content/dist/rsl.content.esm.js";
import * as Acu from "../dist/acu.esm.js";

const folder = new URL("../content/", import.meta.url);
for (const name of readdirSync(folder).sort((a, b) => (a === "lessons.js") - (b === "lessons.js") || a.localeCompare(b)))
    Acu.addContent(parse(readFileSync(new URL(name, folder), "utf8"), name), name);
