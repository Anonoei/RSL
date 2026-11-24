// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** The scenarios the sandbox offers: those of the content files, the links of the content files, and the empty canvas. */
import { emptyDoc } from "./doc";
import { Scenario, openPolicy } from "./scenario";
import { LINK_FILES, linkScenario } from "./links";

/** the graph scenarios of the content files */
export const SCENARIOS: Scenario[] = [];

/** the empty canvas, which is always there */
const free = (): Scenario => ({ id: "free", doc: emptyDoc("Free canvas"),
    lesson: { title: "Empty canvas", task: "Build a graph: add blocks from the palette and wire an output to an input. Every block starts from sensible settings." },
    policy: openPolicy() });

/** a fresh copy of a scenario (they are edited in use) */
export function builtin(id: string): Scenario {
    if (id === "free") return free();
    const s = SCENARIOS.find(x => x.id === id);
    if (s) return structuredClone(s);
    const link = LINK_FILES.find(x => x.id === id);
    if (!link) throw new Error(`no scenario '${id}'`);
    return linkScenario(structuredClone(link));
}
export const builtinList = (): { id: string; title: string }[] =>
    [...SCENARIOS.map(s => ({ id: s.id, title: s.lesson.title })), ...LINK_FILES.map(f => ({ id: f.id, title: f.title })),
        { id: "free", title: free().lesson.title }];
