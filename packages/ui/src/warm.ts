// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Runs models up to the point where their plots mean something, a slice at a time so the page stays responsive. */

/**
 * o: {pending() -> whether more is needed, step() (one piece of it), progress() -> [done, total], report(text),
 * label (before the percentage), budget (ms per slice), done()}. Returns a function that starts it, if not running.
 */
export function warmer(o: {
    pending(): boolean; step(): void; progress(): [number, number]; report(text: string): void; done(): void;
    label?: string; budget?: number;
}) {
    let timer: ReturnType<typeof setTimeout> | 0 = 0;
    const slice = () => {
        const t0 = performance.now();
        while (o.pending() && performance.now() - t0 < (o.budget ?? 70)) o.step();
        if (o.pending()) {
            const [done, total] = o.progress();
            o.report(`(${o.label ?? "settling"}: ${Math.round(100 * done / total)} %)`);
            timer = setTimeout(slice);
        } else { timer = 0; o.report(""); o.done(); }
    };
    return () => { timer ||= setTimeout(slice); };
}
