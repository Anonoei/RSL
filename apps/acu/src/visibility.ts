// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** What of the console is on the page at each level. A higher level only adds. */
import { Level } from "@rsl/block";
import { Lesson, Step, STEPS, PANELS, CONTROLS } from "./lessons";

/** parts of the console, besides the panels, that have a level of their own */
export const EXTRAS = ["routines", "goto", "analyzer-more", "context", "messages"];

/** what Basic leaves out, unless the lesson calls for it */
const FURTHER = ["beam", "operations", ...EXTRAS];

/** goal conditions that are met from the Operations panel */
const OPERATIONS_GOALS = ["faultsClear", "loggedIn", "mode", "stowed"];

const PAGE_OF: Record<string, Step> = {
    footprint: "setup", satellites: "antenna", sky: "antenna", controller: "antenna", beacon: "antenna", beam: "antenna",
    receiver: "receive", uplink: "transmit",
};

const wanted = (l: Lesson) => [...(l.show ?? []), ...(l.highlight ?? [])];

/** whether a panel or one of the EXTRAS is on the page */
export function shows(l: Lesson, level: Level, item: string): boolean {
    if (level !== "basic" || !FURTHER.includes(item) || wanted(l).includes(item)) return true;
    return item === "operations" && (!!l.ops || !!l.goal?.conditions.some(c => OPERATIONS_GOALS.includes(c.kind)));
}

/** the pages on offer: at Basic, those the lesson works on */
export function pagesFor(l: Lesson, level: Level): Step[] {
    if (level !== "basic") return [...STEPS];
    const pages = new Set<Step>([l.tab ?? "antenna"]);
    for (const c of l.goal?.conditions ?? []) {
        if (c.kind === "offAxis" || c.kind === "polarization" || c.kind === "carrier") pages.add("antenna");
        if (c.kind === "carrier") pages.add("transmit");
    }
    for (const item of wanted(l)) {
        const page = PAGE_OF[item] ?? (CONTROLS.some(c => c.id === item) && !PANELS.includes(item) ? "setup" : undefined);
        if (page) pages.add(page);
    }
    return STEPS.filter(s => pages.has(s));
}
