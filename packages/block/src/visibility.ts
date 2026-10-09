// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * What students see. An item is named "owner/kind/name"; an owner is whatever shows it (a block, a stage, a column).
 * It guides a class and is no access control: the whole scenario is in the page.
 */

export type ItemKind = "setting" | "reading" | "plot" | "truth";

/** how much of a page is shown; a level includes the ones before it */
export const LEVELS = ["basic", "advanced", "expert"] as const;
export type Level = typeof LEVELS[number];
export const isLevel = (x: unknown): x is Level => LEVELS.includes(x as Level);

/** the choices that differ from the defaults: `hide` holds items and owners ("hide all"), `show` holds items */
export interface Visibility { hide: string[]; show: string[] }

export const itemId = (owner: string, kind: ItemKind, name: string) => `${owner}/${kind}/${name}`;
const ownerOf = (item: string) => item.slice(0, item.indexOf("/"));
const isTruth = (item: string) => item.split("/")[1] === "truth";

/** whether the viewer sees an item: a single choice first, then "hide all" on its owner, then the default */
export function sees(v: Visibility, item: string, instructor = false): boolean {
    if (instructor || v.show.includes(item)) return true;
    return !v.hide.includes(item) && !v.hide.includes(ownerOf(item)) && !isTruth(item);
}

const drop = (list: string[], gone: (x: string) => boolean) => {
    for (let i = list.length - 1; i >= 0; i--) if (gone(list[i]!)) list.splice(i, 1);
};

/** chooses whether students see one item (changes `v`, storing it only if it differs from what holds anyway) */
export function setSeen(v: Visibility, item: string, seen: boolean) {
    drop(v.hide, x => x === item); drop(v.show, x => x === item);
    if (seen !== sees(v, item)) (seen ? v.show : v.hide).push(item);
}

/** "hide all" of an owner, on or off; its single choices are cleared */
export function setHideAll(v: Visibility, owner: string, on: boolean) {
    const theirs = (x: string) => x === owner || x.startsWith(`${owner}/`);
    drop(v.hide, theirs); drop(v.show, theirs);
    if (on) v.hide.push(owner);
}

/**
 * Whether a page at level `viewer` shows an item. `declared` is the level it was declared with, `overrides` those a
 * page or lesson gives instead; an item in `v.show` is shown at any level. True values have no level.
 */
export function inLevel(item: string, viewer: Level, declared?: Level, overrides: Record<string, Level> = {}, v?: Visibility): boolean {
    return isTruth(item) || !!v?.show.includes(item) || LEVELS.indexOf(overrides[item] ?? declared ?? "basic") <= LEVELS.indexOf(viewer);
}
