// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The instructor's "Students see" list: a tick for each item of a block (or of another owner), and "hide all". */
import { element, tick } from "./dom.js";

const KINDS = [["setting", "Settings"], ["reading", "Readings"], ["plot", "Plots"], ["truth", "True values"]];

/**
 * A closed list that the caller appends where it wants it.
 * o: {id, open, toggled(open), owners: [{owner, label, items: [{item, kind, label}]}], seen(item), hidesAll(owner),
 *   setSeen(item, on), setHideAll(owner, on)}
 * A ticked item is one that students see. Owners without items are left out.
 */
export function studentsList(o) {
    const box = element("details", "", "students");
    box.id = o.id; box.open = !!o.open;
    box.ontoggle = () => o.toggled?.(box.open);
    box.appendChild(element("summary", "Students see"));
    for (const { owner, label, items } of o.owners) {
        if (!items.length) continue;
        if (label) box.appendChild(element("h3", label));
        box.appendChild(tick("Hide all", o.hidesAll(owner), (on) => o.setHideAll(owner, on), `hide-all-${owner}`));
        for (const [kind, title] of KINDS) {
            const list = items.filter((i) => i.kind === kind);
            if (!list.length) continue;
            box.appendChild(element("h4", title));
            for (const i of list) box.appendChild(tick(i.label, o.seen(i.item), (on) => o.setSeen(i.item, on), `see-${i.item}`));
        }
    }
    return box;
}
