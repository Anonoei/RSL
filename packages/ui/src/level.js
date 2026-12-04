// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// @ts-check
/* How much of a page is shown. The page gives the levels, lowest first (each includes the ones before it). A lesson
 * says where it starts and how far students may go, and the address can say both: ?level and ?max. */
import { element } from "./dom.js";

const rank = (levels, level) => levels.indexOf(level);
const lower = (levels, a, b) => (rank(levels, a) <= rank(levels, b) ? a : b);

/**
 * The level in force. `asked` and `max` are the viewer's and the link's choice, `lesson` is {level, maxLevel}; anything
 * unknown counts as absent. The instructor may look at any level. Returns {level, start, cap, offered}.
 * @param {string[]} levels
 * @param {{asked?: string | null, max?: string | null, start?: string | null, lesson?: {level?: string, maxLevel?: string}, instructor?: boolean}} [o]
 */
export function resolveLevel(levels, { asked, max, start, lesson = {}, instructor = false } = {}) {
    const known = (v) => (levels.includes(v) ? v : undefined);
    const cap = known(max) ?? known(lesson.maxLevel) ?? levels[levels.length - 1];
    const first = known(lesson.level) ?? levels[0];
    const from = lower(levels, known(start) ?? first, cap);
    const level = instructor ? known(asked) ?? first : lower(levels, known(asked) ?? first, cap);
    return { level, start: from, cap, offered: instructor ? [...levels] : levels.slice(0, rank(levels, cap) + 1) };
}

const label = (level) => level[0].toUpperCase() + level.slice(1);

/**
 * The level switch in the header and, for an instructor, the "Start at" and "Students may go up to" lists in the
 * instructor strip. Elements with data-min="<level>" in the header and the keys dialog are shown from that level on,
 * and the body gets data-level. o: {levels, instructor, change(level)}
 */
export function levelControl(o) {
    const { levels, instructor = false } = o;
    const q = new URLSearchParams(location.search), known = (v) => (levels.includes(v) ? v : null);
    let asked = known(q.get("level")), max = known(q.get("max")), start = instructor ? known(q.get("start")) : null;
    let lesson = {}, preview = false, now = null;

    const box = element("div", "", "levels");
    box.setAttribute("role", "group"); box.setAttribute("aria-label", "Level");
    for (const level of levels) {
        const b = element("button", label(level));
        b.type = "button"; b.dataset.level = level;
        b.onclick = () => choose(level);
        box.append(b);
    }
    // after the picker, not before the tools: on a narrow screen the tools are already in the ⋯ menu
    document.querySelector("header.appbar .pick").after(box);

    const list = (id, text, change) => {
        const wrap = element("label", `${text} `), select = element("select");
        select.id = id;
        select.replaceChildren(...levels.map((v) => new Option(label(v), v)));
        select.onchange = () => { change(select.value); apply(); o.change(now.level); };
        wrap.append(select);
        document.getElementById("share").before(wrap);
        return select;
    };
    const startList = instructor ? list("level-start", "Start at", (v) => { start = v; asked = v; if (rank(levels, v) > rank(levels, now.cap)) max = v; }) : null;
    const maxList = instructor ? list("level-max", "Students may go up to", (v) => { max = v; }) : null;

    function apply() {
        now = resolveLevel(levels, { asked, max, start, lesson, instructor: instructor && !preview });
        for (const b of /** @type {HTMLCollectionOf<HTMLElement>} */ (box.children)) {
            b.hidden = !now.offered.includes(b.dataset.level);
            b.setAttribute("aria-pressed", String(b.dataset.level === now.level));
        }
        box.hidden = now.offered.length < 2;
        for (const e of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("header.appbar [data-min], #keys [data-min]"))) e.hidden = rank(levels, now.level) < rank(levels, e.dataset.min);
        document.body.dataset.level = now.level;
        if (instructor) { startList.value = now.start; maxList.value = now.cap; }
    }
    function choose(level) {
        if (!now.offered.includes(level) || level === now.level) return;
        asked = level; apply(); o.change(now.level);
    }
    const defaults = () => resolveLevel(levels, { lesson });

    return {
        get level() { return now.level; },
        /** a lesson was opened: {level, maxLevel}. `keep` keeps the choices of the address, otherwise they are forgotten */
        lesson(l, { keep = false } = {}) {
            lesson = l ?? {};
            if (!keep) asked = max = start = null;
            apply();
        },
        /** as a student would see the choice (an instructor only) */
        set preview(on) { preview = on; apply(); },
        choose,
        /** shows and hides again, after a data-min was changed */
        update: apply,
        /** whether a header control that appears from `min` on is there at the moment */
        reached: (min) => rank(levels, now.level) >= rank(levels, min),
        /** writes the choices that differ from the lesson's into a URLSearchParams */
        write(query) {
            for (const name of ["level", "max", "start"]) query.delete(name);
            if (asked && asked !== defaults().level) query.set("level", asked);
            if (max && max !== defaults().cap) query.set("max", max);
            if (start && start !== defaults().level) query.set("start", start);
        },
        /** the address parameters of the student link */
        link: () => ({ level: now.start !== defaults().level ? now.start : null, max: now.cap !== defaults().cap ? now.cap : null, start: null }),
        /** a line saying that `count` more things are further up, which goes there; null if there is nothing to say */
        more(count, noun) {
            const next = now.offered[rank(levels, now.level) + 1];
            if (!count || !next) return null;
            const b = element("button", `${count} more ${noun}${count > 1 ? "s" : ""} at ${next}`, "morelevel");
            b.type = "button";
            b.onclick = () => choose(next);
            return b;
        },
    };
}
