// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import type { Lesson } from "./types";
import * as block from "@rsl/block";
import { controlList } from "./controls";
import { create } from "./model";
import { IF_STAGES, STAGES } from "./tables";

// ------------------------------------------------------------ lessons, from the content files
export const LESSONS: Lesson[] = [];
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
/** what a goal's condition needs besides its kind */
const CONDITIONS: Record<string, (c: any) => boolean> = {
    errorRate: (c) => typeof c.max === "number", sync: () => true,
    metric: (c) => (c.metric === "merDb" || c.metric === "phaseErrorDeg") && (c.op === ">" || c.op === "<") && typeof c.value === "number",
    setting: (c) => controlList().has(c.id) && (c.in === undefined || Array.isArray(c.in))
        && [c.min, c.max].every((v: unknown) => v === undefined || typeof v === "number"),
    refLocked: (c) => ["mod", "buc", "lnb", "demod"].includes(c.unit), segments: (c) => isText(c.node) && typeof c.count === "number",
};
function lessonChecks(l: Record<string, any>): [string, boolean, string][] {
    const controls = controlList(), stages = new Set([...STAGES, ...IF_STAGES].map(([id]) => id));
    const known = (v: unknown) => v === undefined || (Array.isArray(v) && v.every((x: string) => stages.has(x) || controls.has(x)));
    const fits = ([id, v]: [string, any]) => {
        const c = controls.get(id);
        return !!c && typeof v === typeof c.default && (!c.options || c.options.includes(v));
    };
    const settings = (v: unknown) => v === undefined || v === null || (isObj(v) && Object.entries(v).every(fits));
    const goal = (g: unknown) => g === undefined || (isObj(g) && typeof g.holdS === "number" && Array.isArray(g.conditions) && g.conditions.length > 0
        && g.conditions.every((c: unknown) => isObj(c) && Object.keys(CONDITIONS).includes(c.kind) && CONDITIONS[c.kind as string]!(c)));
    const { isLevel } = block;
    /** an item a level can be given to */
    const item = (x: string) => {
        const [owner = "", kind, name, ...more] = x.split("/");
        // a stage in the chain, or the compare controls
        if (kind === undefined) return stages.has(x) || x === "compare";
        if (more.length || !name || !(stages.has(owner) || owner === "@link")) return false;
        if (kind === "setting") return controls.get(name)?.stage === owner;
        return kind === "plot" || kind === "reading";
    };
    return [
        ["level", l.level === undefined || isLevel(l.level), "has to be basic, advanced or expert"],
        ["detail", l.detail === undefined || isLevel(l.detail), "has to be basic, advanced or expert"],
        ["maxLevel", l.maxLevel === undefined || isLevel(l.maxLevel), "has to be basic, advanced or expert"],
        ["levels", l.levels === undefined || (isObj(l.levels) && Object.entries(l.levels).every(([k, v]) => item(k) && isLevel(v))), "takes items that exist, each with a level"],
        ["title", isText(l.title), "has to be text"], ["task", isText(l.task), "has to be text"],
        ["background", l.background === undefined || isText(l.background), "has to be text"],
        ["hints", l.hints === undefined || (Array.isArray(l.hints) && l.hints.every(isText)), "has to be a list of texts"],
        ["stage", l.stage === undefined || stages.has(l.stage), "has to be a stage"],
        ...["base", "live", "a"].map((f): [string, boolean, string] => [f, settings(l[f]), "takes settings that exist, each with a value it allows"]),
        ["lock", known(l.lock), "takes stages and settings"], ["highlight", known(l.highlight), "takes stages and settings"],
        ["goal", goal(l.goal), `needs holdS and conditions of the kinds ${Object.keys(CONDITIONS).join(", ")}`],
    ];
}
/** adds the lessons of a content file; the whole file is checked before anything changes */
export function addContent(file: unknown, name = "content") {
    const fail: (what: string) => never = (what) => { throw new Error(`${name}: ${what}`); };
    if (!isObj(file)) fail("is not an object");
    for (const section of Object.keys(file)) if (section !== "lessons") fail(`${section} is not a section of this page (it takes lessons)`);
    const list = file.lessons ?? [];
    if (!Array.isArray(list)) fail("lessons has to be a list");
    const checked = list.map((l: unknown, i: number) => {
        if (!isObj(l) || !isText(l.id)) fail(`lessons[${i}].id has to be text`);
        const wrong = lessonChecks(l).find((c) => !c[1]);
        if (wrong) fail(`lessons[${l.id}].${wrong[0]} ${wrong[2]}`);
        // the ranges of the settings are the blocks' own: make the link as the lesson would
        for (const f of ["live", "a"]) {
            if (f === "a" && !l.a) continue;
            try { create({ ...l.base, ...l[f] }); }
            catch (e) { fail(`lessons[${l.id}].${f} ${(e as Error).message}`); }
        }
        return structuredClone(l) as unknown as Lesson;
    });
    for (const l of checked) {
        const i = LESSONS.findIndex((x) => x.id === l.id);
        if (i < 0) LESSONS.push(l); else LESSONS[i] = l;
    }
}

export function lesson(id: string) {
    const l = LESSONS.find(x => x.id === id);
    if (!l) throw new Error(`no lesson '${id}'`);
    return { ...l, lock: l.lock ?? [], highlight: l.highlight ?? [], live: { ...l.base, ...l.live }, a: l.a ? { ...l.base, ...l.a } : null };
}
