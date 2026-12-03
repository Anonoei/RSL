// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* For a page of fixed columns (one with no layout manager): its cards can be dragged by their headings into another
 * order or another column, remembered between visits. */

/**
 * o: {key (in localStorage), columns: [element], items (selector within a column), handle (selector within an item; an
 *     item without one is dragged by itself), change()}. A column and an item are known by their id, data-panel or place.
 * Returns {apply(variant), reset()}: `apply` puts the cards in the remembered order of an arrangement of the page.
 */
export function sortable(o) {
    const name = (e, i) => e.id || e.dataset.panel || `${e.className.split(" ")[0]}${i}`;
    const columns = new Map(o.columns.map((c, i) => [c.id || `${c.parentElement.dataset.page ?? ""}${i}`, c]));
    const itemsOf = (c) => [...c.querySelectorAll(o.items)];
    const items = new Map([...columns.values()].flatMap(itemsOf).map((e, i) => [name(e, i), e]));
    const nameOf = new Map([...items].map(([k, e]) => [e, k]));
    const original = [...items.values()].map((e) => { const mark = document.createComment(""); e.before(mark); return [e, mark]; });
    let variant = "", dragged = null, over = null;
    const key = () => (variant ? `${o.key}:${variant}` : o.key);
    const saved = () => { try { return JSON.parse(localStorage.getItem(key())) ?? {}; } catch { return {}; } };

    const clear = () => { over?.classList.remove("sort-over", "after"); over = null; };
    const movable = (c) => itemsOf(c).filter((e) => nameOf.has(e));
    function save() {
        const state = Object.fromEntries([...columns].map(([id, c]) => [id, movable(c).map((e) => nameOf.get(e))]));
        try { localStorage.setItem(key(), JSON.stringify(state)); } catch { /* not remembered */ }
    }

    for (const e of items.values()) {
        const handles = e.querySelectorAll(o.handle);
        for (const h of handles.length ? handles : [e]) {
            h.draggable = true; h.classList.add("movable"); h.title ||= "Drag to move";
            h.addEventListener("dragstart", (ev) => {
                if (ev.target !== h) return;
                dragged = e; ev.dataTransfer.setData("text/plain", nameOf.get(e)); ev.dataTransfer.effectAllowed = "move";
                ev.dataTransfer.setDragImage(e, 20, 10);
            });
            h.addEventListener("dragend", () => { dragged = null; clear(); });
        }
    }
    /** where a drop would go: {column, item (null: the end), after} */
    function aim(column, ev) {
        const item = movable(column).find((e) => e.contains(ev.target)) ?? null, r = item?.getBoundingClientRect();
        return { column, item, after: !!item && ev.clientY > r.top + r.height / 2 };
    }
    for (const column of columns.values()) {
        column.addEventListener("dragover", (ev) => {
            if (!dragged) return;
            ev.preventDefault(); clear();
            const t = aim(column, ev);
            if (t.item && t.item !== dragged) { over = t.item; over.classList.add("sort-over"); over.classList.toggle("after", t.after); }
        });
        column.addEventListener("drop", (ev) => {
            if (!dragged) return;
            ev.preventDefault(); clear();
            const t = aim(column, ev);
            if (t.item === dragged) return;
            if (t.item) t.item[t.after ? "after" : "before"](dragged); else column.appendChild(dragged);
            dragged = null; save(); o.change?.();
        });
    }

    return {
        apply(next = "") {
            variant = next;
            for (const [id, list] of Object.entries(saved())) {
                const column = columns.get(id);
                if (column && Array.isArray(list)) for (const k of list) if (items.has(k)) column.appendChild(items.get(k));
            }
        },
        /** forgets the order and puts every card back where the page had it */
        reset() {
            try { localStorage.removeItem(key()); } catch { /* not remembered */ }
            for (const [e, mark] of original) if (mark.isConnected) mark.after(e);
        },
    };
}
