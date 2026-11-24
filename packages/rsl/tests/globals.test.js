// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* In a browser the library is one global, `rsl`, whichever of its scripts is loaded. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const added = (files) => {
    const context = vm.createContext({});
    const before = new Set(vm.runInContext("Object.getOwnPropertyNames(globalThis)", context));
    for (const file of files) vm.runInContext(readFileSync(file, "utf8"), context);
    return { context, names: Object.getOwnPropertyNames(context).filter((n) => !before.has(n)) };
};

test("the bundle creates only `rsl`, with the page parts in it", () => {
    const { context, names } = added([`${packages}rsl/dist/rsl.iife.js`]);
    assert.deepEqual(names, ["rsl"]);
    assert.equal(typeof context.rsl.content.add, "function");
});

test("no package script creates a global other than `rsl`", () => {
    // in build order, so that each finds what it uses
    const files = ["content", "ndarray", "fft", "dsp", "block", "modem", "rf", "satellite", "ui"]
        .map((name) => `${packages}${name}/dist/${name === "ui" ? "ui" : `rsl.${name}`}.iife.js`);
    for (const file of files) assert.ok(existsSync(file), file);
    assert.deepEqual(added(files).names, ["rsl"]);
});
