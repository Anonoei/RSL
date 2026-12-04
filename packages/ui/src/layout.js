// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The layout manager: puts a page's widgets into a sidebar and a main area, as tabbed groups in rows and columns that
 * split to any depth, with draggable dividers, a collapsible sidebar, maximize, hide and presets. The data and its operations are in layout-model.js. */
import * as M from "./layout-model.js";
import { openMenu } from "./menu.js";

const el = (tag, className = "", text = "") => { const e = document.createElement(tag); if (className) e.className = className; if (text) e.textContent = text; return e; };
const STEP = 16;

/**
 * A wheel turn scrolls the nearest region under the pointer that can scroll that way. When it is at its end the turn goes
 * nowhere (it does not move the region around it, or the page), so a long list in a sidebar cannot drag the sidebar along.
 */
let guarded = false;
function guardWheel() {
    if (guarded) return;
    guarded = true;
    document.addEventListener("wheel", (e) => {
        if (e.defaultPrevented || e.ctrlKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        for (let n = e.target instanceof Element ? e.target : null; n && n !== document.documentElement; n = n.parentElement) {
            if (n.scrollHeight <= n.clientHeight + 1) continue;
            const overflow = getComputedStyle(n).overflowY;
            if (overflow !== "auto" && overflow !== "scroll") continue;
            const room = e.deltaY < 0 ? n.scrollTop : n.scrollHeight - n.clientHeight - n.scrollTop;
            if (room < 1) e.preventDefault();                 // at its end: stay there
            return;
        }
    }, { passive: false });
}

/**
 * o: {page (the key it is remembered under), main, aside, content (the page's elements), widgets: [{id, title, el, zone,
 *     fill?: selector of a canvas that follows the height it is given}], defaults (a layout), presets: {name: layout},
 *     redraw(), initial (a layout from an address or a scenario, used instead of the remembered one), instructor}
 * Returns {setProfile(profile), get(), set(layout), reset(), toggleSidebar(), maximize(id|null), mountMenu(button), shared, encode(), ids}.
 */
export function layout(o) {
    guardWheel();
    const all = o.widgets, byId = new Map(all.map(w => [w.id, w])), zones = { aside: o.aside, content: o.content };
    const off = new Set();
    /** the widgets the profile in force leaves out */
    let excluded = new Set(), presets = o.presets ?? {};
    /** the widgets that the page offers at the moment (a palette is of no use when nothing can be added) */
    let widgets = all;
    const pageKey = `rsl-layout:${o.page}`;
    let key = pageKey, profile = null;
    const store = el("div"), split = el("div", "sidesplit");
    store.hidden = true; store.id = "widget-store"; document.body.appendChild(store);
    let defaults = M.normalize(o.defaults, widgets);
    let state = null, shared = false, queued = 0, focusKey = null;
    o.aside.classList.add("zone"); o.content.classList.add("zone");

    // the sidebar's divider: it drags, it has arrow keys, and a button that folds the sidebar away
    split.setAttribute("role", "separator"); split.setAttribute("aria-orientation", "vertical"); split.tabIndex = 0; split.setAttribute("aria-label", "Sidebar width");
    const toggle = el("button", "sidetoggle"); toggle.type = "button"; split.appendChild(toggle);
    o.main.insertBefore(split, o.content);

    // widgets whose canvas follows the height of its panel
    for (const w of all) for (const sel of [].concat(w.fill ?? [])) {
        const c = w.el.querySelector(sel);
        if (!c) continue;
        const box = el("div", "fillbox"), h = parseFloat(getComputedStyle(c).height);
        box.style.setProperty("--fh", `${h > 20 ? h : 240}px`);
        c.replaceWith(box); box.appendChild(c); w.el.classList.add("fillwidget");
    }
    for (const w of all) store.appendChild(w.el);

    const loadSaved = () => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
    const save = () => { try { localStorage.setItem(key, JSON.stringify({ ...state, max: null })); } catch { /* not remembered */ } };
    const redraw = () => { queued ||= requestAnimationFrame(() => { queued = 0; o.redraw?.(); }); };
    /** byHand: changed by hand (as opposed to the page's first layout), which also puts it in the address's place */
    function commit(next, byHand) {
        state = M.normalize(next, widgets);
        render();
        if (byHand) save();
        document.dispatchEvent(new CustomEvent("rsl-layout", { detail: { state, byHand } }));
    }
    const set = (next) => commit(next, true);
    const apply = (fn) => commit(fn(state), true);

    // ------------------------------------------------------------------ drawing
    function render() {
        const focus = focusKey;
        o.main.style.setProperty("--aside-w", `${state.sidebar.width}px`);
        o.main.classList.toggle("side-off", state.sidebar.collapsed);
        o.main.classList.toggle("has-max", !!state.max);
        toggle.textContent = state.sidebar.collapsed ? "▶" : "◀";
        toggle.setAttribute("aria-label", state.sidebar.collapsed ? "Show the sidebar" : "Hide the sidebar");
        toggle.setAttribute("aria-expanded", !state.sidebar.collapsed);
        toggle.title = `${state.sidebar.collapsed ? "Show" : "Hide"} the sidebar (B)`;
        split.hidden = false;
        const placed = new Set();
        for (const zone of M.ZONES) {
            const nodes = [];
            state.zones[zone].forEach((row) => { nodes.push(rowEl(row, zone, placed, 0), hsplit(row, 0)); });
            zones[zone].replaceChildren(...nodes);
            zones[zone].classList.toggle("empty", !nodes.length);
        }
        for (const w of all) if (!placed.has(w.id)) store.appendChild(w.el);
        if (focus) document.querySelector(`[data-key="${focus}"]`)?.focus({ preventScroll: true });
        redraw();
    }

    /** depth: how many stacks are around it; sized: it is in a stack that has been given a height */
    function rowEl(row, zone, placed, depth, sized = false) {
        const r = el("div", "row"), total = row.groups.reduce((a, g) => a + g.w, 0);
        if (row.h) r.style.height = `${row.h}px`;
        r.classList.toggle("sized", !!row.h || sized);
        r.classList.toggle("fixed", !!row.h);
        r.classList.toggle("folded", row.groups.every(g => g.c));
        row.groups.forEach((g, i) => {
            if (i) r.appendChild(vsplit(row, i, depth));
            const cell = g.rows ? stackEl(g, zone, placed, depth + 1, !!row.h || sized) : groupEl(g, placed);
            cell.style.flex = `${g.w / total} 1 0`;   // shares that add up to 1, or the row would not be filled
            r.appendChild(cell);
        });
        return r;
    }

    /** a column of rows, in the place of a group */
    function stackEl(stack, zone, placed, depth, sized) {
        const s = el("div", "stack");
        stack.rows.forEach((row, i) => {
            if (i) s.appendChild(hsplit(stack.rows[i - 1], depth, row));
            s.appendChild(rowEl(row, zone, placed, depth, sized));
        });
        return s;
    }

    function groupEl(g, placed) {
        const sec = el("section", "group card"), head = el("div", "ghead"), tabs = el("div", "tabs"), body = el("div", "gbody");
        sec.dataset.anchor = g.tabs[0];
        sec.classList.toggle("folded", !!g.c); sec.classList.toggle("max", !!state.max && g.tabs.includes(state.max));
        tabs.setAttribute("role", "tablist"); tabs.classList.toggle("one", g.tabs.length === 1);
        for (const id of g.tabs) {
            const w = byId.get(id), t = el("button", "tab", w.title);
            t.type = "button"; t.draggable = true; t.dataset.id = id; t.dataset.key = `tab:${id}`;
            t.setAttribute("role", "tab"); t.setAttribute("aria-selected", id === g.active); t.tabIndex = id === g.active ? 0 : -1;
            t.title = g.tabs.length > 1 ? w.title : `${w.title}: drag to move`;
            t.onclick = () => { if (id !== g.active) { focusKey = `tab:${id}`; apply(s => M.activate(s, id)); focusKey = null; } };
            t.onkeydown = (e) => {
                const i = g.tabs.indexOf(id), d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (d && g.tabs.length > 1) { e.preventDefault(); e.stopPropagation(); const n = g.tabs[(i + d + g.tabs.length) % g.tabs.length]; focusKey = `tab:${n}`; apply(s => M.activate(s, n)); focusKey = null; }
            };
            dragSource(t, id);
            tabs.appendChild(t);
            w.el.hidden = id !== g.active;
            body.appendChild(w.el); placed.add(id);
        }
        const active = g.active, buttons = el("span", "gbtns");
        const b = (text, label, run, k) => { const x = el("button", "", text); x.type = "button"; x.title = label; x.setAttribute("aria-label", label); x.dataset.key = `${k}:${g.tabs[0]}`; x.onclick = run; return x; };
        const maxed = state.max === active;
        buttons.append(
            b(g.c ? "▸" : "▾", g.c ? "Unfold" : "Fold", () => { focusKey = `fold:${g.tabs[0]}`; apply(s => M.fold(s, active, !g.c)); focusKey = null; }, "fold"),
            b(maxed ? "⤡" : "⤢", maxed ? "Restore" : "Maximize", () => api.maximize(maxed ? null : active), "max"),
            b("⋯", "Widget menu", (e) => widgetMenu(active, e.currentTarget), "menu"));
        head.append(tabs, buttons);
        // the whole title bar drags the widget in front, not only its tab
        head.draggable = true;
        dragSource(head, active);
        sec.append(head, body);
        dropTarget(sec, (e) => aim(sec, head, e));
        return sec;
    }

    // ------------------------------------------------------------------ menus
    function widgetMenu(id, anchor) {
        const at = M.find(state, id), n = M.neighbors(state, id), side = at.zone === "aside";
        openMenu(anchor, [
            { label: state.max === id ? "Restore" : "Maximize", run: () => api.maximize(state.max === id ? null : id) },
            { label: "Hide", run: () => apply(s => M.hide(s, id)) },
            "-",
            { label: "Move up", disabled: !n.above, run: () => apply(s => M.move(s, id, { anchor: n.above, edge: "top" })) },
            { label: "Move down", disabled: !n.below, run: () => apply(s => M.move(s, id, { anchor: n.below, edge: "bottom" })) },
            { label: "Put beside the one before it", disabled: !(n.above), run: () => apply(s => M.move(s, id, { anchor: n.above, edge: "right" })) },
            { label: "Put below the one to its left", disabled: !n.left, run: () => apply(s => M.move(s, id, { anchor: n.left, edge: "bottom" })) },
            { label: "Share a panel with the one before it", disabled: !(n.left || n.above), run: () => apply(s => M.move(s, id, { anchor: n.left ?? n.above, edge: "center" })) },
            { label: "Give it a row of its own", disabled: at.group.tabs.length < 2 && at.path.length < 2 && at.row.groups.length < 2, run: () => apply(s => M.move(s, id, { anchor: id, edge: "bottom", depth: 0 })) },
            { label: side ? "Move to the main area" : "Move to the sidebar", run: () => apply(s => M.move(s, id, { zone: side ? "content" : "aside", edge: "end" })) },
        ]);
    }

    /** the page's Layout menu */
    function mountMenu(button) {
        button.setAttribute("aria-haspopup", "menu");
        button.onclick = () => {
            const items = [
                { label: state.sidebar.collapsed ? "Show the sidebar" : "Hide the sidebar", run: () => api.toggleSidebar() },
                "-", ...widgets.map(w => ({ label: w.title, checked: !state.hidden.includes(w.id), run: () => apply(s => (s.hidden.includes(w.id) ? M.show(s, w.id, widgets) : M.hide(s, w.id))) })),
                "-", ...Object.keys(presets).map(name => ({ label: name, run: () => set(presets[name]) })),
                { label: "Reset layout", run: () => api.reset() },
            ];
            if (o.instructor) items.push("-", { label: "Include this layout in the student link", checked: shared, run: () => { shared = !shared; document.dispatchEvent(new CustomEvent("rsl-layout-share", { detail: shared })); } });
            openMenu(button, items);
        };
    }

    // ------------------------------------------------------------------ dragging a widget by its tab
    let dragging = null, drop = null;
    function dragSource(tab, id) {
        tab.ondragstart = (e) => { e.stopPropagation(); dragging = id; e.dataTransfer.setData("text/plain", id); e.dataTransfer.effectAllowed = "move"; o.main.classList.add("dragging"); };
        tab.ondragend = () => { dragging = null; clearDrop(); o.main.classList.remove("dragging"); };
    }
    function clearDrop() { drop?.remove(); drop = null; }
    /** the part of a group under the pointer: the title bar and the middle join the tabs, the nearest edge splits it */
    function aim(group, head, e) {
        const r = group.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height, anchor = group.dataset.anchor;
        if (head.contains(e.target) || e.clientY < head.getBoundingClientRect().bottom) {
            const tab = e.target.closest?.(".tab");
            return { anchor, edge: "center", before: tab && tab.dataset.id !== dragging ? tab.dataset.id : undefined, box: [0, 0, 1, 1] };
        }
        const [near, edge] = [[x, "left"], [1 - x, "right"], [y, "top"], [1 - y, "bottom"]].sort((a, b) => a[0] - b[0])[0];
        if (near > 0.3) return { anchor, edge: "center", box: [0, 0, 1, 1] };
        return { anchor, edge, box: { left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5] }[edge] };
    }
    /** makes `node` take drops: `target(e)` gives where the widget would go (with `box`, the part of the node to mark), or null */
    function dropTarget(node, target) {
        node.ondragover = (e) => {
            const t = dragging && target(e);
            if (!t) return;
            e.preventDefault(); e.stopPropagation();
            drop ||= el("div", "drop");
            if (drop.parentNode !== node) node.appendChild(drop);
            const [x, y, w, h] = t.box;
            Object.assign(drop.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
        };
        node.ondragleave = (e) => { if (!node.contains(e.relatedTarget)) clearDrop(); };
        node.ondrop = (e) => {
            const t = dragging && target(e);
            if (!t) return;
            e.preventDefault(); e.stopPropagation();
            const { box, ...where } = t, id = dragging;
            clearDrop(); dragging = null; o.main.classList.remove("dragging");
            apply(s => M.move(s, id, where));
        };
    }
    // an empty part of a zone: the widget becomes a row at its start (above the first row) or at its end
    for (const zone of M.ZONES) {
        const z = zones[zone];
        z.ondragover = (e) => { if (dragging && e.target === z) e.preventDefault(); };
        z.ondrop = (e) => {
            if (!dragging || e.target !== z) return;
            e.preventDefault();
            const id = dragging, first = z.firstElementChild, edge = first && e.clientY < first.getBoundingClientRect().top ? "start" : "end";
            dragging = null; o.main.classList.remove("dragging");
            apply(s => M.move(s, id, { zone, edge }));
        };
    }

    // ------------------------------------------------------------------ dividers
    /** makes `bar` a divider: `start()` is called when a drag begins and returns `move(dx, dy)`, which returns `done()` */
    function divider(bar, orientation, label, key, drag, keys) {
        bar.className += ` ${orientation === "vertical" ? "vsplit" : "hsplit"}`;
        bar.tabIndex = 0; bar.dataset.key = key;
        bar.setAttribute("role", "separator"); bar.setAttribute("aria-orientation", orientation); bar.setAttribute("aria-label", label);
        bar.onpointerdown = (e) => {
            if (e.button || e.target.closest("button")) return;
            e.preventDefault(); bar.setPointerCapture(e.pointerId); bar.classList.add("active");
            const x0 = e.clientX, y0 = e.clientY, move = drag.start();
            bar.onpointermove = (ev) => { move(ev.clientX - x0, ev.clientY - y0); redraw(); };
            bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = bar.onpointerup = bar.onpointercancel = null; bar.classList.remove("active"); move.done?.(); };
        };
        bar.ondblclick = () => drag.reset?.();
        bar.onkeydown = (e) => {
            const d = orientation === "vertical" ? { ArrowLeft: -STEP, ArrowRight: STEP }[e.key] : { ArrowUp: -STEP, ArrowDown: STEP }[e.key];
            if (d === undefined) return;
            e.preventDefault(); focusKey = key;
            const move = drag.start(); move(orientation === "vertical" ? d : 0, orientation === "vertical" ? 0 : d); move.done?.();
            focusKey = null;
        };
        return bar;
    }

    /** between two cells of a row: shifts width from one to the other */
    function vsplit(row, i, depth) {
        const anchor = M.lead(row), bar = el("div");
        return divider(bar, "vertical", "Width of the widgets beside it", `v:${M.lead(row.groups[i])}:${depth}`, {
            start() {
                const r = bar.parentElement, gs = [...r.querySelectorAll(":scope > .group, :scope > .stack")], px = gs.map(g => g.getBoundingClientRect().width);
                const move = (dx) => {
                    const total = px[i - 1] + px[i], a = Math.max(120, Math.min(total - 120, px[i - 1] + dx)), now = px.slice();
                    now[i - 1] = a; now[i] = total - a;
                    gs.forEach((g, k) => { g.style.flex = `${now[k]} 1 0`; });
                    move.now = now;
                };
                move.done = () => { if (move.now) apply(s => M.setWeights(s, anchor, move.now, depth)); };
                return move;
            },
            reset: () => apply(s => M.setWeights(s, anchor, row.groups.map(() => 1), depth)),
        });
    }

    /**
     * Below a row: its bottom edge, which sets its height; a widget dropped on it gets a row there. next: the row under it
     * in the same stack, which gives up or takes the height if it has one of its own.
     */
    function hsplit(row, depth, next) {
        const anchor = M.lead(row), bar = el("div");
        dropTarget(bar, () => ({ anchor, edge: "bottom", depth, box: [0, 0, 1, 1] }));
        return divider(bar, "horizontal", "Height of the widgets above", `h:${anchor}:${depth}`, {
            start() {
                const r = bar.previousElementSibling, h0 = r.getBoundingClientRect().height, below = next?.h ? bar.nextElementSibling : null;
                const b0 = below?.getBoundingClientRect().height;
                const size = (node, h) => { node.style.height = `${h}px`; node.classList.add("sized", "fixed"); };
                const move = (dx, dy) => {
                    move.h = Math.max(60, below ? Math.min(h0 + b0 - 60, h0 + dy) : h0 + dy);
                    size(r, move.h);
                    if (below) { move.b = h0 + b0 - move.h; size(below, move.b); }
                };
                move.done = () => {
                    if (!move.h) return;
                    apply(s => { const t = M.setHeight(s, anchor, move.h, depth); return below ? M.setHeight(t, M.lead(next), move.b, depth) : t; });
                };
                return move;
            },
            reset: () => apply(s => M.setHeight(s, anchor, null, depth)),
        });
    }

    // the sidebar's width
    divider(split, "vertical", "Sidebar width", "side", {
        start() {
            const w0 = o.aside.getBoundingClientRect().width || state.sidebar.width;
            const move = (dx) => { if (state.sidebar.collapsed) return; const w = Math.max(M.SIDEBAR.min, Math.min(M.SIDEBAR.max, Math.round(w0 + dx))); o.main.style.setProperty("--aside-w", `${w}px`); move.w = w; };
            move.done = () => { if (move.w) apply(s => M.sidebar(s, { width: move.w })); };
            return move;
        },
        reset: () => apply(s => M.sidebar(s, { width: M.SIDEBAR.normal })),
    });
    toggle.onclick = (e) => { e.stopPropagation(); api.toggleSidebar(); };

    // ------------------------------------------------------------------ the part that the page uses
    const offered = () => all.filter(w => !off.has(w.id) && !excluded.has(w.id));
    const api = {
        ids: widgets.map(w => w.id),
        /**
         * Changes to another arrangement of the page, such as that of a level: {name (it is remembered under; "" for the
         * page's own key), widgets: [id] (the ones it has), defaults, presets}. The first one keeps the layout that came
         * with the address.
         */
        setProfile(p) {
            if (profile === p.name) return;
            const first = profile === null;
            profile = p.name;
            key = p.name ? `${pageKey}:${p.name}` : pageKey;
            excluded = new Set(all.filter(w => p.widgets && !p.widgets.includes(w.id)).map(w => w.id));
            widgets = offered();
            presets = p.presets ?? {};
            defaults = M.normalize(p.defaults, widgets);
            commit((first ? o.initial : null) ?? loadSaved() ?? defaults, false);
        },
        get: () => JSON.parse(JSON.stringify(state)),
        set, reset: () => set(defaults),
        /** goes back to the person's own layout, after one that came with a scenario */
        restore: () => commit(loadSaved() ?? defaults, false),
        /** applies a layout that came with a scenario: it is not the person's own, so it is not remembered */
        use: (next) => commit(next, false),
        /** offers a widget or not (an unavailable one is nowhere, and not in the Layout menu) */
        setAvailable(id, ok) {
            if (ok === !off.has(id)) return;
            if (ok) off.delete(id); else off.add(id);
            widgets = offered();
            commit(state, false);
        },
        toggleSidebar() { focusKey = "side"; apply(s => M.sidebar(s, { collapsed: !s.sidebar.collapsed })); focusKey = null; },
        maximize(id) {
            if (id) o.main.style.setProperty("--max-top", `${Math.max(0, o.main.getBoundingClientRect().top)}px`);
            apply(s => M.maximize(s, id));
        },
        mountMenu,
        /** the layout as text for a student link, or null unless the instructor chose to include it */
        encode: () => (shared ? M.encode({ ...state, max: null }) : null),
        get shared() { return shared; },
        set shared(v) { shared = !!v; },
        /** the layout as text, always */
        text: () => M.encode({ ...state, max: null }),
        decode: (text) => M.decode(text, widgets),
        get available() { return widgets.map(w => w.id); },
    };
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && state.max && !document.querySelector(".menu") && !e.defaultPrevented && !/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) api.maximize(null);
    });
    window.addEventListener("resize", redraw);

    commit(o.initial ?? loadSaved() ?? defaults, false);
    return api;
}
export { M as layoutModel };
