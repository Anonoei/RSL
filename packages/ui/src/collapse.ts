// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* A button that hides part of a section, remembered between visits. */

/** o: {button, target (gets the class "collapsed"), key (in localStorage), what ("plots"), change()}. Returns {on, toggle()}. */
export function collapse({ button, target, key, what = "plots", change }: { button: HTMLButtonElement; target: Element; key: string; what?: string; change?: () => void }) {
    let on = false;
    try { on = localStorage.getItem(key) === "hidden"; } catch { /* not remembered */ }
    const show = () => {
        target.classList.toggle("collapsed", on);
        button.textContent = `${on ? "Show" : "Hide"} ${what}`;
        button.setAttribute("aria-expanded", String(!on));
    };
    const api = {
        get on() { return on; },
        toggle() {
            on = !on; show();
            try { localStorage.setItem(key, on ? "hidden" : "shown"); } catch { /* not remembered */ }
            change?.();
        },
    };
    button.onclick = api.toggle;
    show();
    return api;
}
