// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Shared by every canvas plot: theme colors, canvas set-up and the optional timing panel. */
const colors = new Map<string, string>();
// theme colors are read once: asking for the computed style on every use forces style recalculation
if (typeof window !== "undefined") {
    window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => colors.clear());
    // an explicit data-theme on the root (set by a host page) also changes them
    new MutationObserver(() => colors.clear()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}
export function css(name: string, fallback = "") {
    let v = colors.get(name);
    if (v === undefined) colors.set(name, v = getComputedStyle(document.documentElement).getPropertyValue(name).trim());
    return v || fallback;
}

export function setup(canvas: HTMLCanvasElement) {
    const dpr = window.devicePixelRatio || 1, r = canvas.getBoundingClientRect();
    const w = Math.max(60, Math.round(r.width)), h = Math.max(60, Math.round(r.height));
    // the backing store has whole pixels; setting its size reallocates it, so only do that when it changes
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
}

/** with ?perf=1 in the address, shows the smoothed time each named part takes; returns `fn` timed under `name` */
const readings = new Map<string, number>();
let panel: HTMLPreElement | null = null;
export function timed<A extends unknown[], R>(name: string, fn: (...args: A) => R): (...args: A) => R {
    if (new URLSearchParams(location.search).get("perf") !== "1") return fn;
    return (...args: A) => {
        const t0 = performance.now(), out = fn(...args), ms = performance.now() - t0;
        readings.set(name, readings.has(name) ? 0.9 * readings.get(name)! + 0.1 * ms : ms);
        if (!panel) {
            panel = document.body.appendChild(document.createElement("pre"));
            panel.style.cssText = "position:fixed;right:8px;bottom:8px;margin:0;padding:6px 10px;font-size:12px;background:#000c;color:#fff;border-radius:4px;pointer-events:none;z-index:10";
        }
        panel.textContent = [...readings].map(([k, v]) => `${k} ${v.toFixed(1)} ms`).join("\n");
        return out;
    };
}

/** a tick spacing of 1, 2 or 5 per decade that cuts `span` into about `target` parts */
export function niceStep(span: number, target = 6) {
    const raw = span / target, mag = 10 ** Math.floor(Math.log10(raw)), n = raw / mag;
    return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag;
}
