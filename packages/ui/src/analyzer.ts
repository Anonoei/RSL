// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* What a spectrum analyzer adds to a trace: markers placed by the viewer, and the largest and mean values since a hold began. */
import type { Segment, SpectrumView } from "./views";

/** what has been kept since a hold began; empty until the first sweep */
interface Hold { count?: number; max?: Segment[]; power?: Float64Array[] }

const same = (a: Segment[], b: Segment[]) => a.length === b.length && a.every((s, k) => { const t = b[k]!.freq; return s.freq.length === t.length && s.freq[0] === t[0] && s.freq[s.freq.length - 1] === t[t.length - 1]; });

/** the state one canvas keeps */
export function analyzer() {
    let marks: number[] = [], hold: Hold | null = null, title = "";
    /** adds a sweep to the hold; a different span or plot starts it again */
    const sweep = (view: SpectrumView) => {
        if (title !== view.title) { title = view.title; marks = []; hold = null; return; }
        if (!hold) return;
        if (!hold.max || !same(hold.max, view.segments)) {
            hold = { count: 0, max: view.segments.map((s) => ({ freq: s.freq, dbmPerHz: Float64Array.from(s.dbmPerHz) })),
                power: view.segments.map((s) => new Float64Array(s.dbmPerHz.length)) };
        }
        hold.count!++;
        const max = hold.max!, power = hold.power!;
        view.segments.forEach((s, k) => s.dbmPerHz.forEach((v: number, i: number) => {
            const m = max[k]!.dbmPerHz as Float64Array;
            m[i] = Math.max(m[i]!, v);
            power[k]![i]! += 10 ** (v / 10);
        }));
    };
    return {
        sweep,
        /** a third marker starts over with none */
        mark(hz: number) { marks = marks.length < 2 ? [...marks, hz] : []; },
        /** takes back the marker that the first click of a double click placed, and starts or ends a hold */
        toggleHold() { marks = marks.slice(0, -1); hold = hold ? null : {}; },
        /** the view with what has been added to it */
        dress(view: SpectrumView): SpectrumView {
            const held = hold?.count ? { count: hold.count, max: hold.max!,
                mean: hold.max!.map((s, k) => ({ freq: s.freq, dbmPerHz: Float64Array.from(hold!.power![k]!, (p) => 10 * Math.log10(p / hold!.count!)) })) } : null;
            return { ...view, marks, held };
        },
    };
}
