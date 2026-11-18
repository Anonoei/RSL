// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const packages = join(root, "packages");
const files = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : [p]; });

// ui is the pages' own package: it links to the console's page and does not import its code
const APP_PACKAGES = ["ui"];

test("no RSL library depends on an app", () => {
    for (const name of readdirSync(packages).filter((n) => !APP_PACKAGES.includes(n))) {
        for (const f of files(join(packages, name, "src"))) assert.doesNotMatch(readFileSync(f, "utf8"), /from ["']acu["']|\/apps\//, f);
        const pkg = JSON.parse(readFileSync(join(packages, name, "package.json"), "utf8"));
        assert.equal({ ...pkg.dependencies, ...pkg.devDependencies }["acu"], undefined, name);
    }
});

test("the controller never reads simulator truth", () => {
    for (const f of files(join(root, "apps/acu/src/control"))) assert.doesNotMatch(readFileSync(f, "utf8"), /truth|keepingDeg|\.errors|\.load\b/, f);
});
