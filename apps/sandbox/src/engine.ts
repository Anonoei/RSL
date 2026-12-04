// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * The engine the sandbox page runs, here or in a worker: the running graph and its pinned copy, behind methods that take
 * and return only what can be posted. The page keeps the document and the scenario's rules, and sends with each request
 * what it is showing.
 */
import { Goal, Level } from "@rsl/block";
import { apply } from "@rsl/content";
import { addContent } from "./content";
import { build, Built, GraphDoc, ioOf, oscillatorLock, referenceStatus } from "./doc";
import { GoalWatch } from "./goals";
import { typeOf, Value } from "./registry";
import { Policy, rules } from "./scenario";
import { columnViews, inputViews, nodeViews, readings, View } from "./views";
import { atLevel, itemsOf, truths } from "./visibility";

/** what the page now shows, for the engine to compute */
export interface Request {
    doc: GraphDoc;
    policy: Policy;
    level: Level;
    privileged: boolean;
    goal: Goal | null;
    selected: string | null;
    passband: boolean;
    /** the plots of the whole graph (its readings come anyway) */
    overview: boolean;
    /** blocks whose cards are on screen */
    cards: string[];
    /** every block's readings and true values, in this order; null while they are not on screen */
    all: string[] | null;
    /** owners of the instructor's list of what students see */
    owners: string[];
}

type Rows = [string, string, string][];
/** the readings of one block, with those of the pinned run */
export interface Table { id: string; rows: Rows; theirs: Rows | null }
type Column = "in" | "out";

/** everything the page shows of the running graphs */
export interface Frame {
    error: { node: string | null; message: string } | null;
    station: string;
    /** the 10 MHz and lock state of each block that has one */
    units: Record<string, { reference: ReturnType<typeof referenceStatus>; lock: ReturnType<typeof oscillatorLock> }>;
    truths: Record<string, [string, string, string][]>;
    /** per column: the ids of what it would show, what this viewer sees of it, and the pinned run's */
    columns: Record<Column, { all: string[]; views: View[]; theirs: View[]; tables: Table[] }> | null;
    /** the selected block; null if there is none to show */
    node: { into: { from: string; views: View[] }[]; theirsIn: View[]; out: View[]; theirsOut: View[]; made: boolean; tables: Table[] } | null;
    cards: Record<string, [View | undefined, View | undefined]>;
    all: { tables: Table[]; truths: [string, string][] } | null;
    items: Record<string, ReturnType<typeof itemsOf>>;
    goal: { state: string; heldS: number; bits: number | undefined } | null;
}

type Run = Built & { chunks: number };

export function engine() {
    // content files queued where this runs (a worker has its own)
    apply(addContent);
    let built: Run | null = null, pinned: Run | null = null;
    let watch: GoalWatch | null = null, goalText = "";
    const make = (doc: GraphDoc): Run => Object.assign(build(doc), { chunks: 0 });
    const running = () => [built, pinned].filter((b): b is Run => !!b && !b.error);
    const cold = () => running().filter((b) => b.chunks < b.run.warm!);

    function frame(r: Request, b: Run): Frame {
        const doc = r.doc, goal = r.goal ?? undefined;
        const allowed = rules(r.policy, r.privileged);
        const sees = (item: string) => allowed.sees(item) && atLevel(doc, r.policy, item, r.level, goal);
        const opts = { passband: r.passband, sees };
        const label = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
        /** a block with nothing for this viewer to see has no table */
        // (a request made just before a rebuild can name blocks the graph does not have)
        const tables = (ids: string[], owner?: string): Table[] => ids.filter((id) => b.blocks.has(id)).flatMap((id) => {
            const viewer = { sees, ...(owner && { owner }) }, rows = readings(b, id, viewer);
            return rows.length ? [{ id, rows, theirs: pinned?.blocks.has(id) ? readings(pinned, id, viewer) : null }] : [];
        });
        const has = (id: string) => !!pinned?.blocks.has(id);

        const io = ioOf(doc);
        const column = (col: Column) => {
            const ids = col === "in" ? io.inputs : io.outputs, node = ids[0], plots = r.overview && !!node;
            return {
                all: plots ? columnViews(b, col, { passband: r.passband }).map((v) => v.id) : [],
                views: plots ? columnViews(b, col, opts) : [],
                theirs: plots && has(node!) ? columnViews(pinned!, col, opts) : [],
                tables: tables(ids, `@${col}`),
            };
        };

        let node: Frame["node"] = null;
        const selected = r.selected, n = doc.nodes.find((x) => x.id === selected);
        if (selected && n && b.blocks.has(selected)) {
            // an oscillator has no signal to plot
            const osc = typeOf(n.type)!.out === "osc";
            node = {
                into: osc ? [] : inputViews(b, selected, opts),
                theirsIn: !osc && has(selected) ? inputViews(pinned!, selected, opts).flatMap((x) => x.views) : [],
                out: osc ? [] : nodeViews(b, selected, "out", opts),
                theirsOut: !osc && has(selected) ? nodeViews(pinned!, selected, "out", opts) : [],
                // "nothing yet" is for a block that has put nothing out, not for one whose plots are hidden
                made: osc || nodeViews(b, selected, "out").length > 0,
                tables: tables([selected]),
            };
        }

        const cards: Frame["cards"] = {};
        for (const id of r.cards) {
            if (!b.blocks.has(id)) continue;
            const view = nodeViews(b, id, "out", opts)[0];
            cards[id] = [view, view && has(id) ? nodeViews(pinned!, id, "out", opts).find((v) => v.id === view.id) : undefined];
        }

        const units: Frame["units"] = {};
        for (const id of b.blocks.keys()) {
            const reference = referenceStatus(b, id), lock = oscillatorLock(b, id);
            if (reference || lock) units[id] = { reference, lock };
        }
        const owners = [...(selected ? [selected] : []), "@reference"];

        const text = r.goal ? JSON.stringify(r.goal) : "";
        if (text !== goalText) { goalText = text; watch = r.goal ? new GoalWatch(r.goal, () => built) : null; }
        const meter = r.goal?.conditions.find((c) => c.kind === "errorRate")?.node as string | undefined;

        return {
            error: b.error,
            station: b.shared.station.status().state,
            units,
            truths: Object.fromEntries(owners.map((o) => [o, truths(b, o, { sees })])),
            columns: { in: column("in"), out: column("out") },
            node,
            cards,
            all: r.all && {
                tables: tables(r.all),
                truths: r.all.filter((id) => b.blocks.has(id)).flatMap((id) => truths(b, id, { sees }).map(([name, value]): [string, string] => [`${label(id)}: ${name}`, value])),
            },
            items: Object.fromEntries(r.owners.map((owner) => [owner, itemsOf(b, doc, owner)])),
            goal: watch && { ...watch.update(), bits: (b.blocks.get(meter ?? "") as { stats?: { bits: number } } | undefined)?.stats?.bits },
        };
    }

    return {
        /** builds the graph from the document, or takes it down (null) */
        load(doc: GraphDoc | null) {
            built = null;
            watch?.reset();
            if (doc) built = make(doc);
        },
        setParam(id: string, name: string, value: Value) { built?.setParam(id, name, value); watch?.reset(); },
        setReference(name: string, value: Value) { built?.setReference(name, value); watch?.reset(); },
        pin(doc: GraphDoc) { pinned = make(doc); },
        unpin() { pinned = null; },
        reset() {
            for (const b of [built, pinned]) if (b) { b.reset(); b.chunks = 0; }
            watch?.reset();
        },
        describe(id: string) {
            const d = built?.blocks.get(id)?.describe?.();
            return d ? { summary: d.summary, equations: d.equations } : null;
        },
        addContent(file: object, name?: string) { addContent(file, name); },
        /**
         * Runs both graphs for `seconds` of simulated time, in chunks, giving up after `budget` ms, and returns
         * {got: the time run, warming: [done, total] or null, chunkSeconds, frame: once warm}.
         */
        tick(seconds: number, budget: number, request: Request) {
            const t0 = performance.now(), spent = () => performance.now() - t0;
            const idle = { got: 0, warming: null as [number, number] | null, chunkSeconds: null as number | null, frame: null as Frame | null };
            if (!built) return idle;
            while (cold().length && spent() < budget) { const b = cold()[0]!; b.step(); b.chunks++; }
            if (cold().length) {
                const both = running();
                return { ...idle, warming: [both.reduce((a, b) => a + Math.min(b.chunks, b.run.warm!), 0), both.reduce((a, b) => a + b.run.warm!, 0)] as [number, number] };
            }
            let got = 0;
            const slice = built.chunkSeconds() || 1e-3;
            while (seconds - got > 1e-12 && spent() < budget) {
                const t = Math.min(slice, seconds - got);
                for (const b of running()) b.advance(t);
                got += t;
            }
            return { got, warming: null, chunkSeconds: built.chunkSeconds(), frame: frame(request, built) };
        },
    };
}
