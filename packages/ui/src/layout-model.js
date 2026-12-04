// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// @ts-check
/* The layout of a page as plain data, and the operations on it. No DOM here, so it can be tested in Node.
 *
 * {v: 1, sidebar: {collapsed, width}, zones: {aside: [Row], content: [Row]}, hidden: [id], max: id | null}
 * Row   = {h: px | null (as tall as its contents), groups: [Group | Stack]}   cells side by side
 * Group = {w: share of the row's width, tabs: [id], active: id, c?: true (folded)}   widgets that share one panel
 * Stack = {w, rows: [Row]}   a column split into rows, whose cells can be split again, to any depth
 */
const clone = (x) => JSON.parse(JSON.stringify(x));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const ZONES = ["aside", "content"];
export const SIDEBAR = { min: 200, max: 700, normal: 320 };
/** how deep splits may nest (a bound for layouts that come from an address) */
const DEPTH = 8;

export const blank = () => ({ v: 1, sidebar: { collapsed: false, width: SIDEBAR.normal }, zones: { aside: [], content: [] }, hidden: [], max: null });

/**
 * Makes any object a valid layout for these widgets ([{id, zone}]): unknown and repeated ids go, empty groups, rows and
 * stacks go, a split with only one part is merged into what holds it, and widgets that the layout does not mention are
 * added to the end of their zone (unless hidden).
 */
export function normalize(input, widgets) {
    const known = new Map(widgets.map(w => [w.id, w])), src = input && typeof input === "object" ? input : {};
    const s = blank(), seen = new Set();
    s.sidebar.collapsed = !!src.sidebar?.collapsed;
    const width = Number(src.sidebar?.width);
    s.sidebar.width = Number.isFinite(width) ? clamp(Math.round(width), SIDEBAR.min, SIDEBAR.max) : SIDEBAR.normal;
    const hidden = new Set((Array.isArray(src.hidden) ? src.hidden : []).filter(id => known.has(id)));
    const weight = (x) => (Number(x) > 0 ? Number(x) : 1);
    const readRows = (list, depth) => {
        const rows = [];
        for (const row of Array.isArray(list) ? list : []) {
            const cells = [];
            for (const c of Array.isArray(row?.groups) ? row.groups : []) {
                if (Array.isArray(c?.rows)) {
                    const inner = depth < DEPTH ? readRows(c.rows, depth + 1) : [];
                    if (inner.length > 1) cells.push({ w: weight(c.w), rows: inner });
                    else if (inner.length) {      // a stack of one row: its cells take the stack's place and share its width
                        const total = inner[0].groups.reduce((a, g) => a + g.w, 0);
                        for (const g of inner[0].groups) cells.push({ ...g, w: weight(c.w) * g.w / total });
                    }
                    continue;
                }
                const tabs = [];
                for (const id of Array.isArray(c?.tabs) ? c.tabs : []) if (known.has(id) && !hidden.has(id) && !seen.has(id)) { seen.add(id); tabs.push(id); }
                if (tabs.length) cells.push({ w: weight(c.w), tabs, active: tabs.includes(c.active) ? c.active : tabs[0], ...(c.c ? { c: true } : {}) });
            }
            if (cells.length === 1 && cells[0].rows) rows.push(...cells[0].rows);   // a stack that has a row to itself
            else if (cells.length) rows.push({ h: Number(row.h) > 0 ? Math.round(Number(row.h)) : null, groups: cells });
        }
        return rows;
    };
    for (const zone of ZONES) s.zones[zone] = readRows(src.zones?.[zone], 0);
    for (const w of widgets) if (!seen.has(w.id) && !hidden.has(w.id)) { seen.add(w.id); s.zones[w.zone].push(single(w.id)); }
    s.hidden = [...hidden];
    s.max = known.has(src.max) && seen.has(src.max) ? src.max : null;
    return s;
}
const single = (id) => ({ h: null, groups: [{ w: 1, tabs: [id], active: id }] });

/**
 * Where a widget is, or null: {zone, rows (the list that holds its row), row, group, index (its place among the tabs),
 * path: [{rows, row, cell}] from the zone down to its group} (the objects themselves).
 */
export function find(s, id) {
    const search = (rows, path) => {
        for (const row of rows) for (const cell of row.groups) {
            const here = [...path, { rows, row, cell }];
            if (cell.rows) { const at = search(cell.rows, here); if (at) return at; continue; }
            const index = cell.tabs.indexOf(id);
            if (index >= 0) return { rows, row, group: cell, index, path: here };
        }
        return null;
    };
    for (const zone of ZONES) { const at = search(s.zones[zone], []); if (at) return { zone, ...at }; }
    return null;
}
/** the first widget (the one at the top left) of a row or a cell, which names it */
export const lead = (x) => (x.tabs ? x.tabs[0] : lead(x.rows ? x.rows[0] : x.groups[0]));

/** takes a tab out of a group; the group may be left empty, for tidy() to remove */
function remove(group, id) {
    const index = group.tabs.indexOf(id);
    group.tabs.splice(index, 1);
    if (group.active === id) group.active = group.tabs[Math.min(index, group.tabs.length - 1)];
}
/** removes what a change left empty or with only one part */
const tidy = (s) => normalize(s, ZONES.flatMap(zone => idsIn(s.zones[zone]).map(id => ({ id, zone })))
    .concat(s.hidden.map(id => ({ id, zone: "content" }))));
const idsIn = (rows) => rows.flatMap(r => r.groups.flatMap(c => (c.rows ? idsIn(c.rows) : c.tabs)));

/**
 * Moves a widget. target: {anchor: id of a widget in the group aimed at, edge: "center" (join its tabs, `before` puts it
 * ahead of that tab) | "left" | "right" (a new group beside it) | "top" | "bottom" (a new group above or below it, which
 * splits its column if it has neighbors at its sides)}, or with `depth`, edge "top" | "bottom": a new row, as wide as
 * the row that holds the anchor at that depth (0 is the zone's own rows), or {zone, edge: "start" | "end"} (a new row at
 * the start or end of a zone). Returns a new layout.
 */
export function move(state, id, target) {
    const s = clone(state), here = find(s, id);
    if (!here) return s;
    if (!target.anchor) {
        remove(here.group, id);
        s.zones[target.zone][target.edge === "start" ? "unshift" : "push"](single(id));
        if (s.max === id) s.max = null;
        return tidy(s);
    }
    const anchor = find(s, target.anchor);
    if (!anchor) return s;
    const alone = here.group.tabs.length === 1, same = anchor.group === here.group;
    const gap = target.depth === undefined ? null : anchor.path[Math.min(target.depth, anchor.path.length - 1)];
    const beside = target.edge === "left" || target.edge === "right", after = target.edge === "right" || target.edge === "bottom";
    // changes nothing: a lone widget dropped on its own group or row, or a widget on the middle of its own group
    if (gap ? alone && gap.row === here.row && gap.row.groups.length === 1 : same && (target.edge === "center" ? !target.before : alone)) return s;
    remove(here.group, id);
    const group = anchor.group, row = anchor.row;
    if (gap) gap.rows.splice(gap.rows.indexOf(gap.row) + (after ? 1 : 0), 0, single(id));
    else if (target.edge === "center") {
        const at = target.before ? group.tabs.indexOf(target.before) : -1;
        group.tabs.splice(at < 0 ? group.tabs.length : at, 0, id);
        group.active = id;
    } else if (beside) {
        group.w /= 2;
        row.groups.splice(row.groups.indexOf(group) + (after ? 1 : 0), 0, { w: group.w, tabs: [id], active: id });
    } else if (row.groups.every(c => c === group || (c.tabs && !c.tabs.length))) {
        anchor.rows.splice(anchor.rows.indexOf(row) + (after ? 1 : 0), 0, single(id));
    } else {
        const rows = [{ h: null, groups: [{ ...group, w: 1 }] }];
        rows[after ? "push" : "unshift"](single(id));
        row.groups.splice(row.groups.indexOf(group), 1, { w: group.w, rows });
    }
    return tidy(s);
}

export function hide(state, id) {
    const s = clone(state), at = find(s, id);
    if (at) remove(at.group, id);
    if (!s.hidden.includes(id)) s.hidden.push(id);
    if (s.max === id) s.max = null;
    return tidy(s);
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
/** the height (px) of the row that holds this widget at a depth (0 is the zone's own rows); null follows its contents */
export function setHeight(state, id, h, depth = 0) {
    const s = clone(state), step = find(s, id)?.path[depth];
    if (step) step.row.h = h === null ? null : Math.max(60, Math.round(h));
    return s;
}
/** the shares of the widths of the cells in that row, left to right, given as pixel widths or any weights */
export function setWeights(state, id, weights, depth = 0) {
    const s = clone(state), row = find(s, id)?.path[depth]?.row;
    if (row && weights.length === row.groups.length) row.groups.forEach((g, i) => { g.w = Math.max(1e-3, weights[i]); });
    return s;
}

/** the neighbors that the menu actions need: the widgets above and below (by row) and the one to the left */
export function neighbors(state, id) {
    const at = find(state, id);
    if (!at) return {};
    const out = { above: null, below: null, left: null };
    for (const { rows, row, cell } of [...at.path].reverse()) {      // the nearest one, working outwards
        const i = rows.indexOf(row), k = row.groups.indexOf(cell);
        if (rows[i - 1]) out.above ??= lead(rows[i - 1]);
        if (rows[i + 1]) out.below ??= lead(rows[i + 1]);
        if (row.groups[k - 1]) out.left ??= lead(row.groups[k - 1]);
    }
    return out;
}

// ------------------------------------------------------------------ as text (for an address)
const b64 = (text) => btoa(unescape(encodeURIComponent(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (text) => decodeURIComponent(escape(atob(text.replace(/-/g, "+").replace(/_/g, "/"))));
/** the layout without what is the same as the default: short keys, no empty values */
function pack(s) {
    const out = { v: 1 };
    if (s.sidebar.collapsed || s.sidebar.width !== SIDEBAR.normal) out.s = [s.sidebar.collapsed ? 1 : 0, s.sidebar.width];
    const cell = (g) => ({ ...(g.w !== 1 ? { w: +g.w.toFixed(3) } : {}), ...(g.rows ? { r: rows(g.rows) }
        : { t: g.tabs.length > 1 || g.active !== g.tabs[0] ? [g.tabs, g.active] : g.tabs[0], ...(g.c ? { c: 1 } : {}) }) });
    const rows = (list) => list.map(r => ({ ...(r.h ? { h: r.h } : {}), g: r.groups.map(cell) }));
    for (const zone of ZONES) out[zone[0]] = rows(s.zones[zone]);
    if (s.hidden.length) out.x = s.hidden;
    if (s.max) out.m = s.max;
    return out;
}
function unpack(o) {
    const cell = (g) => {
        if (g.r) return { w: g.w ?? 1, rows: rows(g.r) };
        const tabs = Array.isArray(g.t) && Array.isArray(g.t[0]) ? g.t[0] : [Array.isArray(g.t) ? g.t[0] : g.t];
        return { w: g.w ?? 1, tabs, active: Array.isArray(g.t) && Array.isArray(g.t[0]) ? g.t[1] : tabs[0], ...(g.c ? { c: true } : {}) };
    };
    const rows = (list) => (Array.isArray(list) ? list : []).map(r => ({ h: r.h ?? null, groups: (r.g ?? []).map(cell) }));
    const zones = {};
    for (const zone of ZONES) zones[zone] = rows(o[zone[0]]);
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
