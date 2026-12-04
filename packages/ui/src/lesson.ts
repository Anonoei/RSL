// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* What every page with lessons shares: the task card, the key to the markers, the instructor bar and the keyboard. */
import { queryText } from "./address";
import { $, element, padlock } from "./dom";

/** the task card: goal, solved badge, key to the markers, background and hints (ids: task, solved, goal, key, background, hints) */
export function taskCard() {
    const card = document.createElement("div");
    card.className = "card"; card.id = "task";
    card.innerHTML = `<div class="solvedrow"><span id="solved" role="status" hidden></span></div>
        <p id="goal"></p><div id="key" hidden></div>
        <details id="background"><summary>Background</summary><p></p></details>
        <details id="hints"><summary></summary></details>`;
    return card;
}

/** the goal, with the background and the hints closed until asked for (open for the instructor) */
export function showTask(l: { task: string; background?: string | undefined; hints?: readonly string[] | undefined }, instructor = false) {
    const background = $<HTMLDetailsElement>("background");
    $("goal").textContent = l.task;
    background.querySelector("p")!.textContent = l.background ?? "";
    background.hidden = !l.background;
    background.open = instructor;
    const hints = $<HTMLDetailsElement>("hints"), list = l.hints ?? [];
    hints.hidden = !list.length;
    hints.open = instructor;
    hints.replaceChildren(element("summary", `Hints (${list.length})`), ...list.map((hint, i) => {
        const d = element("details");
        d.append(element("summary", `Hint ${i + 1}`), element("p", hint));
        d.open = instructor;
        return d;
    }));
}

/** opens the next hint that is still closed */
export function nextHint() {
    const hints = $<HTMLDetailsElement>("hints");
    const hint = [...hints.querySelectorAll("details")].find(d => !d.open || !hints.open);
    if (!hint) return;
    hints.open = hint.open = true;
    hint.scrollIntoView({ block: "nearest" });
}

/** says in the task card whether the goal is met: state "solved" | "unsolved" | "checking", with `detail` saying how
 * far the check is; null when there is no goal */
export function showSolved(state: "solved" | "unsolved" | "checking" | null | undefined, detail = "") {
    const box = $("solved");
    box.hidden = !state;
    if (!state) return;
    const text = state === "solved" ? "✓ Solved" : state === "unsolved" ? "Not solved yet" : detail ? `Checking: ${detail}` : "Checking";
    // rewritten only when it changes, so that a screen reader announces it only then
    if (box.textContent !== text) box.textContent = text;
    box.classList.toggle("done", state === "solved");
}

/** explains the markers on the stage buttons: `highlighted` whether anything is marked, `locks` the number of locks,
 * `noun` what the page calls the thing that is marked */
export function showKey(highlighted: number | boolean, locks: number, instructor: boolean, noun = "Block") {
    const items: HTMLElement[] = [];
    if (highlighted) {
        const e = element("span");
        e.append(element("span", noun, "mark key"), " worth a look");
        items.push(e);
    }
    if (locks) {
        const e = element("span");
        e.append(padlock(), instructor ? " locked for students" : " locked: cannot be changed");
        items.push(e);
    }
    $("key").replaceChildren(...items);
    $("key").hidden = !items.length;
}

/** a button in a stage bar, with the lesson's markers: off, highlighted (★), locked (hatched, padlock); `parts` is what
 * `someLocked` refers to */
export function stageButton({ id, label, pressed, off, highlighted, locked, someLocked, parts = "settings", onclick }: {
    id: string; label: string; pressed: boolean; off?: boolean; highlighted?: boolean; locked?: boolean; someLocked?: boolean;
    parts?: string; onclick: (e: MouseEvent) => void;
}) {
    const b = document.createElement("button");
    b.textContent = label; b.id = id; b.setAttribute("aria-pressed", String(pressed));
    const notes: string[] = [];
    if (off) { b.classList.add("off"); notes.push("switched off"); }
    if (highlighted) { b.classList.add("key"); notes.push("worth a look in this lesson"); }
    // a padlock alone: some of the settings are locked; with hatching: the whole block
    if (locked || someLocked) {
        if (locked) b.classList.add("locked");
        b.appendChild(padlock());
        notes.push(locked ? "locked by this lesson" : `some ${parts} locked by this lesson`);
    }
    if (notes.length) { b.title = notes.join(", "); b.setAttribute("aria-label", `${label} (${b.title})`); }
    b.onclick = onclick;
    return b;
}

/**
 * Shows the instructor bar (hidden unless `on`). "Copy student link" puts `link()` (a text, or a promise of one) in the
 * field and on the clipboard, with a warning if `solved()` says the exercise is already solved as it stands. With
 * `reset`, a button takes the exercise back to how it started. `edit(on)` and `preview(on)` add two toggles: showing the
 * ticks that set what students get, and looking at the page as a student does. The bar's markup is in the page: ids instructor, share,
 * link, copied. Extra buttons can be appended to #instructor.
 */
export function instructorBar(on: boolean, link: () => string | Promise<string>, { solved, reset, edit, preview }: {
    solved?: () => boolean; reset?: (() => void) | null; edit?: (on: boolean) => void; preview?: (on: boolean) => void;
} = {}) {
    $("instructor").hidden = !on;
    if (!on) return;
    const field = $<HTMLInputElement>("link");
    $("share").onclick = async () => {
        const text = await link();
        const warning = solved?.() ? ". Warning: this exercise is already solved in this state." : "";
        field.value = text; field.hidden = false; field.select();
        try { await navigator.clipboard.writeText(text); $("copied").textContent = `Copied${warning}`; }
        catch { $("copied").textContent = `Copy the selected link${warning}`; }
    };
    if (reset) {
        const b = element("button", "Reset to lesson start");
        b.id = "reset-lesson"; b.type = "button";
        b.onclick = () => { reset(); $("link").hidden = true; $("copied").textContent = ""; };
        $("share").before(b);
    }
    const toggles: HTMLButtonElement[] = [];
    const toggle = (id: string, text: string, change: (on: boolean) => void) => {
        const b = element("button", text);
        b.id = id; b.type = "button"; b.setAttribute("aria-pressed", "false");
        b.onclick = () => {
            const next = b.getAttribute("aria-pressed") !== "true";
            // one at a time: a student sees no ticks
            if (next) for (const other of toggles) if (other !== b && other.getAttribute("aria-pressed") === "true") other.click();
            b.setAttribute("aria-pressed", String(next)); b.classList.toggle("on", next);
            change(next);
        };
        toggles.push(b);
        $("share").before(b);
    };
    if (edit) toggle("edit-students", "Edit what students get", edit);
    if (preview) toggle("preview-student", "Preview as student", preview);
}

/** whether the task card says the exercise is solved */
export const isSolved = () => !$("solved").hidden && $("solved").classList.contains("done");

/** the address of this page for students: the same, without instructor mode; ":" and "," stay readable */
export function studentLink(params: Record<string, string | number | boolean | null | undefined> = {}) {
    const url = new URL(location.href);
    url.searchParams.delete("instructor");
    for (const [k, v] of Object.entries(params)) { if (v === null || v === undefined) url.searchParams.delete(k); else url.searchParams.set(k, String(v)); }
    return queryText(url.href);
}

/**
 * Page-wide keys. `map` maps a key ("a", "ArrowLeft", " ", "?") to a function. A focused setting keeps its own keys
 * (Esc gives them back to the page); Space presses a button reached by keyboard but pauses after a mouse click.
 * `dialog` is the keys dialog: while it is open the page ignores keys. Returns a function that removes the handlers.
 */
export function keys(map: Record<string, () => void>, { dialog, repeat = (k) => k.startsWith("Arrow") }: { dialog?: HTMLDialogElement; repeat?: (key: string) => boolean } = {}) {
    const down = (e: KeyboardEvent) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || dialog?.open || document.querySelector("dialog[open]")) return;
        const at = e.target as HTMLInputElement;
        if (at.matches?.("select, textarea, input")) {
            if (e.key === "Escape") at.blur();
            // a checkbox takes only Space and Enter, so the other keys still reach the page
            if (at.type !== "checkbox" || e.key === " ") return;
        }
        if (e.key === " " && at.matches?.("button:focus-visible, summary:focus-visible, a")) return;
        const action = map[e.key.length === 1 ? e.key.toLowerCase() : e.key];
        if (!action) return;
        e.preventDefault();
        if (!e.repeat || repeat(e.key)) action();
    };
    // a button is pressed when Space is let go: not if Space has just paused the page
    const up = (e: KeyboardEvent) => { if (e.key === " " && (e.target as Element).matches?.("button:not(:focus-visible), summary:not(:focus-visible)")) e.preventDefault(); };
    document.addEventListener("keydown", down); document.addEventListener("keyup", up);
    return () => { document.removeEventListener("keydown", down); document.removeEventListener("keyup", up); };
}

/** a keys dialog from rows of [keys, what, min level?]; each key text is split on spaces into <kbd> */
export function keysDialog(rows: readonly (readonly [string, string, string?] | readonly string[])[], button?: HTMLElement | null) {
    const d = document.createElement("dialog");
    d.setAttribute("aria-labelledby", "keys-title"); d.id = "keys";
    d.innerHTML = `<h2 id="keys-title">Keyboard controls</h2><table></table><form method="dialog"><button>Close</button></form>`;
    const table = d.querySelector("table")!;
    for (const [k, what, min] of rows) {
        const tr = document.createElement("tr"), th = document.createElement("th"), td = document.createElement("td");
        th.append(...k!.split(" ").flatMap((x, i) => { const e = element("kbd", x); return i ? [" ", e] : [e]; }));
        td.textContent = what!; if (min) tr.dataset.min = min; tr.append(th, td); table.appendChild(tr);
    }
    document.body.appendChild(d);
    if (button) button.onclick = () => d.showModal();
    return d;
}
