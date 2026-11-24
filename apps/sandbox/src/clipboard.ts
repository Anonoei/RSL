// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Copying blocks of a graph document: the blocks, the wires between them, their 10 MHz wires, and any group copied whole. */
import { GraphDoc, NodeDoc, EdgeDoc, OscDoc, GroupDoc } from "./doc";

export interface Clip { nodes: NodeDoc[]; edges: EdgeDoc[]; osc: OscDoc[]; groups: GroupDoc[] }

export function copyNodes(doc: GraphDoc, ids: string[]): Clip {
    const set = new Set(ids), inside = (e: { from: string; to: string }) => set.has(e.from) && set.has(e.to);
    const whole = (g: GroupDoc) => doc.nodes.some(n => n.group === g.id) && doc.nodes.every(n => n.group !== g.id || set.has(n.id));
    return structuredClone({ nodes: doc.nodes.filter(n => set.has(n.id)), edges: doc.edges.filter(inside), // a reference source serves as many units as are wired to it: a copy stays on the one the original is on
        osc: (doc.osc ?? []).filter(e => inside(e) || (e.input === "ref" && set.has(e.to))), groups: doc.groups.filter(whole) });
}

/** adds the copy with names of its own, its top left corner at `at`; returns the new block names */
export function pasteNodes(doc: GraphDoc, clip: Clip, at: { x: number; y: number }): string[] {
    const taken = new Set([...doc.nodes.map(n => n.id), ...doc.groups.map(g => g.id)]);
    const name = (old: string) => {
        const base = old.replace(/\d+$/, "") || old;
        let k = 2;
        while (taken.has(`${base}${k}`)) k++;
        taken.add(`${base}${k}`);
        return `${base}${k}`;
    };
    const ids = new Map(clip.nodes.map(n => [n.id, name(n.id)])), groups = new Map(clip.groups.map(g => [g.id, name(g.id)]));
    const x0 = Math.min(...clip.nodes.map(n => n.x)), y0 = Math.min(...clip.nodes.map(n => n.y));
    for (const g of clip.groups) doc.groups.push({ ...g, id: groups.get(g.id)! });
    for (const n of clip.nodes) {
        const { group, ...rest } = structuredClone(n), to = group && groups.get(group);
        doc.nodes.push({ ...rest, ...(to ? { group: to } : {}), id: ids.get(n.id)!, x: at.x + n.x - x0, y: at.y + n.y - y0 });
    }
    const wire = <T extends { from: string; to: string }>(e: T): T => ({ ...e, from: ids.get(e.from)!, to: ids.get(e.to)! });
    doc.edges.push(...clip.edges.map(wire));
    // wires into a block with several inputs close up where one was not copied
    for (const id of ids.values()) doc.edges.filter(e => e.to === id).sort((a, b) => a.port - b.port).forEach((e, k) => { e.port = k; });
    const here = new Set(doc.nodes.map(n => n.id));
    const osc = clip.osc.map(e => ({ ...e, from: ids.get(e.from) ?? e.from, to: ids.get(e.to)! })).filter(e => here.has(e.from));
    if (osc.length) (doc.osc ??= []).push(...osc);
    return [...ids.values()];
}
