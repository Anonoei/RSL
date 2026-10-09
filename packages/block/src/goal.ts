// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * A lesson's goal as plain data: conditions that all have to hold for a stretch of simulated time. What a condition
 * means is up to the page that evaluates it, so that a goal can travel in a scenario file.
 */
export interface Condition { kind: string; [arg: string]: unknown }

/** `holdS`: simulated seconds; `minBits`: bits an error rate has to be counted over before it says anything */
export interface Goal { conditions: Condition[]; holdS: number; minBits?: number }

/** true: met; false: not met; null: not yet known */
export type Evaluate = (c: Condition, goal: Goal) => boolean | null;
export type GoalState = "solved" | "unsolved" | "checking";

/** Follows a goal as a simulation runs. Any condition that is not met starts the hold again. */
export class GoalTracker {
    private since: number | null = null;
    constructor(readonly goal: Goal, private readonly evaluate: Evaluate) {}
    reset() { this.since = null; }
    /** the state at simulated time `timeS` */
    update(timeS: number): { state: GoalState; heldS: number } {
        let unknown = false;
        for (const c of this.goal.conditions) {
            const met = this.evaluate(c, this.goal);
            if (met === false) { this.since = null; return { state: "unsolved", heldS: 0 }; }
            if (met === null) unknown = true;
        }
        if (unknown) { this.since = null; return { state: "checking", heldS: 0 }; }
        // a time before the start of the hold means the simulation was restarted
        if (this.since === null || timeS < this.since) this.since = timeS;
        const heldS = timeS - this.since;
        return { state: heldS >= this.goal.holdS ? "solved" : "checking", heldS };
    }
}

const isCount = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** whether a value read from outside has the shape of a goal (its conditions are for the evaluating page to check) */
export function isGoal(x: unknown): x is Goal {
    const g = x as Goal;
    return !!g && Array.isArray(g.conditions) && g.conditions.length > 0
        && g.conditions.every(c => !!c && typeof c.kind === "string") && isCount(g.holdS) && (g.minBits === undefined || isCount(g.minBits));
}

/** the running counts of an error meter */
export interface ErrorCounts { bits: number; errors: number; lost: number }

/**
 * Whether an error ratio of at most `max` holds over at least `need` bits, with none lost. It is judged over the
 * stretch since the counts were last cleared (a meter gives a new object then). Errors in the first quarter of the
 * needed bits are taken for loops still pulling in: the stretch starts again after them. Later ones fail it until the
 * counts are cleared, so that a link with occasional errors cannot pass by waiting for a quiet spell.
 */
export class ErrorWindow {
    private counts: ErrorCounts | null = null;
    private from: ErrorCounts = { bits: 0, errors: 0, lost: 0 };
    private failed = false;
    judge(now: ErrorCounts, max: number, need: number): boolean | null {
        // (counts that run backwards were cleared in place)
        if (now !== this.counts || now.bits < this.from.bits) {
            this.counts = now; this.from = { bits: 0, errors: 0, lost: 0 }; this.failed = false;
        }
        if (this.failed) return false;
        const bits = now.bits - this.from.bits, enough = Math.max(need, 1);
        // more errors than the whole stretch may hold is a failure however few bits are in
        if (now.lost > this.from.lost || now.errors - this.from.errors > max * Math.max(bits, enough)) {
            if (bits <= enough / 4) this.from = { bits: now.bits, errors: now.errors, lost: now.lost };
            else this.failed = true;
            return false;
        }
        return bits < enough ? null : true;
    }
}
