// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Block, Stage, Description } from "./block";
import type { Frame, Scene } from "./meta";
import { toScene } from "./scene";
import { Probe } from "./probe";
import type { PsdScene, PsdBand } from "./psd";

interface Node {
    id: string;
    block: Block;
    inputs: string[];
    last?: Scene;
    probes: Probe[];
}

/**
 * A directed acyclic graph of blocks. Nodes can only reference inputs that already exist, so
 * insertion order is a valid evaluation order. Every chunk is pushed through all nodes in turn.
 */
export class Graph {
    private nodes = new Map<string, Node>();
    private order: Node[] = [];

    add(id: string, block: Block, inputs: string[] = []): this {
        if (this.nodes.has(id)) throw new Error(`Graph: duplicate node '${id}'`);
        const C = block.constructor as typeof Block;
        if (inputs.length < C.minIn || inputs.length > C.maxIn) {
            throw new Error(`Graph: '${id}' (${C.name}) takes ${C.minIn === C.maxIn ? C.minIn : `${C.minIn}-${C.maxIn}`} input(s), got ${inputs.length}`);
        }
        for (const i of inputs) if (!this.nodes.has(i)) throw new Error(`Graph: '${id}' input '${i}' does not exist (add it first)`);
        const node: Node = { id, block, inputs, probes: [] };
        this.nodes.set(id, node);
        this.order.push(node);
        return this;
    }

    /** add blocks in series; the first may be a source. Returns the ids. Entries are `block` or `[id, block]`. */
    chain(blocks: Array<Block | [string, Block]>, from?: string): string[] {
        const ids: string[] = [];
        let prev = from;
        blocks.forEach((entry, i) => {
            const [id, block] = Array.isArray(entry) ? entry : [`${(entry.constructor as typeof Block).name}${this.nodes.size}`, entry];
            const C = block.constructor as typeof Block;
            this.add(id, block, C.minIn === 0 ? [] : (prev ? [prev] : []));
            ids.push(id); prev = id;
            void i;
        });
        return ids;
    }

    has(id: string) { return this.nodes.has(id); }
    ids(): string[] { return this.order.map(n => n.id); }
    block(id: string): Block { return this.node(id).block; }
    private node(id: string): Node {
        const n = this.nodes.get(id);
        if (!n) throw new Error(`Graph: no node '${id}'`);
        return n;
    }

    setParam(id: string, name: string, value: number | boolean | string): this {
        this.node(id).block.set(name, value);
        return this;
    }

    /** attach a probe to a node's output */
    probe(id: string, capacity?: number): Probe {
        const p = new Probe(capacity);
        this.node(id).probes.push(p);
        return p;
    }

    /** most recent output of a node */
    output(id: string): Scene | undefined { return this.node(id).last; }

    /** push one chunk of `n` source samples through the graph */
    step(n: number): void {
        for (const node of this.order) {
            const ins = node.inputs.map(i => this.nodes.get(i)!.last!);
            const out = toScene(node.block.process(ins, n));
            node.last = out;
            for (const p of node.probes) p.push(out);
        }
    }

    /** run `total` samples in chunks of `chunk` */
    run(total: number, chunk = 4096): void {
        for (let done = 0; done < total; done += chunk) this.step(Math.min(chunk, total - done));
    }

    /**
     * Analytic spectra at every node (no samples are generated and streaming state is untouched), using the current
     * parameters. Turn a node's result into plot data with `psdSpectrum`.
     */
    spectrum(bins = 1024): Map<string, PsdScene> {
        const out = new Map<string, PsdScene>();
        for (const node of this.order) out.set(node.id, node.block.psd(node.inputs.map(i => out.get(i)!), bins));
        return out;
    }

    reset(): void {
        for (const node of this.order) { node.block.reset(); delete node.last; for (const p of node.probes) p.clear(); }
    }
}

/** blocks in series, usable as a single block */
export class Chain extends Stage {
    constructor(readonly blocks: Stage[]) { super(); }
    process1(frame: Frame): Frame[] {
        let scene: Frame[] = [frame];
        for (const b of this.blocks) scene = b.process([scene]);
        return scene;
    }
    reset() { for (const b of this.blocks) b.reset(); }
    override psd1(band: PsdBand): PsdBand[] {
        let scene: PsdBand[] = [band];
        for (const b of this.blocks) scene = b.psd([scene], band.signal.length);
        return scene;
    }
    describe(): Description {
        return { name: "Chain", summary: this.blocks.map(b => b.describe().name).join(" -> ") };
    }
}
