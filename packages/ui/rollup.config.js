// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { readFileSync } from "node:fs";
import swc from "@rollup/plugin-swc";
import { nodeResolve } from "@rollup/plugin-node-resolve";
import pkg from "./package.json" with { type: "json" };

const banner = `/*! ${pkg.name} v${pkg.version} | Copyright (C) 2026 Anonoei | ${pkg.license} */`;
/** copies the stylesheet next to the scripts, so a page loads dist/ui.css */
const css = { name: "css", generateBundle() { this.emitFile({ type: "asset", fileName: "ui.css", source: readFileSync("src/ui.css") }); } };

const text = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
/** replaces src/legal.ts with the version, source address and third-party notices the About dialog shows */
const legal = {
    name: "legal",
    load(id) {
        if (!id.endsWith("/src/legal.ts")) return null;
        for (const file of ["THIRD-PARTY.md", "package.json"]) this.addWatchFile(new URL(`../../${file}`, import.meta.url).pathname);
        const root = JSON.parse(text("package.json"));
        const LEGAL = { version: pkg.version, source: root.homepage, thirdParty: text("THIRD-PARTY.md") };
        return `export const LEGAL = ${JSON.stringify(LEGAL)};`;
    },
};

export default [
    {   // for Node and the other packages: the helpers that do not touch the page
        input: "src/index.ts",
        output: { file: "dist/ui.esm.js", banner, format: "es", sourcemap: true },
        external: ["@rsl/content"],
        plugins: [legal, nodeResolve({ extensions: [".ts"] }), swc(), css],
    },
    {   // for the pages: one script, `rsl.ui`
        input: "src/index.ts",
        output: { file: "dist/ui.iife.js", banner, name: "rsl.ui", format: "iife", globals: { "@rsl/content": "rsl.content" }, sourcemap: true },
        external: ["@rsl/content"],
        plugins: [legal, nodeResolve({ extensions: [".ts"] }), swc()],
    },
];
