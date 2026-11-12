// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatTime, nearest, TIMES } from "../dist/ui.esm.js";

test("a time scale reads as a multiple of real time, or as time per second when it is small", () => {
    const text = Object.fromEntries([30, 10, 1, 0.5, 0.1, 0.05, 0.01, 1e-3, 5e-4, 1e-4, 2e-5, 1e-5, 1e-6].map(v => [v, formatTime(v)]));
    assert.deepEqual(text, { 30: "30×", 10: "10×", 1: "1×", 0.5: "0.5×", 0.1: "0.1×", 0.05: "50 ms/s", 0.01: "10 ms/s",
        0.001: "1 ms/s", 0.0005: "500 µs/s", 0.0001: "100 µs/s", 0.00002: "20 µs/s", 0.00001: "10 µs/s", 0.000001: "1 µs/s" });
});

test("a scale that is not on offer takes the nearest one, judged on a logarithmic scale", () => {
    assert.equal(nearest(TIMES, 1.2e-4), 1e-4);
    assert.equal(nearest(TIMES, 3.5e-4), 5e-4);
    assert.equal(nearest(TIMES, 7), 5);
    assert.equal(nearest(TIMES, 1e-9), 1e-6);
    assert.equal(nearest([1, 2, 5, 10, 30], 0.2), 1);
});
