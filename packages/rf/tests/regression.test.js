// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Faults that were found and fixed. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Graph, ToneSource } from "../../block/dist/rsl.block.esm.js";
import * as rf from "../dist/rsl.rf.esm.js";

const BLOCKS = ["Antenna", "WireAntenna", "YagiAntenna", "FreeSpacePath", "TerrainPath", "TwoRayPath", "LongPath", "SkywavePath", "LowElevationMultipath"];

describe("rsl.rf regressions", () => {
    for (const name of BLOCKS) {
        it(`${name} refuses a signal at 0 Hz with a reason`, () => {
            const g = new Graph().add("tone", new ToneSource({ fc: 0 })).add("x", new rf[name](), ["tone"]);
            const reason = new RegExp(`^${name}: .*center frequency is 0 Hz`);
            assert.throws(() => g.step(1024), { message: reason });
            assert.throws(() => g.spectrum(256), { message: reason });
        });
    }
});
