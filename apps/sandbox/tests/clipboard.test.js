// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as sb from "../dist/sandbox.esm.js";

const made = () => { const d = sb.emptyDoc("c"); const r = sb.insertLibrary(d, "modemtx", { x: 10, y: 20 }); return { d, r }; };

test("a whole group is pasted as a group of its own, with its wires, and still builds", () => {
    const { d, r } = made();
    const ids = sb.pasteNodes(d, sb.copyNodes(d, r.ids), { x: 10, y: 200 });
    assert.equal(ids.length, r.ids.length);
    assert.equal(new Set(d.nodes.map((n) => n.id)).size, d.nodes.length);
    assert.equal(d.groups.length, 2);
    assert.equal(d.edges.length, 2 * (r.ids.length));      // the pacer has two inputs
    assert.equal(d.nodes.find((n) => n.id === ids[0]).y, 200);
    assert.deepEqual(sb.validate(d).filter((i) => i.level === "error"), []);
});
test("one block of a group is pasted outside it, without the wires to the others; the original is untouched", () => {
    const { d, r } = made(), clip = sb.copyNodes(d, [r.ids[2]]), before = d.edges.length;
    const [id] = sb.pasteNodes(d, clip, { x: 0, y: 0 });
    assert.equal(d.nodes.find((n) => n.id === id).group, undefined);
    assert.equal(d.edges.length, before);
    d.nodes.find((n) => n.id === id).params.changed = 1;
    assert.equal(d.nodes[2].params.changed, undefined);
});
