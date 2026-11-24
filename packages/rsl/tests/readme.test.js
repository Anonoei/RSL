// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Every ```js example in a package's README runs against the built packages. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));

for (const pkg of ["packages", "apps"].flatMap(dir => readdirSync(`${root}${dir}`).map(name => `${dir}/${name}`))) {
    const text = readFileSync(`${root}${pkg}/README.md`, "utf8");
    [...text.matchAll(/^```js\n([\s\S]*?)^```$/gm)].forEach(([, code], i) => {
        test(`the example ${i + 1} in ${pkg}/README.md runs`, () => {
            // read from standard input in the root, so that the packages resolve by name as they would for an installed copy
            const r = spawnSync(process.execPath, ["--input-type=module"], { cwd: root, input: code, encoding: "utf8", timeout: 60000 });
            assert.equal(r.status, 0, r.stderr);
            assert.ok(!/\bNaN\b/.test(r.stdout), r.stdout);
        });
    });
}
