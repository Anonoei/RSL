// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import swc from "@rollup/plugin-swc";
import { nodeResolve } from '@rollup/plugin-node-resolve';
import pkg from "./package.json" with { type: "json" };

const module = pkg.name.slice(1).split("/").join(".");

export default [
    {
        input: 'src/index.ts',
        output: [
            {
                file: `dist/${module}.esm.js`,
                banner: `/*! ${pkg.name} v${pkg.version} | Copyright (C) 2026 Anonoei | ${pkg.license} */`,
                format: 'es',
                sourcemap: true,
            },
            {
                file: `dist/${module}.iife.js`,
                banner: `/*! ${pkg.name} v${pkg.version} | Copyright (C) 2026 Anonoei | ${pkg.license} */`,
                name: `${module}`,
                format: 'iife',
                sourcemap: true,
            }
        ],
        plugins: [
            nodeResolve({
                browser: true,
                extensions: ['.ts', '.json']
            }),
            swc()
        ],
    },
];
