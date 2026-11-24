// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import swc from "@rollup/plugin-swc";
import { nodeResolve } from '@rollup/plugin-node-resolve';
import pkg from "./package.json" with { type: "json" };

const banner = `/*! ${pkg.name} v${pkg.version} | Copyright (C) 2026 Anonoei | ${pkg.license} */`;
const plugins = () => [nodeResolve({ browser: true, extensions: ['.ts', '.js', '.json'] }), swc()];

export default [
    {   // for Node and other packages: RSL stays external
        input: 'src/index.ts',
        output: { file: 'dist/sandbox.esm.js', banner, format: 'es', sourcemap: true },
        plugins: plugins(),
        external: [/^@rsl\//]
    },
    {   // for the page: global `Sandbox`, using the library's `rsl`
        input: 'src/index.ts',
        output: { file: 'dist/sandbox.iife.js', banner, name: 'Sandbox', format: 'iife', sourcemap: true, globals: (id) => id.slice(1).replace('/', '.') },
        plugins: plugins(),
        external: [/^@rsl\//]
    },
];
