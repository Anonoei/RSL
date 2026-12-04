// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// @ts-check
/* What a spectrum analyzer adds to a trace: markers placed by the viewer, and the largest and mean values since a hold began. */

const same = (a, b) => a.length === b.length && a.every((s, k) => s.freq.length === b[k].freq.length && s.freq[0] === b[k].freq[0] && s.freq[s.freq.length - 1] === b[k].freq[b[k].freq.length - 1]);

/** the state one canvas keeps */
export function analyzer() {
    let marks = [], hold = null, title = "";
    /** adds a sweep to the hold; a different span or plot starts it again */
    const sweep = (view) => {
        if (title !== view.title) { title = view.title; marks = []; hold = null; return; }
        if (!hold) return;
        if (!hold.max || !same(hold.max, view.segments)) {
            hold = { count: 0, max: view.segments.map((s) => ({ freq: s.freq, dbmPerHz: Float64Array.from(s.dbmPerHz) })),
                power: view.segments.map((s) => new Float64Array(s.dbmPerHz.length)) };
        }
        hold.count++;
        view.segments.forEach((s, k) => s.dbmPerHz.forEach((v, i) => {
            hold.max[k].dbmPerHz[i] = Math.max(hold.max[k].dbmPerHz[i], v);
            hold.power[k][i] += 10 ** (v / 10);
        }));
    };
    return {
        sweep,
        /** a third marker starts over with none */
        mark(hz) { marks = marks.length < 2 ? [...marks, hz] : []; },
        /** takes back the marker that the first click of a double click placed, and starts or ends a hold */
        toggleHold() { marks = marks.slice(0, -1); hold = hold ? null : {}; },
        /** the view with what has been added to it */
        dress(view) {
            const held = hold?.count ? { count: hold.count, max: hold.max,
                mean: hold.max.map((s, k) => ({ freq: s.freq, dbmPerHz: Float64Array.from(hold.power[k], (p) => 10 * Math.log10(p / hold.count)) })) } : null;
            return { ...view, marks, held };
        },
    };
}
