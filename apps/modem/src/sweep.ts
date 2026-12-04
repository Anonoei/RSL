// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import type { Values, View } from "./types";

export interface Point { ebn0: number; esn0: number; errors: number; bits: number; done: boolean }
/** the points of a curve, with the set-up they are of */
export type Points = Point[] & { setup?: Values };
import { create } from "./model";

// ------------------------------------------------------------ the measured BER curve
/**
 * Measures the bit error ratio of a set-up at a row of Eb/N0 values, one link at a time and a step at a time. A point
 * is finished after `errors` wrong bits or `bits` compared ones.
 */
export function sweep({ ebn0 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12], errors = 100, bits = 200000 } = {}) {
    let key = "", at = 0, points: Points = [], run: ReturnType<typeof create> | null = null;
    /** `values`: the set-up; `offset`: its Es/N0 setting less the Eb/N0 that gives. A changed set-up starts again */
    const follow = (values: Values, offset: number) => {
        // (the offset is partly measured, so it jitters)
        const now = JSON.stringify({ ...values, "chan.esn0Db": 0 });
        if (now === key && Math.abs(offset - at) < 0.3) return;
        key = now; at = offset; run = null;
        points = ebn0.map((e) => ({ ebn0: e, esn0: e + offset, errors: 0, bits: 0, done: false })).filter((p) => p.esn0 >= 0 && p.esn0 <= 60) as Points;
        points.setup = { ...values };
    };
    /** takes one processing step of the point being measured; false once there is nothing left to do */
    const step = () => {
        const p = points.find((x) => !x.done);
        if (!p) return false;
        run ??= create({ ...points.setup, "chan.esn0Db": p.esn0 });
        run.run(1);
        if (run.steps > 16) {
            ({ errors: p.errors, bits: p.bits } = run.blocks.ber.stats);
            // a point that never finds its frames is given up
            if (p.errors >= errors || p.bits >= bits || run.steps > 400) { p.done = true; run = null; }
        }
        return true;
    };
    return { follow, step, get points() { return points; } };
}
/** the points measured so far as dots on the view of BER against Eb/N0 */
export function withMeasured(views: View[], points: Points) {
    const found = points.filter((p) => p.errors > 0);
    return views.map((v) => v.id !== "theory" || !points.length ? v : {
        ...v, title: `BER against Eb/N0 (line: uncoded theory; dots: measured, ${points.filter((p) => p.done).length}/${points.length} done)`,
        dots: { x: [...found.map((p) => p.ebn0), ...(v.dots?.x ?? [])], y: [...found.map((p) => Math.log10(p.errors / p.bits)), ...(v.dots?.y ?? [])] },
        dotSize: 3.5, labels: v.dots ? [{ x: v.dots.x[0], y: v.dots.y[0], text: "this link" }] : [],
    });
}
