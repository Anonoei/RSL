// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// What a page shows at each level: basic, advanced or expert.
import type { Level } from "@rsl/block";
import type { Context, Controls, Lesson, View } from "./types";
import * as block from "@rsl/block";
import { controlList } from "./controls";

/** the levels of the plots and readings, by name (settings declare their own); anything not listed is basic */
const advanced = (names: string[]): Record<string, Level> => Object.fromEntries(names.map((n) => [n, "advanced"]));
const expert = (names: string[]): Record<string, Level> => Object.fromEntries(names.map((n) => [n, "expert"]));
const PLOT_LEVELS: Record<string, Level> = {
    ...advanced(["eye", "waterfall", "eq taps", "eq feedback", "eq response", "pulse build", "transitions", "decisions", "noise histogram", "efficiency", "frame", "eye q", "ccdf", "persistence", "mer history", "sync peak", "error timeline", "bursts", "two tone", "frequency plan", "phase noise", "scrambling", "bitspec", "runs", "llr", "ampm", "blocks", "timing offset", "timing ppm", "carrier frequency", "carrier error",
        "delay", "ldpc iterations", "evm symbols", "transmitted spectrum", "tx constellation", "rx spectrum", "tx spectrum", "channel spectrum"]),
    ...expert(["acf", "carrier phase", "eq delay", "timing s-curve", "phase s-curve", "ldpc convergence", "survivors", "crc steps", "link phase noise", "mf steps"]),
};
const READING_LEVELS: Record<string, Level> = {
    ...advanced(["badFrames", "lost", "syncLosses", "repairs", "knownBad", "frequency", "phase", "clock", "phaseError", "timing",
        "symbolRate", "overhead", "lost", "ebn0", "dataRate", "bandwidth", "ref.source", "ref.mod", "ref.buc", "ref.if_buc", "ref.lnb", "ref.demod"]),
    ...expert(["rotation", "time", "power"]),
};
/** the level an item ("owner/kind/name") is declared with */
export function levelOf(item: string, controls: Controls = controlList()): Level {
    const [, kind, name = ""] = item.split("/");
    if (kind === "setting") return controls.get(name)?.level ?? "basic";
    const table = kind === "plot" ? (name.startsWith("trace ") ? expert([name]) : PLOT_LEVELS) : READING_LEVELS;
    return table[name] ?? "basic";
}
/**
 * Whether a page at `level` shows an item. Whatever its level, an item in `show` is shown, and so is a setting the
 * lesson sets, locks or has in its goal, or one that no longer has its starting value.
 */
let declared: Controls | undefined;
export function atLevel(item: string, { level = "basic", lesson = {}, values = {}, locks = [], show = [] }: Context = {}) {
    declared ??= controlList();
    const [, kind, id = ""] = item.split("/"), control = kind === "setting" ? declared.get(id) : undefined;
    if (control && (id in (lesson.base ?? {}) || id in (lesson.live ?? {}) || locks.includes(id)
        || (lesson.goal?.conditions ?? []).some((c) => c.kind === "setting" && c.id === id)
        || (id in values && values[id] !== control.default))) return true;
    // a lesson's `detail` brings its plots and readings down from that level; settings stay with the level
    const viewer = kind === "setting" ? level : detailed(level, lesson);
    return block.inLevel(item, viewer, levelOf(item, declared), lesson.levels, { hide: [], show });
}
/** the level that stages, plots and readings are shown at: the viewer's, or the lesson's `detail` if that is higher */
function detailed(level: Level, lesson: Partial<Lesson> = {}): Level {
    const { LEVELS } = block;
    return lesson.detail && LEVELS.indexOf(lesson.detail) > LEVELS.indexOf(level) ? lesson.detail : level;
}

/** the stages every lesson shows at basic: the way from the data to the errors */
const KEY_STAGES = ["source", "mapper", "shaper", "channel", "ber"];
/**
 * Whether a page at `level` shows a stage in its chain. Whatever the level, it shows the selected stage and every one
 * the lesson starts at, marks, locks, tests or changes something of; `lesson.levels` can name a stage too.
 */
export function stageAtLevel(id: string, { level = "basic", lesson = {}, values = {}, locks = [], highlight = [], show = [], selected }: Context = {}) {
    if (KEY_STAGES.includes(id) || id === selected || id === lesson.stage || highlight.includes(id) || locks.includes(id)
        || show.some((x) => x.startsWith(`${id}/`))
        || (lesson.goal?.conditions ?? []).some((c) => c.unit === id || c.node === id)) return true;
    declared ??= controlList();
    const settings = (lesson.goal?.conditions ?? []).filter((c) => c.kind === "setting").map((c) => c.id);
    for (const c of declared.values()) {
        if (c.stage === id && (c.id in (lesson.base ?? {}) || c.id in (lesson.live ?? {}) || settings.includes(c.id) || locks.includes(c.id)
            || highlight.includes(c.id) || (c.id in values && values[c.id] !== c.default))) return true;
    }
    return block.inLevel(id, detailed(level, lesson), "advanced", lesson.levels);
}
/** of a stage's plots, those shown at `level`: at basic only the main (first) one and any the lesson or link asks for */
export function mainViews(views: View[], stage: string, { level = "basic", lesson = {}, show = [] }: Context = {}) {
    if (detailed(level, lesson) !== "basic") return views;
    return views.filter((v, i) => i === 0 || lesson.levels?.[`${stage}/plot/${v.id}`] === "basic" || show.includes(`${stage}/plot/${v.id}`));
}
