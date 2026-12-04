// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Tables of readings and true values. */
import { element } from "./dom";

/** [label, value, class] */
export type Row = readonly unknown[];

/** rows of [label, value] as a table; `theirs(row)`, if given, adds the pinned run's value beside each
 */
export function readingsTable(rows: Row[], { caption, theirs }: { caption?: string; theirs?: (row: Row) => unknown } = {}) {
    const table = element("table");
    if (caption) { const c = element("caption"); c.appendChild(element("h2", caption)); table.appendChild(c); }
    for (const row of rows) {
        const tr = element("tr");
        tr.append(element("th", row[0]), element("td", row[1]));
        if (theirs) tr.appendChild(element("td", theirs(row) ?? "", "a"));
        table.appendChild(tr);
    }
    return table;
}

/** puts a heading and the rows of true values in `box`, or empties it */
export function truthTable(box: Element, rows: Row[], heading: Node) {
    box.replaceChildren(...(rows.length ? [heading, readingsTable(rows)] : []));
}

const written = new WeakMap<Element, string>();
/** replaces an element's content only when it differs, so that an unchanged table costs no layout */
export function setHtml(el: Element, html: string) { if (written.get(el) !== html) { written.set(el, html); el.innerHTML = html; } }

/** rows of [label, value, class] in a .kv grid; a row of a label alone is the heading of the rows under it */
export const keyValues = (el: Element, rows: Row[]) => setHtml(el, rows.map(([k, v, c]) => (v === undefined ? `<span class="kvh">${k}</span><span></span>`
    : `<span>${k}</span><span class="${c || ""}">${v}</span>`)).join(""));
