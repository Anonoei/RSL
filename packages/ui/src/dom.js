// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// @ts-check
/* Small DOM helpers shared by the pages. */

export const $ = (id) => document.getElementById(id);

/** a number as short text: whole numbers as they are, others to 6 significant digits */
export const fmt = (v) => (Number.isInteger(v) ? String(v) : String(+v.toPrecision(6)));

export const element = (tag, text = "", className = "") => { const e = document.createElement(tag); e.textContent = text; e.className = className; return e; };

/** a padlock drawn in CSS; it takes its color from the text */
export const padlock = () => { const e = element("span", "", "lock"); e.setAttribute("aria-hidden", "true"); return e; };

/**
 * Remembers which element inside `box` has the keyboard's focus; the function returned gives it to the element of the
 * same id. A mouse click leaves no such focus, so that Space goes on pausing the page.
 */
export function keepFocus(box) {
    const at = document.activeElement, id = box.contains(at) && at.matches(":focus-visible") ? at.id : "";
    return () => { if (id) $(id)?.focus({ preventScroll: true }); };
}

/** a small labeled checkbox; `change(checked)` runs when it is toggled */
export function tick(label, checked, change, id) {
    const wrap = element("label", "", "tick"), input = document.createElement("input");
    input.type = "checkbox"; input.checked = checked; input.id = id;
    input.onchange = () => { change(input.checked); $(id)?.focus(); };
    wrap.append(input, label);
    return wrap;
}
