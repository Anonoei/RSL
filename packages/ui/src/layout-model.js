// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The layout of a page as plain data, and the operations on it. No DOM here, so it can be tested in Node.
 *
 * {v: 1, sidebar: {collapsed, width}, zones: {aside: [Row], content: [Row]}, hidden: [id], max: id | null}
 * Row   = {h: px | null (as tall as its contents), groups: [Group]}   a row of groups side by side
 * Group = {w: share of the row's width, tabs: [id], active: id, c?: true (folded)}   widgets that share one panel
 */
const clone = (x) => JSON.parse(JSON.stringify(x));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const ZONES = ["aside", "content"];
export const SIDEBAR = { min: 200, max: 700, normal: 320 };

export const blank = () => ({ v: 1, sidebar: { collapsed: false, width: SIDEBAR.normal }, zones: { aside: [], content: [] }, hidden: [], max: null });

/**
 * Makes any object a valid layout for these widgets ([{id, zone}]): unknown and repeated ids go, empty groups and rows
 * go, and widgets that the layout does not mention are added to the end of their zone (unless hidden).
 */
export function normalize(input, widgets) {
    const known = new Map(widgets.map(w => [w.id, w])), src = input && typeof input === "object" ? input : {};
    const s = blank(), seen = new Set();
    s.sidebar.collapsed = !!src.sidebar?.collapsed;
    const width = Number(src.sidebar?.width);
    s.sidebar.width = Number.isFinite(width) ? clamp(Math.round(width), SIDEBAR.min, SIDEBAR.max) : SIDEBAR.normal;
    const hidden = new Set((Array.isArray(src.hidden) ? src.hidden : []).filter(id => known.has(id)));
    for (const zone of ZONES) {
        for (const row of Array.isArray(src.zones?.[zone]) ? src.zones[zone] : []) {
            const groups = [];
            for (const g of Array.isArray(row?.groups) ? row.groups : []) {
                const tabs = [];
                for (const id of Array.isArray(g?.tabs) ? g.tabs : []) if (known.has(id) && !hidden.has(id) && !seen.has(id)) { seen.add(id); tabs.push(id); }
                if (!tabs.length) continue;
                groups.push({ w: Number(g.w) > 0 ? Number(g.w) : 1, tabs, active: tabs.includes(g.active) ? g.active : tabs[0], ...(g.c ? { c: true } : {}) });
            }
            if (groups.length) s.zones[zone].push({ h: Number(row.h) > 0 ? Math.round(Number(row.h)) : null, groups });
        }
    }
    for (const w of widgets) if (!seen.has(w.id) && !hidden.has(w.id)) { seen.add(w.id); s.zones[w.zone].push(single(w.id)); }
    s.hidden = [...hidden];
    s.max = known.has(src.max) && seen.has(src.max) ? src.max : null;
    return s;
}
const single = (id) => ({ h: null, groups: [{ w: 1, tabs: [id], active: id }] });

/** where a widget is: {zone, row, group, index} (the objects themselves, and its place among the tabs), or null */
export function find(s, id) {
    for (const zone of ZONES) for (const row of s.zones[zone]) for (const group of row.groups) {
        const index = group.tabs.indexOf(id);
        if (index >= 0) return { zone, row, group, index };
    }
    return null;
}

function take(s, id) {
    const at = find(s, id);
    if (!at) return null;
    at.group.tabs.splice(at.index, 1);
    if (!at.group.tabs.length) {
        at.row.groups.splice(at.row.groups.indexOf(at.group), 1);
        if (!at.row.groups.length) s.zones[at.zone].splice(s.zones[at.zone].indexOf(at.row), 1);
    } else if (at.group.active === id) at.group.active = at.group.tabs[Math.min(at.index, at.group.tabs.length - 1)];
    return at;
}

/**
 * Moves a widget. target: {anchor: id of a widget in the group aimed at, edge: "center" (join its tabs, `before` puts it
 * ahead of that tab) | "left" | "right" (a new group beside it) | "top" | "bottom" (a new row)} or
 * {zone, edge: "start" | "end"} (a new row at the start or end of a zone). Returns a new layout.
 */
export function move(state, id, target) {
    const s = clone(state), here = find(s, id);
    if (!here) return s;
    let anchor = null;
    if (target.anchor) {
        anchor = find(s, target.anchor);
        if (!anchor) return s;
        // dropping a lone widget beside, above or below itself changes nothing
        if (anchor.group === here.group && here.group.tabs.length === 1 && target.edge !== "center" && !target.own) return s;
        if (anchor.group === here.group && target.edge === "center" && !target.before) return s;
    }
    take(s, id);
    if (!anchor) {
        const rows = s.zones[target.zone];
        if (target.edge === "start") rows.unshift(single(id)); else rows.push(single(id));
        if (s.max === id) s.max = null;
        return s;
    }
    const { zone, row, group } = anchor, rows = s.zones[zone];
    switch (target.edge) {
        case "center": {
            const at = target.before ? group.tabs.indexOf(target.before) : -1;
            group.tabs.splice(at < 0 ? group.tabs.length : at, 0, id);
            group.active = id;
            break;
        }
        case "left": case "right": {
            const half = group.w / 2, i = row.groups.indexOf(group) + (target.edge === "right" ? 1 : 0);
            group.w = half;
            row.groups.splice(i, 0, { w: half, tabs: [id], active: id });
            break;
        }
        default: rows.splice(rows.indexOf(row) + (target.edge === "bottom" ? 1 : 0), 0, single(id));
    }
    return s;
}

export function hide(state, id) {
    const s = clone(state);
    take(s, id);
    if (!s.hidden.includes(id)) s.hidden.push(id);
    if (s.max === id) s.max = null;
    return s;
}
export function show(state, id, widgets) {
    const s = clone(state), w = widgets.find(x => x.id === id);
    if (!w) return s;
    s.hidden = s.hidden.filter(x => x !== id);
    if (!find(s, id)) s.zones[w.zone].push(single(id));
    return s;
}

export function activate(state, id) { const s = clone(state), at = find(s, id); if (at) at.group.active = id; return s; }
export function fold(state, id, on) { const s = clone(state), at = find(s, id); if (at) { if (on) at.group.c = true; else delete at.group.c; } return s; }
export function maximize(state, id) { const s = clone(state); s.max = id && find(s, id) ? id : null; return s; }
export function sidebar(state, patch) {
    const s = clone(state);
    if ("collapsed" in patch) s.sidebar.collapsed = !!patch.collapsed;
    if ("width" in patch) s.sidebar.width = clamp(Math.round(patch.width), SIDEBAR.min, SIDEBAR.max);
    return s;
}
/** the height (px) of the row that has this widget; null lets it follow its contents */
export function setHeight(state, id, h) { const s = clone(state), at = find(s, id); if (at) at.row.h = h === null ? null : Math.max(60, Math.round(h)); return s; }
/** the shares of the widths of the groups in a row, left to right, given as pixel widths or any weights */
export function setWeights(state, id, weights) {
    const s = clone(state), at = find(s, id);
    if (at && weights.length === at.row.groups.length) at.row.groups.forEach((g, i) => { g.w = Math.max(1e-3, weights[i]); });
    return s;
}

/** the neighbours that the menu actions need: the widget above and below, by row */
export function neighbours(state, id) {
    const at = find(state, id);
    if (!at) return {};
    const rows = state.zones[at.zone], i = rows.indexOf(at.row);
    return { above: rows[i - 1]?.groups[0]?.tabs[0] ?? null, below: rows[i + 1]?.groups[0]?.tabs[0] ?? null, left: at.row.groups[at.row.groups.indexOf(at.group) - 1]?.tabs[0] ?? null };
}

// ------------------------------------------------------------------ as text (for an address)
const b64 = (text) => btoa(unescape(encodeURIComponent(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (text) => decodeURIComponent(escape(atob(text.replace(/-/g, "+").replace(/_/g, "/"))));
/** the layout without what is the same as the default: short keys, no empty values */
function pack(s) {
    const out = { v: 1 };
    if (s.sidebar.collapsed || s.sidebar.width !== SIDEBAR.normal) out.s = [s.sidebar.collapsed ? 1 : 0, s.sidebar.width];
    for (const zone of ZONES) out[zone[0]] = s.zones[zone].map(r => ({ ...(r.h ? { h: r.h } : {}), g: r.groups.map(g => ({ ...(g.w !== 1 ? { w: +g.w.toFixed(3) } : {}), t: g.tabs.length > 1 || g.active !== g.tabs[0] ? [g.tabs, g.active] : g.tabs[0], ...(g.c ? { c: 1 } : {}) })) }));
    if (s.hidden.length) out.x = s.hidden;
    if (s.max) out.m = s.max;
    return out;
}
function unpack(o) {
    const zones = {};
    for (const zone of ZONES) zones[zone] = (Array.isArray(o[zone[0]]) ? o[zone[0]] : []).map(r => ({ h: r.h ?? null, groups: (r.g ?? []).map(g => {
        const tabs = Array.isArray(g.t) && Array.isArray(g.t[0]) ? g.t[0] : [Array.isArray(g.t) ? g.t[0] : g.t];
        return { w: g.w ?? 1, tabs, active: Array.isArray(g.t) && Array.isArray(g.t[0]) ? g.t[1] : tabs[0], ...(g.c ? { c: true } : {}) };
    }) }));
    return { sidebar: { collapsed: !!o.s?.[0], width: o.s?.[1] ?? SIDEBAR.normal }, zones, hidden: o.x ?? [], max: o.m ?? null };
}
export const encode = (state) => b64(JSON.stringify(pack(state)));
/** a layout from text, made valid for these widgets; null if the text is not one */
export function decode(text, widgets) {
    try {
        const o = JSON.parse(unb64(String(text)));
        return o && o.v === 1 ? normalize(unpack(o), widgets) : null;
    } catch { return null; }
}
