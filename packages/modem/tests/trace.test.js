// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as modem from "@rsl/modem";

describe("loop history", () => {
    it('should keep the newest values and count the ones dropped', () => {
        const t = new modem.Trace(8), all = [];
        assert.equal(t.get("a").length, 0);
        assert.equal(t.start("a"), 0);
        for (const n of [1, 3, 0, 4, 2, 20, 1, 7]) {
            const next = Array.from({ length: n }, (_, i) => all.length + i);
            if (n === 1) t.push("a", next[0]); else t.push("a", next);
            all.push(...next);
            assert.deepEqual(Array.from(t.get("a")), all.slice(-8));
            assert.equal(t.start("a"), Math.max(0, all.length - 8));
        }
        t.clear();
        assert.deepEqual(t.names, []);
    });
});
