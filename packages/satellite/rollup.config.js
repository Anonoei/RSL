// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import swc from "@rollup/plugin-swc";
import { nodeResolve } from '@rollup/plugin-node-resolve';
import pkg from "./package.json" with { type: "json" };

const globalName = (id) => id.slice(1).split("/").join(".");
const module = globalName(pkg.name);
const external = [ "@rsl/ndarray", "@rsl/fft", "@rsl/dsp", "@rsl/block", "@rsl/rf" ];
// the browser global each external package registers itself as, e.g. "@rsl/dsp" -> rsl.dsp
const globals = Object.fromEntries(external.map(id => [id, globalName(id)]));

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
                globals,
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
        external
    },
];
