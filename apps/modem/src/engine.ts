// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import type { Goal } from "@rsl/block";
import type { Reading, Request, Settings, Stat, Value, View } from "./types";

type Model = ReturnType<typeof create>;
/** everything the page shows of the running models; it is posted back from a worker */
export interface Frame {
    overview: View[] | null; pinnedOverview: View[]; stats: Stat[]; pinnedStats: Stat[] | null; truths: Reading[]; views: View[];
    pinnedViews: View[]; empty: boolean; stages: Record<string, [View | undefined, View | undefined]>;
    readings: { stages: Reading[]; truths: Reading[] } | null; items: Record<string, { item: string; kind: string; label: string }[]> | null;
    goal: { state: string; heldS: number; bits: number } | null;
}
import * as block from "@rsl/block";
import { atLevel, mainViews } from "./levels";
import { create } from "./model";
import { sweep, withMeasured } from "./sweep";

// ------------------------------------------------------------ the engine: what the page runs, here or in a worker
/**
 * The live run and the pinned one, behind methods that take and return only what can be posted to a worker. The page
 * keeps a model of its own, never run, for what depends on the settings alone.
 */
export function engine() {
    let model!: Model;
    let pinned: Model | null = null, held: Model | null = null, target: Settings | null = null;
    let tracker: ReturnType<Model["tracker"]> | null = null, goal: Goal | null = null;
    const curve = sweep();
    const WARM = 32;                                // steps run before the first picture, so the loops have settled
    const cold = () => [model, pinned].filter((m): m is Model => !!m && m.steps < WARM);

    /** everything the page shows of the running models */
    function frame(r: Request) {
        const { see, privileged, context, stage, passband } = r;
        const allowed = (item: string) => block.sees(see, item, privileged);
        const viewer = { sees: (item: string) => allowed(item) && atLevel(item, context) }, all = { sees: () => true };
        const opts = { passband, sees: viewer.sees };
        const has = (m: Model | null, id: string) => !!m?.stages.some((s) => s.id === id);
        const out: Frame = {
            overview: r.overview ? model.overview(viewer) : null, empty: false, pinnedOverview: r.overview && pinned ? pinned.overview(viewer) : [],
            stats: model.stats(viewer), pinnedStats: pinned ? pinned.stats(viewer) : null,
            truths: model.truths(stage, viewer),
            views: mainViews(model.views(stage, opts), stage, context),
            pinnedViews: has(pinned, stage) ? pinned!.views(stage, opts) : [],
            stages: {}, readings: null, items: null, goal: null,
        };
        // "nothing yet" is for a stage that has made no plots, not for one whose plots are hidden
        out.empty = !out.views.length && !model.views(stage, { passband, ...all }).length;
        for (const id of r.cards) {
            const view = model.views(id, opts)[0];
            out.stages[id] = [view, view && has(pinned, id) ? pinned!.views(id, opts).find((v) => v.id === view.id) : undefined];
        }
        if (r.readings) {
            out.readings = {
                stages: model.stageReadings(viewer),
                truths: model.stages.flatMap((s) => model.truths(s.id, viewer).map(([label, value, item]): Reading => [`${s.label}: ${label}`, value, item])),
            };
        }
        if (r.owners) out.items = Object.fromEntries(r.owners.map((owner) => [owner, model.items(owner)]));
        if (goal) out.goal = { ...tracker!.update(), bits: model.blocks.ber.stats.bits };
        return out;
    }

    return {
        /** o: {live, lock, override, a: the second run's settings or null, goal} */
        load(o: { live: Settings; lock: string[]; override: boolean; a?: Settings | null; goal?: Goal | null }) {
            model = create(o.live, { lock: o.lock, override: o.override });
            target = o.a ?? null; pinned = o.a ? create(o.a) : null; held = null;
            goal = o.goal ?? null; tracker = goal ? model.tracker(goal) : null;
        },
        set: (id: string, v: Value) => { model.set(id, v); },
        setLock: (id: string, on: boolean) => { model.setLock(id, on); },
        pin(values: Settings) { if (pinned && target) held = pinned; pinned = create(values); },
        unpin() { pinned = null; },
        /** a hidden target is held, so that showing it again needs no new settling */
        target(show: boolean) {
            if (show) { pinned = held ?? create(target ?? {}); held = null; }
            else { held = pinned; pinned = null; }
        },
        /**
         * Runs both models for `seconds` of modem time, in slices, giving up after `budget` ms, and returns
         * {got: the modem time run, warming: [done, total] or null, frame: for `request`, once warm}.
         */
        tick(seconds: number, budget: number, request: Request | null) {
            const t0 = performance.now(), spent = () => performance.now() - t0;
            while (cold().length && spent() < budget) cold()[0]!.run(1);
            if (cold().length) {
                const both = [model, pinned].filter((m): m is Model => !!m);
                return { got: 0, warming: [both.reduce((a, m) => a + Math.min(m.steps, WARM), 0), WARM * both.length], frame: null };
            }
            let got = 0;
            const slice = model.stepSeconds / 4;
            while (seconds - got > 1e-12 && spent() < budget) {
                const t = Math.min(slice, seconds - got);
                model.advance(t); pinned?.advance(t);
                got += t;
            }
            const picture = request ? frame(request) : null;
            // at the bit errors, part of the budget goes to measuring the curve of this set-up
            if (picture && request!.stage === "ber" && request!.context.level !== "basic" && model.values["chan.noise"]) {
                curve.follow(model.values, model.values["chan.esn0Db"] - model.ebn0Db);
                const from = spent();
                while (spent() - from < 0.3 * budget && curve.step()) if (!budget) break;
                picture.views = withMeasured(picture.views, curve.points);
            }
            return { got, warming: null, frame: picture };
        },
    };
}
