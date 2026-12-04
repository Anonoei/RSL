// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Settings as text, for a page address. The pages say which controls exist; nothing here knows a particular model. */

export type Value = string | number | boolean;
export type Values = Record<string, Value>;
/** a setting a page offers */
export interface Control {
    id: string;
    type: "number" | "int" | "bool" | "enum";
    label?: string;
    min?: number | undefined;
    max?: number | undefined;
    step?: number | undefined;
    unit?: string | undefined;
    options?: readonly (string | number)[] | undefined;
}

/** the settings in `values` that differ from `base`, as "id:value,id:value" */
export function formatSettings(values: Values, base: Values) {
    return Object.keys(values).filter(id => values[id] !== base[id])
        .map(id => `${id}:${typeof values[id] === "boolean" ? +values[id] : values[id]}`).join(",");
}

/**
 * Reads such a text back as [id, value] pairs, leaving out anything a control would not accept.
 * `controls` maps an id to its spec ({type, min, max, options}).
 */
export function parseSettings(text: unknown, controls: Map<string, Control>): [string, Value][] {
    // a value may hold a comma ("rs 204,188"), so split only where the next setting's id begins
    return String(text).split(/,(?=[\w-]+(?:[.\w-]*):)/).flatMap((pair): [string, Value][] => {
        const at = pair.indexOf(":"), c = controls.get(pair.slice(0, at)), raw = pair.slice(at + 1);
        if (at < 0 || !c) return [];
        if (c.type === "bool") return raw === "1" || raw === "0" ? [[c.id, raw === "1"]] : [];
        if (c.type === "enum") { const o = c.options!.find(o => String(o) === raw); return o === undefined ? [] : [[c.id, o]]; }
        const v = Number(raw);
        return raw !== "" && Number.isFinite(v) && !(v < c.min!) && !(v > c.max!) ? [[c.id, c.type === "int" ? Math.round(v) : v]] : [];
    });
}

/**
 * A typed value for a numeric control: kept within its range and, for a whole number, on its steps (an equalizer
 * has an odd number of taps). Null if the text is not a number.
 */
export function fitValue(control: Pick<Control, "type" | "min" | "max" | "step">, text: unknown): number | null {
    let v = String(text).trim() === "" ? NaN : Number(text);
    if (!Number.isFinite(v)) return null;
    const { min = -Infinity, max = Infinity } = control;
    v = Math.max(min, Math.min(max, v));
    if (control.type === "int") {
        const step = control.step ?? 1, from = Number.isFinite(min) ? min : 0;
        v = from + Math.round((v - from) / step) * step;
        if (v > max) v -= step;
    }
    return v;
}

/** reads "id,id", leaving out any id not in `known` (a Set) */
export function parseIds(text: unknown, known: { has(id: string): boolean }) {
    return [...new Set(String(text).split(","))].filter(id => known.has(id));
}

/** a query as text; ":" and "," may stand as they are, and are easier to read that way */
export const queryText = (q: URLSearchParams | string) => String(q).replace(/%3A/g, ":").replace(/%2C/g, ",");

/** puts a query (and the present fragment) into the address; some sandboxes do not allow it, and the page works without */
export function writeAddress(q: URLSearchParams | string, hash = location.hash) {
    try { window.history.replaceState(null, "", `?${queryText(q)}${hash}`); } catch { /* not written */ }
}
