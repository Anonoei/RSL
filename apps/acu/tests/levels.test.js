// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// What of the console each level shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LEVELS } from "@rsl/block";
import { Acu } from "./helpers.js";

const items = [...Acu.PANELS, ...Acu.EXTRAS];

test("a higher level only adds", () => {
    for (const l of Acu.LESSONS) {
        const lesson = Acu.lesson(l.id);
        for (let i = 1; i < LEVELS.length; i++) {
            for (const x of items) if (Acu.shows(lesson, LEVELS[i - 1], x)) assert.ok(Acu.shows(lesson, LEVELS[i], x), `${l.id}: ${x}`);
            for (const p of Acu.pagesFor(lesson, LEVELS[i - 1])) assert.ok(Acu.pagesFor(lesson, LEVELS[i]).includes(p), `${l.id}: ${p}`);
        }
    }
});

test("what a lesson highlights, and its own page, are there at basic", () => {
    for (const l of Acu.LESSONS) {
        const lesson = Acu.lesson(l.id);
        for (const x of lesson.highlight) assert.ok(Acu.shows(lesson, "basic", x), `${l.id}: ${x}`);
        assert.ok(Acu.pagesFor(lesson, "basic").includes(lesson.tab ?? "antenna"), l.id);
    }
});

test("basic is focused, and a lesson brings in what it needs", () => {
    const find = Acu.lesson("find");
    assert.deepEqual(Acu.pagesFor(find, "basic"), ["antenna"]);
    assert.equal(Acu.shows(find, "basic", "operations"), false);
    assert.equal(Acu.shows(find, "basic", "routines"), false);
    assert.equal(Acu.shows(Acu.lesson("peak"), "basic", "routines"), true);
    for (const id of ["access", "drive-fault", "beacon-fault", "stow"]) assert.equal(Acu.shows(Acu.lesson(id), "basic", "operations"), true, id);
    assert.deepEqual(Acu.pagesFor(Acu.lesson("uplink"), "basic"), ["antenna", "transmit"]);
});

test("a lesson's level fields are checked", () => {
    const lesson = { id: "x", title: "X", task: "Do it." };
    assert.throws(() => Acu.addContent({ lessons: [{ ...lesson, level: "hard" }] }), /level has to be one of/);
    assert.throws(() => Acu.addContent({ lessons: [{ ...lesson, maxLevel: 2 }] }), /maxLevel has to be one of/);
    assert.throws(() => Acu.addContent({ lessons: [{ ...lesson, show: ["nothing"] }] }), /show takes/);
});
