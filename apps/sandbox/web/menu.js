// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* A right-click menu. Items: {label, run, keys?, disabled?}, {label, items} (opens in place), {heading} or null (a line). */
(function (root) {
    let box = null, back = null;
    const close = () => {
        if (!box) return;
        const had = box.contains(document.activeElement);
        box.remove(); box = null;
        if (had) back?.focus();
    };
    const make = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
    function fill(items, at) {
        box.replaceChildren(...items.map((i) => {
            if (!i) return make("hr");
            if (i.heading) return make("div", i.heading, "menu-head");
            const b = make("button", i.label);
            b.type = "button"; b.setAttribute("role", "menuitem"); b.disabled = !!i.disabled;
            if (i.keys || i.items) b.append(make("span", i.keys ?? "▸", "menu-keys"));
            b.onclick = () => {
                if (i.items) return fill([{ label: "◂ Back", items }, null, ...i.items], at);
                close(); i.run();
            };
            return b;
        }));
        // kept inside the window
        box.style.left = `${Math.max(4, Math.min(at.x, innerWidth - box.offsetWidth - 4))}px`;
        box.style.top = `${Math.max(4, Math.min(at.y, innerHeight - box.offsetHeight - 4))}px`;
        box.querySelector("button:enabled")?.focus();
    }
    function open(at, items) {
        close();
        back = document.activeElement;
        box = make("div", "", "menu card"); box.setAttribute("role", "menu");
        box.oncontextmenu = (e) => e.preventDefault();
        box.onkeydown = (e) => {
            e.stopPropagation();
            if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); close(); return; }
            const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (!by) return;
            e.preventDefault();
            const all = [...box.querySelectorAll("button:enabled")];
            all[(all.indexOf(document.activeElement) + by + all.length) % all.length]?.focus();
        };
        document.body.appendChild(box);
        fill(items, at);
    }
    addEventListener("pointerdown", (e) => { if (box && !box.contains(e.target)) close(); }, true);
    addEventListener("resize", close);
    addEventListener("blur", close);
    root.SandboxMenu = { open, close };
})(window);
