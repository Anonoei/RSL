// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { Acu } from "./helpers.js";

test("a file with a bad entry adds nothing and names it", () => {
    const before = Acu.LESSONS.length;
    assert.throws(() => Acu.addContent({ lessons: [{ id: "a", title: "A", task: "t" }, { id: "b", title: "B" }] }, "x.js"), /x\.js: lessons\[b\]\.task/);
    assert.equal(Acu.LESSONS.length, before);
});

test("a section of another page is refused, naming the ones this page takes", () => {
    assert.throws(() => Acu.addContent({ links: [] }, "x.js"), /links.*sites, antennas, lessons/);
});

test("an entry with a known name replaces it, and a new one is listed", () => {
    Acu.addContent({ sites: [{ name: "Colorado", latDeg: 40, lonDeg: -105, altM: 1600 }, { name: "Chile", latDeg: -33, lonDeg: -70, altM: 500 }] });
    assert.equal(Acu.SITES[0].latDeg, 40);
    assert.equal(Acu.SITES.filter((s) => s.name === "Colorado").length, 1);
    assert.ok(Acu.CONTROLS.find((c) => c.id === "site").options.includes("Chile"));
});

test("an antenna the station could not run on is refused", () => {
    const good = Acu.ANTENNAS.find((a) => a.diameterM === 2.4), count = Acu.ANTENNAS.length;
    for (const change of [{ efficiency: -1 }, { az: { ...good.az, encoderDeg: 0 } }, { az: { ...good.az, accelDegS2: 0 } },
        { az: { ...good.az, fastDegS: -1 } }, { el: { ...good.el, minDeg: 90, maxDeg: 0 } }])
        assert.throws(() => Acu.addContent({ antennas: [{ ...good, diameterM: 3.1, ...change }] }, "x.js"), /x\.js: antennas\[3\.1\]/, JSON.stringify(change));
    assert.equal(Acu.ANTENNAS.length, count);
});
