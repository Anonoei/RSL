// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The instructor's "Students see" list: a tick for each item of a block (or of another owner), and "hide all". */
import { element, tick, keepFocus } from "./dom";

export interface Owner { owner: string; label?: string; items: { item: string; kind: string; label: string }[] }
export interface StudentsOptions {
    seen(item: string): boolean;
    hidesAll(owner: string): boolean;
    setSeen(item: string, on: boolean): void;
    setHideAll(owner: string, on: boolean): void;
}

const KINDS = [["setting", "Settings"], ["reading", "Readings"], ["plot", "Plots"], ["truth", "True values"]];

/**
 * A closed list that the caller appends where it wants it.
 * o: {id, open, toggled(open), owners: [{owner, label, items: [{item, kind, label}]}], seen(item), hidesAll(owner),
 *   setSeen(item, on), setHideAll(owner, on)}
 * A ticked item is one that students see. Owners without items are left out.
 */
export function studentsList(o: StudentsOptions & { id: string; open?: boolean; toggled?(open: boolean): void; owners: Owner[] }) {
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

/**
 * The "Students see" list of the things on screen, kept up to date. o: {owners(ids) -> [{owner, label, items}],
 * seen, hidesAll, setSeen, setHideAll, changed()}. Returns {render(box, ids), refresh()}.
 */
export function studentsPanel(o: StudentsOptions & { owners(ids: string[]): Owner[]; changed(): void }) {
    let open = false, shown = "", at: { box: Element; ids: string[] } | null = null;
    const itemList = (owners: Owner[]) => owners.flatMap((x) => x.items.map((i) => i.item)).join();
    function render(box: Element, ids: string[]) {
        const owners = o.owners(ids), restore = keepFocus(box);
        shown = itemList(owners); at = { box, ids };
        box.replaceChildren(studentsList({
            id: "students", open, owners, seen: o.seen, hidesAll: o.hidesAll,
            toggled: (on) => { if (on !== open) { open = on; render(box, ids); } },
            setSeen: (item, on) => { o.setSeen(item, on); o.changed(); },
            setHideAll: (owner, on) => { o.setHideAll(owner, on); o.changed(); },
        }));
        restore();
    }
    return {
        render,
        /** plots and readings join the list as the model makes them */
        refresh() { if (open && at?.box.isConnected && itemList(o.owners(at.ids)) !== shown) render(at.box, at.ids); },
    };
}
