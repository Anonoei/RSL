// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** A scenario: a graph, the task that goes with it, and what a student may change. */
import type { Goal, Level, Visibility } from "@rsl/block";
import { sees } from "@rsl/block";
import type { GraphDoc, EdgeDoc } from "./doc";

export interface Lesson { title: string; task: string; background?: string; hints?: string[]; goal?: Goal }

export interface Policy extends Visibility {
    /** free: blocks and wires can be added and removed; params: only settings can change; fixed: the graph is just watched */
    structure: "free" | "params" | "fixed";
    /** the block types that may be added (null: any) */
    palette: string[] | null;
    /** locked: a node id (the block and its settings), "node.param", "link.param" or "reference.param" */
    lock: string[];
    /** what students do not see: items ("owner/kind/name"), and owners that are hidden as a whole */
    hide: string[];
    /** items students see although their owner is hidden, or although they are true values */
    show: string[];
    /** nodes worth a look */
    highlight: string[];
    /** how much the page shows unless the address asks otherwise (default "basic") */
    level?: Level;
    /** the highest level a student may switch to (default: any) */
    maxLevel?: Level;
    /** levels of items that differ from those declared */
    levels?: Record<string, Level>;
}

/** `layout` is the arrangement of the page that the instructor chose for students: a layout of @rsl/ui (not checked here) */
export interface Scenario { id: string; doc: GraphDoc; lesson: Lesson; policy: Policy; layout?: unknown }

export const openPolicy = (): Policy => ({ structure: "free", palette: null, lock: [], hide: [], show: [], highlight: [] });

/** the rules, as functions of the policy; an instructor is never held to them */
export function rules(policy: Policy, instructor = false) {
    const locked = (id: string) => policy.lock.includes(id);
    const free = instructor || policy.structure === "free", watch = policy.structure === "fixed";
    const editable = (...items: string[]) => instructor || !(watch || items.some(locked));
    const seen = (item: string) => sees(policy, item, instructor);
    /** a setting can be changed if it is not locked, and not hidden */
    const setting = (owner: string, name: string) => seen(`${owner}/setting/${name}`);
    return {
        canEditParam: (node: string, param: string) => setting(node, param) && editable(node, `${node}.${param}`),
        canEditLink: (param: string) => setting("@link", param) && editable(`link.${param}`),
        canEditReference: (param: string) => setting("@reference", param) && editable(`reference.${param}`),
        canAdd: (type: string) => free && (policy.palette === null || policy.palette.includes(type)),
        /** removing a block also removes its wires, so a block wired to a locked one stays */
        canRemove: (node: string, edges: Pick<EdgeDoc, "from" | "to">[] = []) => free && (instructor || !(locked(node)
            || edges.some(e => (e.from === node && locked(e.to)) || (e.to === node && locked(e.from))))),
        canRewire: (edge: Pick<EdgeDoc, "from" | "to">) => free && !locked(edge.to) && !locked(edge.from),
        isLocked: locked,
        sees: seen,
        /** whether a node is under "hide all" with none of its settings allowed back */
        settingsHidden: (node: string) => !instructor && policy.hide.includes(node) && !policy.show.some(x => x.startsWith(`${node}/setting/`)),
        /** whether the scenario itself keeps this item from the viewer (a true value hidden only by default is not that) */
        chosenHidden: (item: string) => !instructor && !policy.show.includes(item) && (policy.hide.includes(item) || policy.hide.includes(item.slice(0, item.indexOf("/")))),
        /** whether this viewer is kept from anything the scenario chooses to hide */
        hidesSome: !instructor && policy.hide.length > 0,
    };
}

/** whether any of a node's settings is locked (to mark the block) */
export function partlyLocked(policy: Policy, node: string): boolean {
    return policy.lock.some(l => l.startsWith(`${node}.`));
}
