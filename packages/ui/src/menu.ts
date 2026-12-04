// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The one popup menu: under a button, or at a point (a right click). */
import { element } from "./dom";

/** "-" and null are lines; an item with `items` opens in place */
export type MenuItem = "-" | null | {
    label?: string; heading?: string; run?: () => void; checked?: boolean | undefined; keys?: string; disabled?: boolean; items?: MenuItem[];
};

let box: HTMLDivElement | null = null, back: Element | null = null;

export function closeMenu() {
    if (!box) return;
    const had = box.contains(document.activeElement);
    box.remove(); box = null;
    if (had) (back as HTMLElement | null)?.focus?.({ preventScroll: true });
}

/**
 * Opens a menu. `at` is an element (the menu goes below it) or a point {x, y}. Items: {label, run, checked?, keys?,
 * disabled?}, {label, items} (opens in place), {heading}, or "-" / null (a line). It closes on a choice, Esc, Tab,
 * or a click elsewhere.
 */
export function openMenu(at: Element | { x: number; y: number }, items: MenuItem[]) {
    closeMenu();
    const anchor = at instanceof Element ? at : null;
    back = anchor ?? document.activeElement;
    const menu = box = element("div", "", anchor ? "menu card" : "menu card context"); menu.setAttribute("role", "menu");
    box.oncontextmenu = (e) => e.preventDefault();
    box.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); closeMenu(); return; }
        const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        const all = [...menu.querySelectorAll<HTMLButtonElement>("button:enabled")];
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + by + all.length) % all.length]?.focus();
    };
    document.body.appendChild(box);
    const fill = (list: MenuItem[]) => {
        menu.replaceChildren(...list.map((i) => {
            if (!i || i === "-") return element("hr");
            if (i.heading) return element("div", i.heading, "menu-head");
            const b = element("button", `${i.checked === undefined ? "" : i.checked ? "✓ " : " "}${i.label}`);
            b.type = "button"; b.disabled = !!i.disabled;
            b.setAttribute("role", i.checked === undefined ? "menuitem" : "menuitemcheckbox");
            if (i.checked !== undefined) b.setAttribute("aria-checked", String(i.checked));
            if (i.keys || i.items) b.append(element("span", i.keys ?? "▸", "menu-keys"));
            b.onclick = () => {
                if (i.items) return fill([{ label: "◂ Back", items: list }, null, ...i.items]);
                closeMenu(); i.run!();
            };
            return b;
        }));
        // below the button and ending where it ends, or at the point; always inside the window
        const r = anchor?.getBoundingClientRect();
        const point = at as { x: number; y: number };
        const x = r ? r.right - menu.offsetWidth : point.x, y = r ? r.bottom + 2 : point.y;
        menu.style.left = `${Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4))}px`;
        menu.style.top = `${Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4))}px`;
        menu.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    };
    fill(items);
}

if (typeof window !== "undefined") {
    addEventListener("pointerdown", (e) => { if (box && !box.contains(e.target as Node)) closeMenu(); }, true);
    addEventListener("resize", closeMenu);
    addEventListener("blur", closeMenu);
}
