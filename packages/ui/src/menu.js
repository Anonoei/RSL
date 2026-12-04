// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// @ts-check
/* The one popup menu: under a button, or at a point (a right click). */
import { element } from "./dom.js";

let box = null, back = null;

export function closeMenu() {
    if (!box) return;
    const had = box.contains(document.activeElement);
    box.remove(); box = null;
    if (had) back?.focus?.({ preventScroll: true });
}

/**
 * Opens a menu. `at` is an element (the menu goes below it) or a point {x, y}. Items: {label, run, checked?, keys?,
 * disabled?}, {label, items} (opens in place), {heading}, or "-" / null (a line). It closes on a choice, Esc, Tab,
 * or a click elsewhere.
 */
export function openMenu(at, items) {
    closeMenu();
    const anchor = at instanceof Element ? at : null;
    back = anchor ?? document.activeElement;
    box = element("div", "", anchor ? "menu card" : "menu card context"); box.setAttribute("role", "menu");
    box.oncontextmenu = (e) => e.preventDefault();
    box.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); closeMenu(); return; }
        const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        const all = [...box.querySelectorAll("button:enabled")];
        all[(all.indexOf(document.activeElement) + by + all.length) % all.length]?.focus();
    };
    document.body.appendChild(box);
    const fill = (list) => {
        box.replaceChildren(...list.map((i) => {
            if (!i || i === "-") return element("hr");
            if (i.heading) return element("div", i.heading, "menu-head");
            const b = element("button", `${i.checked === undefined ? "" : i.checked ? "✓ " : " "}${i.label}`);
            b.type = "button"; b.disabled = !!i.disabled;
            b.setAttribute("role", i.checked === undefined ? "menuitem" : "menuitemcheckbox");
            if (i.checked !== undefined) b.setAttribute("aria-checked", i.checked);
            if (i.keys || i.items) b.append(element("span", i.keys ?? "▸", "menu-keys"));
            b.onclick = () => {
                if (i.items) return fill([{ label: "◂ Back", items: list }, null, ...i.items]);
                closeMenu(); i.run();
            };
            return b;
        }));
        // below the button and ending where it ends, or at the point; always inside the window
        const r = anchor?.getBoundingClientRect();
        const x = r ? r.right - box.offsetWidth : at.x, y = r ? r.bottom + 2 : at.y;
        box.style.left = `${Math.max(4, Math.min(x, innerWidth - box.offsetWidth - 4))}px`;
        box.style.top = `${Math.max(4, Math.min(y, innerHeight - box.offsetHeight - 4))}px`;
        box.querySelector("button:enabled")?.focus();
    };
    fill(items);
}

if (typeof window !== "undefined") {
    addEventListener("pointerdown", (e) => { if (box && !box.contains(e.target)) closeMenu(); }, true);
    addEventListener("resize", closeMenu);
    addEventListener("blur", closeMenu);
}
