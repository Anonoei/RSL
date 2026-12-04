// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// @ts-check
/* The settings panel: a control for each parameter spec, with the padlock rules and the instructor's lock ticks. */
import { element, padlock, tick, fmt } from "./dom.js";
import { fitValue } from "./address.js";

/**
 * Appends a control for each spec in `list` to `box` (the caller clears it).
 * spec: {id, label, type: "number"|"int"|"bool"|"enum", min, max, step, unit, options}
 * o: {value(id), locked(id), wholeLocked, instructor, override (locks are not enforced even without the ticks), unused(id), change(spec, value), lockChange(id, on)}
 *   locked: whether a setting is locked (for a student it is then disabled); wholeLocked: its block is locked, so a
 *   single padlock on the block says it; instructor: locks are shown but not enforced, and each has a tick to set it.
 *   unused: whether something else (a wired oscillator) replaces the setting, so that it does nothing; it is dimmed.
 */
export function controls(box, list, o) {
    for (const c of list) {
        const el = document.createElement("div"); el.className = "ctl";
        const row = element("div", "", "row");
        const name = document.createElement("label"); name.textContent = c.label; name.htmlFor = `c-${c.id}`;
        let val = element("span", "", "val");
        const locked = o.locked(c.id), off = locked && !o.instructor && !o.override;
        if (locked && !o.wholeLocked) { name.append(padlock()); row.title = "locked by this lesson"; }
        if (o.unused?.(c.id)) { el.classList.add("unused"); name.append(" (unused)"); row.title = "an oscillator is wired to this block: this setting does nothing"; }
        row.append(name, val); el.appendChild(row);
        let input;
        const current = o.value(c.id);
        const change = (v) => o.change(c, v);
        if (c.type === "enum") {
            input = document.createElement("select");
            for (const x of c.options) input.add(new Option(x, x));
            input.value = current; input.onchange = () => change(input.value);
            val.remove();
        } else if (c.type === "bool") {
            input = document.createElement("input"); input.type = "checkbox"; input.checked = current;
            input.onchange = () => change(input.checked);
            val.remove();
        } else {
            input = document.createElement("input"); input.type = c.min !== undefined && c.max !== undefined ? "range" : "number";
            if (c.min !== undefined) input.min = c.min;
            if (c.max !== undefined) input.max = c.max;
            input.step = c.step ?? (c.type === "int" ? 1 : "any"); input.value = current;
            const show = (v) => { val.textContent = `${fmt(v)} ${c.unit || ""}`; };
            if (input.type === "range") {
                // the value is a button: it opens a field to type a number into
                const button = element("button", "", "val");
                button.type = "button"; button.id = `v-${c.id}`; button.title = "type a value"; button.disabled = off;
                button.onclick = () => typeValue(c, button, o.value(c.id), (v) => { input.value = v; show(v); change(v); });
                val.replaceWith(button); val = button;
            }
            input.oninput = () => show(+input.value);
            input.onchange = () => change(c.type === "int" ? Math.round(+input.value) : +input.value);
            show(current);               // a typed value may lie between the slider's steps
        }
        input.id = `c-${c.id}`; input.disabled = off;
        el.appendChild(input);
        if (o.instructor) {
            const t = tick("locked for students", locked, on => o.lockChange(c.id, on), `lock-${c.id}`);
            t.firstChild.disabled = !!o.wholeLocked;              // the whole block's lock covers it
            el.appendChild(t);
        }
        box.appendChild(el);
    }
}

/** swaps a slider's value for a number field: Enter or leaving it sets the value, Esc keeps the old one */
export function typeValue(c, button, current, apply) {
    const wrap = element("span", "", "typed"), field = document.createElement("input");
    field.type = "number"; field.min = c.min; field.max = c.max;
    // what the up and down arrows add: the slider's step, or else about a hundredth of the range (not the default 1)
    field.step = c.step ?? (c.type === "int" ? 1 : 10 ** Math.floor(Math.log10((c.max - c.min) / 50)));
    field.value = current; field.id = `t-${c.id}`;
    field.setAttribute("aria-label", `${c.label}, ${c.min} to ${c.max} ${c.unit || ""}`);
    field.title = `${c.min} to ${c.max}`;
    wrap.append(field, c.unit || "");
    let open = true;
    const close = (set, refocus) => {
        if (!open) return;
        open = false;
        const v = set ? fitValue(c, field.value) : null;
        wrap.replaceWith(button);
        if (refocus) button.focus({ preventScroll: true });
        if (v !== null && v !== current) apply(v);
    };
    field.onkeydown = (e) => {
        if (e.key !== "Enter" && e.key !== "Escape") return;
        e.preventDefault(); e.stopPropagation();
        close(e.key === "Enter", true);
    };
    field.onblur = () => close(true, false);
    button.replaceWith(wrap);
    field.focus(); field.select();
}
