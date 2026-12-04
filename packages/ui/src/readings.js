// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// @ts-check
/* Tables of readings and true values. */
import { element } from "./dom.js";

/** rows of [label, value] as a table; `theirs(row)`, if given, adds the pinned run's value beside each
 * @param {any[][]} rows
 * @param {{caption?: string, theirs?: (row: any[]) => any}} [o] */
export function readingsTable(rows, { caption, theirs } = {}) {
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
export function truthTable(box, rows, heading) {
    box.replaceChildren(...(rows.length ? [heading, readingsTable(rows)] : []));
}

const written = new WeakMap();
/** replaces an element's content only when it differs, so that an unchanged table costs no layout */
export function setHtml(el, html) { if (written.get(el) !== html) { written.set(el, html); el.innerHTML = html; } }

/** rows of [label, value, class] in a .kv grid; a row of a label alone is the heading of the rows under it */
export const keyValues = (el, rows) => setHtml(el, rows.map(([k, v, c]) => (v === undefined ? `<span class="kvh">${k}</span><span></span>`
    : `<span>${k}</span><span class="${c || ""}">${v}</span>`)).join(""));
