// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Load tests/golden/data/<name>.json */
export function loadGolden(name) {
    return JSON.parse(readFileSync(path.join(here, "golden", "data", `${name}.json`), "utf8"));
}

/** Assert two numeric sequences (plain or typed arrays, interleaved complex ok) are close. */
export function assertClose(actual, expected, { rtol = 1e-5, atol = 1e-6 } = {}, msg = "") {
    assert.equal(actual.length, expected.length, `${msg} length`);
    for (let i = 0; i < expected.length; i++) {
        const tol = atol + rtol * Math.abs(expected[i]);
        assert.ok(Math.abs(actual[i] - expected[i]) <= tol,
            `${msg} [${i}] ${actual[i]} != ${expected[i]} (tol ${tol})`);
    }
}
