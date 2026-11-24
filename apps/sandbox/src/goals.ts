// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** What a sandbox goal can ask for: the condition kinds, how a running graph answers them, and a check of a goal. */
import { Condition, ErrorWindow, Evaluate, Goal, GoalState, GoalTracker, isGoal, ParamSpec, ReferenceStation } from "@rsl/block";
import { LinkFormat } from "@rsl/modem";
import { typeOf, Value } from "./registry";
import { Built, GraphDoc, referenceStatus } from "./doc";
import { measure } from "./measure";

export const CONDITION_KINDS = ["metric", "errorRate", "sync", "path", "source", "setting", "refLocked"] as const;
export const METRICS = ["powerDbm", "paprDb", "merDb", "cnDb"] as const;
export type Metric = typeof METRICS[number];

/** whether a signal can get from `from` to `to` without going through `without` */
function route(doc: GraphDoc, from: string, to: string, without?: string): boolean {
    const seen = new Set<string>(), next = [from];
    while (next.length) {
        const id = next.pop()!;
        if (id === without || seen.has(id)) continue;
        if (id === to) return true;
        seen.add(id);
        for (const e of doc.edges) if (e.from === id) next.push(e.to);
    }
    return false;
}

/** the present value of a setting: "block.setting", "link.setting" or "reference.setting" */
function setting(built: Built, target: string): unknown {
    const dot = target.indexOf("."), owner = target.slice(0, dot), name = target.slice(dot + 1);
    if (owner === "link") return built.doc.shared.link[name] ?? LinkFormat.params.find(p => p.name === name)?.default;
    if (owner === "reference") return built.shared.station.params[name];
    return built.blocks.get(owner)?.params[name];
}

/** answers a goal's conditions from a running graph */
export function evaluator(built: Built): Evaluate {
    const text = (v: unknown) => String(v), windows = new Map<Condition, ErrorWindow>();
    return (c, goal) => {
        switch (c.kind) {
            case "metric": {
                const v = measure(built, text(c.node), c.metric as Metric, typeof c.bandwidthHz === "number" ? c.bandwidthHz : undefined);
                return v === null ? null : c.op === ">" ? v > (c.value as number) : v < (c.value as number);
            }
            case "errorRate": {
                const meter = built.blocks.get(text(c.node)) as unknown as
                    { stats?: { bits: number; errors: number; lost: number }; inSync?: boolean } | undefined;
                if (!meter?.stats) return false;
                let w = windows.get(c);
                if (!w) windows.set(c, w = new ErrorWindow());
                const met = w.judge(meter.stats, c.max as number, goal.minBits ?? 1);
                return met && meter.inSync === false ? null : met;
            }
            case "packetLoss": {
                // packets counted since the last change of a setting
                const meter = built.blocks.get(text(c.node)) as unknown as { stats?: { good: number; corrupt: number; lost: number }; lossRatio?: number } | undefined;
                if (!meter?.stats) return false;
                const total = meter.stats.good + meter.stats.corrupt + meter.stats.lost;
                return total >= Number(c.minPackets ?? 1) && (meter.lossRatio ?? 1) <= Number(c.max);
            }
            case "sync": {
                const b = built.blocks.get(text(c.node)) as unknown as { locked?: boolean; params: Record<string, unknown> } | undefined;
                return !!b && b.params.enabled !== false && b.locked === true;
            }
            case "path": {
                const from = text(c.from), to = text(c.to);
                return route(built.doc, from, to) && (c.through as string[]).every(id => !route(built.doc, from, to, id));
            }
            case "source": return built.doc.edges.some(e => e.to === c.node && e.port === c.port && e.from === c.from);
            case "setting": return (c.in as unknown[]).includes(setting(built, text(c.target)));
            case "refLocked": return referenceStatus(built, text(c.node))?.state === "locked";
            default: return false;
        }
    };
}

/** what is wrong with a goal for this graph, in words; empty if nothing */
export function checkGoal(doc: GraphDoc, goal: unknown): string[] {
    if (!isGoal(goal)) return ["the goal is not complete: it needs conditions and a hold time"];
    const out: string[] = [];
    const typeIn = (id: unknown) => doc.nodes.find(n => n.id === id)?.type;
    const check = (c: Condition, what: string) => {
        const bad = (why: string) => out.push(`goal condition ${what} (${c.kind}): ${why}`);
        const block = (id: unknown) => typeIn(id) !== undefined || (bad(`there is no block '${String(id)}'`), false);
        const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
        switch (c.kind) {
            case "metric":
                if (!block(c.node)) return;
                if (!METRICS.includes(c.metric as Metric)) bad("unknown reading");
                else if (c.metric === "merDb" && typeIn(c.node) !== "Demapper") bad("only a demapper has an MER");
                if (c.bandwidthHz !== undefined && !(finite(c.bandwidthHz) && (c.bandwidthHz as number) > 0)) bad("the noise bandwidth has to be a number above 0");
                if (c.bandwidthHz !== undefined && c.metric !== "cnDb") bad("only carrier / noise has a noise bandwidth");
                if (c.op !== ">" && c.op !== "<") bad("needs above or below");
                if (!finite(c.value)) bad("the value has to be a number");
                return;
            case "errorRate":
                if (!block(c.node)) return;
                if (typeIn(c.node) !== "BerMeter") bad("only an error meter counts errors");
                if (!finite(c.max) || (c.max as number) < 0) bad("the largest error ratio has to be a number, 0 or more");
                return;
            case "packetLoss":
                if (!block(c.node)) return;
                if (typeIn(c.node) !== "PacketMeter" && typeIn(c.node) !== "Deframer") bad("only a packet meter or a deframer counts packets");
                if (!finite(c.max) || (c.max as number) < 0 || (c.max as number) > 1) bad("the largest loss has to be a ratio between 0 and 1");
                return;
            case "sync": if (block(c.node) && typeIn(c.node) !== "FrameSync") bad("only a frame synchronizer locks"); return;
            case "path":
                for (const id of [c.from, c.to, ...(Array.isArray(c.through) ? c.through : [])]) block(id);
                if (!Array.isArray(c.through) || !c.through.length) bad("needs the blocks to pass through");
                return;
            case "source":
                block(c.node); block(c.from);
                if (!Number.isInteger(c.port) || (c.port as number) < 0) bad("needs an input number");
                return;
            case "setting": {
                const target = String(c.target), dot = target.indexOf("."), owner = target.slice(0, dot), name = target.slice(dot + 1);
                const specs: ParamSpec[] | undefined = owner === "link" ? LinkFormat.params
                    : owner === "reference" ? ReferenceStation.params : typeOf(typeIn(owner) ?? "")?.params;
                if (!specs?.some(p => p.name === name)) bad(`there is no setting '${target}'`);
                if (!Array.isArray(c.in) || !c.in.length || !c.in.every((v: Value) => ["number", "boolean", "string"].includes(typeof v))) bad("needs the allowed values");
                return;
            }
            case "refLocked": if (block(c.node) && !typeOf(typeIn(c.node)!)?.usesReference) bad("that block does not take the reference"); return;
            default: bad("unknown kind of condition");
        }
    };
    goal.conditions.forEach((c, i) => check(c, String(i + 1)));
    return out;
}

/**
 * Follows a goal on whatever graph `built` gives at the moment, at its simulated time. A graph that is built again
 * (after a block or a link setting changed) starts the hold afresh.
 */
export class GoalWatch {
    private on: Built | null = null;
    private tracker: GoalTracker | null = null;
    constructor(readonly goal: Goal, private readonly built: () => Built | null) {}
    reset() { this.tracker?.reset(); }
    update(): { state: GoalState; heldS: number } {
        const b = this.built();
        if (!b) return { state: "checking", heldS: 0 };
        if (b !== this.on) { this.on = b; this.tracker = new GoalTracker(this.goal, evaluator(b)); }
        return this.tracker!.update(b.timeS());
    }
}
