// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* @rsl/rf is the general library: packages built on it must not be imported back into it. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

describe("package layering", () => {
    it('should not import @rsl/satellite from @rsl/rf', () => {
        const src = new URL("../src/", import.meta.url);
        const files = readdirSync(src, { recursive: true }).filter(f => f.endsWith(".ts"));
        assert.ok(files.length > 10, `${files.length} files`);
        for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, src), "utf8"), /from\s+["'](@rsl\/satellite|[./]*satellite\/)/, f);
    });
});
