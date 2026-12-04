// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The settings panel: a control for each parameter spec, with the padlock rules and the instructor's lock ticks. */
import { element, padlock, tick, fmt } from "./dom";
import { fitValue } from "./address";
import type { Control, Value } from "./address";

export interface ControlsOptions {
    value(id: string): Value;
    locked(id: string): boolean;
    wholeLocked?: boolean;
    instructor?: boolean;
    override?: boolean;
    unused?(id: string): boolean;
    change(spec: Control, value: Value): void;
    lockChange(id: string, on: boolean): void;
}

/**
 * Appends a control for each spec in `list` to `box` (the caller clears it).
 * spec: {id, label, type: "number"|"int"|"bool"|"enum", min, max, step, unit, options}
 * o: {value(id), locked(id), wholeLocked, instructor, override (locks are not enforced even without the ticks), unused(id), change(spec, value), lockChange(id, on)}
 *   locked: whether a setting is locked (for a student it is then disabled); wholeLocked: its block is locked, so a
 *   single padlock on the block says it; instructor: locks are shown but not enforced, and each has a tick to set it.
 *   unused: whether something else (a wired oscillator) replaces the setting, so that it does nothing; it is dimmed.
 */
export function controls(box: HTMLElement, list: Control[], o: ControlsOptions) {
    for (const c of list) {
        const el = document.createElement("div"); el.className = "ctl";
        const row = element("div", "", "row");
        const name = document.createElement("label"); name.textContent = c.label ?? c.id; name.htmlFor = `c-${c.id}`;
        let val = element("span", "", "val");
        const locked = o.locked(c.id), off = locked && !o.instructor && !o.override;
        if (locked && !o.wholeLocked) { name.append(padlock()); row.title = "locked by this lesson"; }
        if (o.unused?.(c.id)) { el.classList.add("unused"); name.append(" (unused)"); row.title = "an oscillator is wired to this block: this setting does nothing"; }
        row.append(name, val); el.appendChild(row);
        let input: HTMLInputElement | HTMLSelectElement;
        const current = o.value(c.id);
        const change = (v: Value) => o.change(c, v);
        if (c.type === "enum") {
            input = document.createElement("select");
            for (const x of c.options!) input.add(new Option(String(x), String(x)));
            const select = input;
            input.value = String(current); input.onchange = () => change(select.value);
            val.remove();
        } else if (c.type === "bool") {
            const box = input = document.createElement("input"); box.type = "checkbox"; box.checked = !!current;
            box.onchange = () => change(box.checked);
            val.remove();
        } else {
            const field = input = document.createElement("input"); field.type = c.min !== undefined && c.max !== undefined ? "range" : "number";
            if (c.min !== undefined) field.min = String(c.min);
            if (c.max !== undefined) field.max = String(c.max);
            field.step = String(c.step ?? (c.type === "int" ? 1 : "any")); field.value = String(current);
            const show = (v: number) => { val.textContent = `${fmt(v)} ${c.unit || ""}`; };
            if (field.type === "range") {
                // the value is a button: it opens a field to type a number into
                const button = element("button", "", "val");
                button.type = "button"; button.id = `v-${c.id}`; button.title = "type a value"; button.disabled = off;
                button.onclick = () => typeValue(c, button, Number(o.value(c.id)), (v) => { field.value = String(v); show(v); change(v); });
                val.replaceWith(button); val = button;
            }
            field.oninput = () => show(+field.value);
            field.onchange = () => change(c.type === "int" ? Math.round(+field.value) : +field.value);
            show(Number(current));               // a typed value may lie between the slider's steps
        }
        input.id = `c-${c.id}`; input.disabled = off;
        el.appendChild(input);
        if (o.instructor) {
            const t = tick("locked for students", locked, on => o.lockChange(c.id, on), `lock-${c.id}`);
            (t.firstChild as HTMLInputElement).disabled = !!o.wholeLocked;              // the whole block's lock covers it
            el.appendChild(t);
        }
        box.appendChild(el);
    }
}

/** swaps a slider's value for a number field: Enter or leaving it sets the value, Esc keeps the old one */
export function typeValue(c: Control, button: HTMLElement, current: number, apply: (v: number) => void) {
    const wrap = element("span", "", "typed"), field = document.createElement("input");
    field.type = "number"; field.min = String(c.min); field.max = String(c.max);
    // what the up and down arrows add: the slider's step, or else about a hundredth of the range (not the default 1)
    field.step = String(c.step ?? (c.type === "int" ? 1 : 10 ** Math.floor(Math.log10((c.max! - c.min!) / 50))));
    field.value = String(current); field.id = `t-${c.id}`;
    field.setAttribute("aria-label", `${c.label}, ${c.min} to ${c.max} ${c.unit || ""}`);
    field.title = `${c.min} to ${c.max}`;
    wrap.append(field, c.unit || "");
    let open = true;
    const close = (set: boolean, refocus: boolean) => {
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
