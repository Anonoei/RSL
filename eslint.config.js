// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Lints for mistakes only: how the code is laid out is left to the style in CONTRIBUTING.md.
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

// parameters and caught errors may go unused: they document what a caller passes
const unused = ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }];

export default [
    // sgp4-core is a port kept close to its original (see THIRD-PARTY.md)
    { ignores: ["**/dist/", "bundles/", "build/", "release/", "docs/", "packages/satellite/src/sgp4-core.ts"] },
    js.configs.recommended,
    {
        languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.browser, ...globals.node } },
        rules: { "no-unused-vars": unused, "no-useless-assignment": "off" },
    },
    ...tseslint.configs.recommended.map((c) => ({ ...c, files: ["**/*.ts"] })),
    {
        files: ["**/*.ts"],
        rules: {
            "prefer-const": "off", // style
            "@typescript-eslint/no-explicit-any": "off",
            "@typescript-eslint/no-this-alias": "off",
            "@typescript-eslint/no-duplicate-enum-values": "off", // dtype aliases share a value
            "@typescript-eslint/no-unsafe-function-type": "off",
            "@typescript-eslint/no-unused-vars": unused,
            "@typescript-eslint/no-unused-expressions": ["error", { allowShortCircuit: true, allowTernary: true }],
        },
    },
    // content files and the pages' scripts are classic scripts, which share globals
    {
        files: ["apps/*/web/*.js", "apps/*/content/*.js"],
        languageOptions: {
            sourceType: "script",
            globals: Object.fromEntries(["rsl", "Acu", "AcuPlots", "Modem", "ModemTeach", "Sandbox", "SandboxEditor"].map((n) => [n, "readonly"])),
        },
    },
];
