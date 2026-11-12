// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { test } from "node:test";
import assert from "node:assert/strict";
import { add as queueAdd, files, parse, apply, load } from "../dist/rsl.content.esm.js";

test("a content file reads the same with a BOM, CRLF, comments and no semicolon", () => {
    const ok = (t) => assert.deepEqual(parse(t, "f.js"), { sites: [] });
    ok('rsl.content.add({"sites": []});');
    ok('﻿// a\r\n// b\r\nrsl.content.add({\r\n "sites": []\r\n})\r\n');
    assert.equal(parse('rsl.content.add({"u":"http://x"});', "f.js").u, "http://x");
});

test("anything but one call with a JSON object is refused, by name", () => {
    for (const bad of ["alert(1)", "rsl.content.add({sites: []});", 'rsl.content.add({"a":1}); alert(1)', "rsl.content.add([1]);", ""])
        assert.throws(() => parse(bad, "f.js"), /^Error: f\.js: /, bad);
});

test("files that a page's script tags queued are handed over in order", () => {
    queueAdd({ a: 1 });
    queueAdd({ b: 2 });
    const got = [];
    apply((f) => got.push(f));
    assert.deepEqual(got, [{ a: 1 }, { b: 2 }]);
});

test("a bare .json file is read too, but only under that name", () => {
    assert.deepEqual(parse('{"sites": []}', "f.json"), { sites: [] });
    assert.throws(() => parse('{"sites": []}', "f.js"), /^Error: f\.js: /);
});

test("files picked together are taken whatever order they depend on each other in", () => {
    const have = new Set();
    const add = (o) => { if (o.needs && !have.has(o.needs)) throw new Error(`no ${o.needs}`); have.add(o.gives); };
    const file = (name, o) => ({ name, text: `rsl.content.add(${JSON.stringify(o)});` });
    assert.deepEqual(load([file("a.js", { needs: "site", gives: "lesson" }), file("b.js", { gives: "site" })], add), { taken: 2, wrong: [] });
    assert.deepEqual(load([file("c.js", { needs: "nothing there" })], add), { taken: 0, wrong: ["no nothing there"] });
});

test("a queued script is handed over under its file name", () => {
    files.length = 0;
    globalThis.document = { currentScript: { src: "file:///x/content/sites.js" } };
    queueAdd({ a: 1 });
    delete globalThis.document;
    const names = [];
    apply((f, name) => names.push(name));
    assert.deepEqual(names, ["sites.js"]);
});
