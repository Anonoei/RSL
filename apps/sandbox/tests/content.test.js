// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

test("the content files list the sandbox's scenarios in order", () => {
    assert.deepEqual(sb.builtinList().map((s) => s.id), ["link", "transmit", "uplink", "receive", "modem", "dvbs2", "reference", "wiring", "blackbox", "interference", "framing", "mixer", "vhf", "hf", "microwave", "handheld", "shortwave", "groundwave", "cell", "relay", "free"]);
});

const scenario = (id) => ({ ...sb.builtin("mixer"), id });

test("a file with a bad entry adds nothing and names it", () => {
    const before = sb.builtinList().length, bad = scenario("bad");
    delete bad.lesson.task;
    assert.throws(() => sb.addContent({ antennas: { "x-dish": { type: "Antenna", label: "x", params: {} } }, scenarios: [scenario("good"), bad] }, "x.js"), /x\.js: scenarios\[bad\]/);
    assert.equal(sb.builtinList().length, before);
    assert.equal(sb.ANTENNAS["x-dish"], undefined);
});

test("a section of another page is refused, naming the ones this page takes", () => {
    assert.throws(() => sb.addContent({ lessons: [] }, "x.js"), /lessons.*antennas, sites, bands, faults, links, scenarios/);
});

test("a link can use an antenna of the same file, and the empty canvas stays last", () => {
    const link = { ...structuredClone(sb.LINK_FILES.find((l) => l.id === "microwave")), id: "mine", txAntenna: { ref: "antenna:mine-dish" } };
    sb.addContent({ antennas: { "mine-dish": { type: "Antenna", label: "Mine", params: { diameterM: 0.9 } } }, links: [link], scenarios: [scenario("added")] });
    const ids = sb.builtinList().map((s) => s.id);
    assert.ok(ids.includes("mine") && ids.includes("added"));
    assert.equal(ids.at(-1), "free");
    assert.equal(sb.builtin("mine").doc.nodes.find((n) => n.id === "txant").params.diameterM, 0.9);
});

test("a catalog part that would break a link is refused, and the catalog stays as it was", () => {
    const antenna = sb.ANTENNAS["dish-1.2m"], band = sb.BANDS["fixed-6g"], fault = sb.FAULTS["lna-degraded"];
    for (const file of [
        { bands: { "fixed-6g": { name: "n", fromHz: 1, toHz: 2 } } },
        { antennas: { "dish-1.2m": { type: "Antenna", label: "x", params: { diameterM: -5 } } } },
        { antennas: { "dish-1.2m": { type: "Attenuator", label: "x", params: {} } } },
        { antennas: { unused: { type: "Antenna", label: "x", params: { diameterM: -5 } } } },
        { faults: { "lna-degraded": { ...fault, param: "nope" } } },
    ]) assert.throws(() => sb.addContent(file, "x.js"), /^Error: x\.js: /, JSON.stringify(file));
    assert.deepEqual([sb.ANTENNAS["dish-1.2m"], sb.BANDS["fixed-6g"], sb.FAULTS["lna-degraded"], sb.ANTENNAS.unused], [antenna, band, fault, undefined]);
});
