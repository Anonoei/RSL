// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Canvas plots for stage views: spectrum, time series, constellation, eye, pattern. No dependencies. */
import { css, setup, niceStep } from "./plot-core";
import type { Numbers, PlotCanvas, Point, Segment, View, WaterfallView } from "./views";

type Span = [number, number];
/** [size, name] */
type Unit = [number, string];
interface FrameOptions { title?: string | undefined; xlabel?: string | undefined; ylabel?: string | undefined; ystep?: number | undefined }
interface Mapping { X(x: number): number; Y(y: number): number }
interface Frame extends Mapping {
    m: { l: number; r: number; t: number; b: number };
    pw: number;
    ph: number;
    invX(px: number): number;
    restore(): void;
}
export interface Cut {
    x?: Numbers; y?: Numbers; angle?: Numbers; gain?: Numbers;
    marker: { x?: number; y?: number; angle?: number; gain?: number };
    reference?: Numbers; span?: number; title?: string; xlabel?: string; ylabel?: string;
}
type Draw<V> = (ctx: CanvasRenderingContext2D, w: number, h: number, view: V, pin: V | null, at?: Point) => void;
/** the live view, and the pinned one if there is one */
const present = <V>(view: V, pin: V | null): V[] => (pin ? [view, pin] : [view]);
const COLORS = ["#4fc3f7", "#ffb74d", "#81c784", "#e57373", "#ba68c8", "#4db6ac", "#fff176", "#f06292", "#90a4ae", "#a1887f"];
function fmt(v: number, step: number) {
    if (Math.abs(v) < step * 1e-6) v = 0;                      // tick positions accumulate rounding error
    if (v !== 0 && Math.abs(v) < 0.01) return v.toExponential(0);
    const d = Math.max(0, -Math.floor(Math.log10(step)) + 0);
    return v.toFixed(Math.min(d, 6));
}

/** breaks `text` into lines no wider than `width`, between words */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number) {
    const lines = [""];
    for (const word of text.split(" ")) {
        const last = lines[lines.length - 1]!, longer = last ? `${last} ${word}` : word;
        if (last && ctx.measureText(longer).width > width) lines.push(word); else lines[lines.length - 1] = longer;
    }
    return lines;
}

/** frame with grid/ticks; returns data->pixel mappers */
function frame(ctx: CanvasRenderingContext2D, w: number, h: number, xr: Span, yr: Span, o: FrameOptions = {}): Frame {
    // a narrow plot gives up the y label and some ticks to keep room for the data, and wraps its title
    const narrow = w < 260;
    ctx.font = "12px system-ui, sans-serif";
    const title = narrow ? wrap(ctx, o.title || "", w - 8).slice(0, 3) : [o.title || ""];
    const m = { l: narrow ? 34 : 58, r: narrow ? 8 : 12, t: 22 + 13 * (title.length - 1), b: 34 }, pw = w - m.l - m.r, ph = h - m.t - m.b;
    const fg = css("--fg", "#d8dee9"), grid = css("--grid", "#2b3340"), dim = css("--dim", "#8b95a5");
    const X = (x: number) => m.l + (x - xr[0]) / (xr[1] - xr[0]) * pw, Y = (y: number) => m.t + (1 - (y - yr[0]) / (yr[1] - yr[0])) * ph;
    ctx.font = "11px system-ui, sans-serif"; ctx.lineWidth = 1;
    const xs = niceStep(xr[1] - xr[0], Math.max(2, Math.min(6, Math.floor(pw / 40)))), ys = o.ystep || niceStep(yr[1] - yr[0], 5);
    ctx.strokeStyle = grid; ctx.fillStyle = dim; ctx.textBaseline = "top"; ctx.textAlign = "center";
    for (let x = Math.ceil(xr[0] / xs) * xs; x <= xr[1] + 1e-9; x += xs) {
        ctx.beginPath(); ctx.moveTo(X(x), m.t); ctx.lineTo(X(x), m.t + ph); ctx.stroke();
        ctx.fillText(fmt(x, xs), X(x), m.t + ph + 4);
    }
    ctx.textAlign = "right"; ctx.textBaseline = "middle";
    for (let y = Math.ceil(yr[0] / ys) * ys; y <= yr[1] + 1e-9; y += ys) {
        ctx.beginPath(); ctx.moveTo(m.l, Y(y)); ctx.lineTo(m.l + pw, Y(y)); ctx.stroke();
        ctx.fillText(fmt(y, ys), m.l - 5, Y(y));
    }
    ctx.strokeStyle = dim; ctx.strokeRect(m.l, m.t, pw, ph);
    ctx.fillStyle = fg; ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.font = "12px system-ui, sans-serif";
    const left = narrow ? 4 : m.l;
    title.forEach((line, i) => ctx.fillText(line, left, 4 + 13 * i, w - left - 4));
    ctx.fillStyle = dim; ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = "center";
    if (o.xlabel) ctx.fillText(o.xlabel, m.l + pw / 2, h - 14, w - 8);
    if (o.ylabel && !narrow) { ctx.save(); ctx.translate(11, m.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(o.ylabel, 0, 0); ctx.restore(); }
    ctx.save(); ctx.beginPath(); ctx.rect(m.l, m.t, pw, ph); ctx.clip();
    // invX is set by framed(), for the views that read out at the pointer
    return { X, Y, restore: () => ctx.restore(), m, pw, ph, invX: (px) => xr[0] + (px - m.l) / pw * (xr[1] - xr[0]) };
}

/** a filled circle drawn once per color and size, then copied: much faster than a path for every point */
const sprites = new Map<string, { image: HTMLCanvasElement; size: number }>();
function dots(ctx: CanvasRenderingContext2D, f: Mapping, x: Numbers, y: Numbers, color: string, r: number) {
    const dpr = window.devicePixelRatio || 1, key = `${color}|${r}|${dpr}`;
    let s = sprites.get(key);
    if (!s) {
        const size = Math.ceil(2 * r) + 2, image = document.createElement("canvas");
        image.width = image.height = Math.ceil(size * dpr);
        const c = image.getContext("2d")!, mid = image.width / 2;
        c.fillStyle = color; c.beginPath(); c.arc(mid, mid, r * dpr, 0, 2 * Math.PI); c.fill();
        sprites.set(key, s = { image, size: image.width / dpr });
    }
    const half = s.size / 2;
    for (let k = 0; k < x.length; k++) ctx.drawImage(s.image, f.X(x[k]!) - half, f.Y(y[k]!) - half, s.size, s.size);
}

function spectrum(canvas: HTMLCanvasElement, segs: Segment[], o: { title?: string } = {}) {
    const { ctx, w, h } = setup(canvas);
    if (!segs.length) { empty(ctx, w, h, "no signal at this point"); return; }
    let lo = Infinity, hi = -Infinity, ymax = -Infinity, ymin = Infinity;
    for (const s of segs) {
        lo = Math.min(lo, s.freq[0]!); hi = Math.max(hi, s.freq[s.freq.length - 1]!);
        for (const v of s.dbmPerHz) { if (v > ymax) ymax = v; if (v < ymin) ymin = v; }
    }
    const span = Math.max(hi - lo, 1), pad = segs.length > 1 ? span * 0.04 : 0;
    const unit: Unit = span >= 5e8 ? [1e9, "GHz"] : span >= 5e5 ? [1e6, "MHz"] : [1e3, "kHz"];
    const center = unit[0] >= 1e9 ? 0 : Math.floor(lo / unit[0]) * unit[0];
    const xr: Span = [(lo - pad - center) / unit[0], (hi + pad - center) / unit[0]];
    const top = Math.ceil((ymax + 5) / 10) * 10, bot = Math.max(top - 100, Math.floor((Math.max(ymin, top - 140)) / 10) * 10 - 10);
    const base = center ? ` from ${(center / 1e9).toFixed(4)} GHz` : "";
    const f = frame(ctx, w, h, xr, [bot, top], { title: o.title || "Spectrum (absolute RF)", xlabel: unit[1] + base, ylabel: "dBm/Hz" });
    segs.forEach((s, k) => {
        const color = COLORS[k % COLORS.length]!;
        ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.beginPath();
        for (let i = 0; i < s.freq.length; i++) { const x = f.X((s.freq[i]! - center) / unit[0]), y = f.Y(s.dbmPerHz[i]!); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
        ctx.stroke();
        if (segs.length > 1) {
            ctx.fillStyle = color; ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
            const pk = Math.max(...Array.from(s.dbmPerHz));
            ctx.fillText((s.label || "signal") + (s.inverted ? " (inv)" : ""), f.X((s.freq[Math.floor(s.freq.length / 2)]! - center) / unit[0]), Math.max(f.Y(pk) - 3, f.m.t + 12));
        }
    });
    f.restore();
}

function timeSeries(canvas: HTMLCanvasElement, t: Numbers, series: { name: string; y: Numbers }[], o: { title?: string; ylabel?: string } = {}) {
    const { ctx, w, h } = setup(canvas);
    if (!t.length) { empty(ctx, w, h, "no data"); return; }
    let ymax = 0;
    for (const s of series) for (const v of s.y) ymax = Math.max(ymax, Math.abs(v));
    ymax = (ymax || 1) * 1.1;
    const t0 = t[0]!, last = t[t.length - 1]!, scale: Unit = (last - t0) >= 1e-3 ? [1e3, "ms"] : [1e6, "us"];
    const xr: Span = [0, (last - t0) * scale[0]];
    const f = frame(ctx, w, h, xr, [-ymax, ymax], { title: o.title || "Time domain", xlabel: scale[1], ylabel: o.ylabel || "amplitude (sqrt W)" });
    series.forEach((s, k) => {
        ctx.strokeStyle = COLORS[k]!; ctx.lineWidth = 1.2; ctx.beginPath();
        for (let i = 0; i < t.length; i++) { const x = f.X((t[i]! - t0) * scale[0]), y = f.Y(s.y[i]!); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
        ctx.stroke();
        ctx.fillStyle = COLORS[k]!; ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText(s.name, f.m.l + 6 + k * 40, f.m.t + 4);
    });
    f.restore();
}

function constellation(canvas: HTMLCanvasElement, i: Numbers, q: Numbers, ideal?: Numbers | null, o: { title?: string } = {}) {
    const { ctx, w, h } = setup(canvas);
    if (!i || !i.length) { empty(ctx, w, h, "needs a symbol-rate signal"); return; }
    const side = Math.min(w, h), lim = 1.8;
    const f = frame(ctx, w, h, [-lim * w / side, lim * w / side], [-lim * h / side, lim * h / side], { title: o.title || "Constellation", xlabel: "I", ylabel: "Q" });
    dots(ctx, f, i, q, "rgba(79,195,247,0.45)", 1.8);
    if (ideal) { ctx.strokeStyle = "#ffb74d"; ctx.lineWidth = 1.2; for (let k = 0; k < ideal.length; k += 2) { ctx.beginPath(); ctx.arc(f.X(ideal[k]!), f.Y(ideal[k + 1]!), 5, 0, 6.2832); ctx.stroke(); } }
    f.restore();
}

function eye(canvas: HTMLCanvasElement, traces: { i: Numbers }[], len: number, o: { title?: string } = {}) {
    const { ctx, w, h } = setup(canvas);
    if (!traces || !traces.length) { empty(ctx, w, h, "needs a symbol-rate signal"); return; }
    let ymax = 0;
    for (const t of traces) for (const v of t.i) ymax = Math.max(ymax, Math.abs(v));
    ymax = (ymax || 1) * 1.1;
    const f = frame(ctx, w, h, [0, len - 1], [-ymax, ymax], { title: o.title || "Eye diagram (I)", xlabel: "samples", ylabel: "amplitude" });
    ctx.strokeStyle = "rgba(129,199,132,0.25)"; ctx.lineWidth = 1;
    for (const t of traces) { ctx.beginPath(); for (let k = 0; k < len; k++) { const x = f.X(k), y = f.Y(t.i[k]!); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke(); }
    f.restore();
}

/**
 * A gain curve with a marker: a dish cut {angle, gain, marker: {angle, gain}}, or any chart
 * {x, y, marker: {x, y}, reference?, span?, title, xlabel, ylabel}.
 */
function pattern(canvas: HTMLCanvasElement, cut: Cut | null | undefined, o: { title?: string } = {}) {
    const { ctx, w, h } = setup(canvas);
    if (!cut) { empty(ctx, w, h, "nothing to chart in this scenario"); return; }
    const xs = (cut.x || cut.angle)!, ys = (cut.y || cut.gain)!, span = cut.span || 60;
    const mx = (cut.marker.x ?? cut.marker.angle)!, my = (cut.marker.y ?? cut.marker.gain)!;
    let top = -Infinity;
    for (const v of ys) top = Math.max(top, v);
    if (cut.reference) for (const v of cut.reference) top = Math.max(top, v);
    top = Math.ceil((Math.max(top, my) + 3) / 10) * 10;
    const n = xs.length;
    const f = frame(ctx, w, h, [xs[0]!, xs[n - 1]!], [top - span, top], {
        title: o.title || cut.title || "Ground dish pattern", xlabel: cut.xlabel || "degrees off boresight, toward the satellite", ylabel: cut.ylabel || "dBi",
    });
    const line = (values: Numbers, color: string, width: number) => {
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
        for (let i = 0; i < n; i++) { const x = f.X(xs[i]!), y = f.Y(Math.max(values[i]!, top - span - 20)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
        ctx.stroke();
    };
    if (cut.reference) line(cut.reference, COLORS[2]!, 1);
    line(ys, COLORS[0]!, 1.4);
    ctx.fillStyle = COLORS[1]!; ctx.beginPath(); ctx.arc(f.X(mx), f.Y(Math.max(my, top - span + 1)), 4.5, 0, 6.2832); ctx.fill();
    f.restore();
}

function empty(ctx: CanvasRenderingContext2D, w: number, h: number, msg: string) {
    ctx.fillStyle = css("--dim", "#8b95a5"); ctx.font = "13px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(msg, w / 2, h / 2);
}

// ---------------------------------------------------------------- generic views (see apps/modem/src/model.ts)
/** what the legends call the run in the second color */
let compareName = "your copy";
export function setCompareName(name: string) { compareName = name; }
/** the two series colors: the live run and the pinned run it is compared with */
const live = () => css("--live", "#2a93cc"), pinned = () => css("--pin", "#c97a1e");
const extent = (arrays: Numbers[], pad = 0.05): Span => {
    let lo = Infinity, hi = -Infinity;
    for (const a of arrays) for (const v of a) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (!(hi > lo)) { lo = (Number.isFinite(lo) ? lo : 0) - 1; hi = lo + 2; }
    return [lo - pad * (hi - lo), hi + pad * (hi - lo)];
};
function legend(ctx: CanvasRenderingContext2D, f: Frame, items: [string, string][]) {
    ctx.font = "11px system-ui, sans-serif"; ctx.textBaseline = "middle"; ctx.textAlign = "left";
    let x = f.m.l + 8, y = f.m.t;
    for (const [label, color] of items) {
        const width = 28 + ctx.measureText(label).width;
        // an entry that does not fit beside the one before goes below it
        if (x > f.m.l + 8 && x + width - 12 > f.m.l + f.pw) { x = f.m.l + 8; y += 14; }
        ctx.fillStyle = color; ctx.fillRect(x, y + 8, 12, 3);
        ctx.fillStyle = css("--fg", "#d8dee9"); ctx.fillText(label, x + 16, y + 10);
        x += width;
    }
}
function line(ctx: CanvasRenderingContext2D, f: Mapping, x: Numbers, y: Numbers, color: string, width = 2) {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = "round"; ctx.beginPath();
    for (let i = 0; i < x.length; i++) { const px = f.X(x[i]!), py = f.Y(y[i]!); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.stroke();
}
/** crosshair readout at the pointer position `at` = {x, y} in canvas pixels */
function crosshair(ctx: CanvasRenderingContext2D, f: Frame, at: Point | undefined, text: (x: number) => string[]) {
    if (!at || at.x < f.m.l || at.x > f.m.l + f.pw || at.y < f.m.t || at.y > f.m.t + f.ph) return;
    ctx.strokeStyle = css("--dim", "#8b95a5"); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(at.x, f.m.t); ctx.lineTo(at.x, f.m.t + f.ph); ctx.stroke();
    const x = f.invX(at.x), lines = text(x);
    ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "top";
    const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 10, left = at.x + 8 + w > f.m.l + f.pw ? at.x - 8 - w : at.x + 8;
    ctx.fillStyle = css("--panel", "#181e28"); ctx.fillRect(left, f.m.t + 20, w, lines.length * 14 + 6);
    ctx.strokeRect(left, f.m.t + 20, w, lines.length * 14 + 6);
    ctx.fillStyle = css("--fg", "#d8dee9");
    lines.forEach((l, i) => ctx.fillText(l, left + 5, f.m.t + 24 + i * 14));
}
const nearest = (xs: Numbers, x: number) => { let b = 0; for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i]! - x) < Math.abs(xs[b]! - x)) b = i; return b; };
const short = (v: number) => Math.abs(v) >= 100 || Number.isInteger(v) ? v.toFixed(0) : v.toPrecision(3);

function framed(ctx: CanvasRenderingContext2D, w: number, h: number, xr: Span, yr: Span, view: FrameOptions) {
    return frame(ctx, w, h, xr, yr, { title: view.title, xlabel: view.xlabel, ylabel: view.ylabel, ystep: view.ystep });
}

/** the lines between the regions nearest to each point [i, q, ...] */
function boundaries(ctx: CanvasRenderingContext2D, f: Frame, points: Numbers, step = 3) {
    const cols = Math.floor(f.pw / step), rows = Math.floor(f.ph / step), x0 = f.X(0), y0 = f.Y(0), sx = f.X(1) - x0, sy = f.Y(1) - y0;
    const above = new Int16Array(cols).fill(-1);
    ctx.fillStyle = css("--dim", "#8b95a5");
    for (let r = 0; r < rows; r++) {
        const py = f.m.t + r * step, q = (py - y0) / sy;
        let left = -1;
        for (let c = 0; c < cols; c++) {
            const px = f.m.l + c * step, i = (px - x0) / sx;
            let best = Infinity, which = 0;
            for (let k = 0; k < points.length; k += 2) { const d = (i - points[k]!) ** 2 + (q - points[k + 1]!) ** 2; if (d < best) { best = d; which = k; } }
            if ((left >= 0 && left !== which) || (above[c]! >= 0 && above[c] !== which)) ctx.fillRect(px, py, 1.5, 1.5);
            above[c] = left = which;
        }
    }
}

type Draws = { [K in View["type"]]: Draw<Extract<View, { type: K }>> };
// the last four are added below
const draw = {
    line(ctx, w, h, view, pin, at) {
        if (view.noPin) pin = null;
        const all = present(view, pin);
        const xr = view.xRange || extent(all.flatMap(v => [...v.series.map(s => s.x), v.dots ? v.dots.x : []]), 0);
        const yr = view.yRange || extent(all.flatMap(v => [...v.series.map(s => s.y), v.dots ? v.dots.y : []]), 0.12);
        const f = framed(ctx, w, h, xr, yr, view);
        // two series of one run (I and Q) are told apart by weight; color tells the live run from the pinned one
        for (const [v, color] of [[pin, pinned()], [view, live()]] as const) {
            if (!v) continue;
            v.series.filter(s => !s.reference).forEach((s, k) => { ctx.globalAlpha = k ? 0.55 : 1; line(ctx, f, s.x, s.y, color, k ? 1.2 : 2); });
            ctx.globalAlpha = view.dotSize ? 1 : 0.35;
            if (v.dots) dots(ctx, f, v.dots.x, v.dots.y, color, view.dotSize || 1.5);
            ctx.globalAlpha = 1;
        }
        // the true value, dashed, over the live run's data
        const truth = () => css("--fg", "#d8dee9");
        for (const s of view.series.filter(s => s.reference)) {
            ctx.setLineDash([6, 4]); line(ctx, f, s.x, s.y, truth(), 1.4); ctx.setLineDash([]);
        }
        const items = view.series.filter(s => s.name).map((s, k): [string, string] => s.reference ? [`${s.name} (dashed)`, truth()] : [k ? `${s.name} (thin)` : s.name!, live()]);
        if (pin) legend(ctx, f, [["live", live()], [compareName, pinned()]]);
        else if (items.length > 1) legend(ctx, f, items);
        // names beside points of interest
        ctx.fillStyle = css("--fg", "#d8dee9"); ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
        for (const m of view.labels || []) { ctx.textAlign = m.left ? "right" : "left"; ctx.fillText(m.text, f.X(m.x) + (m.left ? -6 : 5), f.Y(m.y) - 3); }
        crosshair(ctx, f, at, (x) => {
            const out = [`x ${short(x)}`];
            for (const [v, tag] of [[view, ""], [pin, "A "]] as const) {
                if (v) for (const s of v.series) if (s.x.length) out.push(`${tag}${s.name || "y"} ${short(s.y[nearest(s.x, x)]!)}`);
            }
            return out;
        });
        f.restore();
    },
    spectrum(ctx, w, h, view, pin, at) {
        const segs = view.segments, all = [...segs, ...(pin ? pin.segments : [])];
        let lo = Infinity, hi = -Infinity, top = -Infinity;
        for (const s of all) { lo = Math.min(lo, s.freq[0]!); hi = Math.max(hi, s.freq[s.freq.length - 1]!); for (const v of s.dbmPerHz) top = Math.max(top, v); }
        // a canvas keeps its scale while the peak stays near the top of it: noise would otherwise flip it between two steps
        const canvas = ctx.canvas as PlotCanvas, peak = top, held = canvas.scale;
        top = held && held.title === view.title && peak <= held.top - 1 && peak >= held.top - 25 ? held.top : Math.ceil((peak + 5) / 10) * 10;
        canvas.scale = { title: view.title, top };
        const unit: Unit = hi - lo >= 5e5 ? [1e6, "MHz"] : [1e3, "kHz"];
        // a view may fix the level range and its grid, name the level's unit, and count the axis from `base` Hz
        const base = view.base || 0, level = view.ylabel || "dBm/Hz", X = (hz: number) => (hz - base) / unit[0];
        const f = framed(ctx, w, h, [X(lo), X(hi)], view.yRange || [top - 90, top], { title: view.title, ylabel: level, ystep: view.ystep,
            xlabel: base ? `${unit[1]} from ${(base / 1e6).toFixed(0)} MHz` : unit[1] });
        const x = (s: Segment) => Float64Array.from(s.freq, X);
        // published channel outlines {lo, hi (Hz), label} along the bottom
        ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        for (const o of view.outlines || []) {
            const x0 = f.X(X(o.lo)), x1 = f.X(X(o.hi));
            if (x1 < f.m.l || x0 > f.m.l + f.pw) continue;
            ctx.fillStyle = css("--mark", "#33405a"); ctx.fillRect(x0, f.m.t + f.ph - 14, x1 - x0, 14);
            if (x1 - x0 > 34) { ctx.fillStyle = css("--dim", "#8b95a5"); ctx.fillText(o.label, (x0 + x1) / 2, f.m.t + f.ph - 7); }
        }
        // another signal to read this one against {name, freq, dbmPerHz}, faint, under everything
        const behind = view.behind, faint = () => css("--dim", "#8b95a5");
        if (behind) line(ctx, f, x(behind), behind.dbmPerHz, faint(), 1);
        if (pin) for (const s of pin.segments) line(ctx, f, x(s), s.dbmPerHz, pinned(), 1.4);
        if (view.held) for (const s of view.held.max) line(ctx, f, x(s), s.dbmPerHz, css("--bad", "#e05555"), 1);
        // what the trace is made of {name, freq, dbmPerHz}, under it
        const partColors = [css("--fg", "#d8dee9"), css("--bad", "#e05555"), css("--dim", "#8b95a5")];
        (view.parts || []).forEach((p, k) => line(ctx, f, x(p), p.dbmPerHz, partColors[k % 3]!, 1.2));
        // frequencies of interest {hz, label}: a dashed line, named along the bottom
        for (const l of view.lines || []) {
            const px = f.X(X(l.hz));
            if (px < f.m.l || px > f.m.l + f.pw) continue;
            ctx.strokeStyle = css("--dim", "#8b95a5"); ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
            ctx.beginPath(); ctx.moveTo(px, f.m.t); ctx.lineTo(px, f.m.t + f.ph); ctx.stroke(); ctx.setLineDash([]);
        }
        ctx.globalAlpha = view.held ? 0.4 : view.parts ? 0.55 : 1;
        for (const s of segs) line(ctx, f, x(s), s.dbmPerHz, live(), 1.4);
        ctx.globalAlpha = 1;
        if (view.held) for (const s of view.held.mean) line(ctx, f, x(s), s.dbmPerHz, css("--fg", "#d8dee9"), 1.2);
        if (view.held) legend(ctx, f, [[`largest of ${view.held.count}`, css("--bad", "#e05555")], ["mean", css("--fg", "#d8dee9")], ["now", live()]]);
        else if (view.parts) legend(ctx, f, [["total", live()], ...view.parts.map((p, k) => [p.name, partColors[k % 3]!] as [string, string])]);
        else if (pin || behind) legend(ctx, f, [["live", live()], ...(pin ? [[compareName, pinned()] as [string, string]] : []),
            ...(behind ? [[behind.name, faint()] as [string, string]] : [])]);
        // markers read the mean while holding, or else the trace; the second one also against the first
        const shown = view.held ? view.held.mean : segs;
        const levelAt = (hz: number) => { const s = shown.find(s => hz >= s.freq[0]! && hz <= s.freq[s.freq.length - 1]!); return s ? s.dbmPerHz[nearest(s.freq, hz)]! : null; };
        const marks = (view.marks || []).map(hz => ({ hz, level: levelAt(hz) })).filter((m): m is { hz: number; level: number } => m.level !== null);
        ctx.font = "11px system-ui, sans-serif"; ctx.textBaseline = "bottom";
        // on a patch of the panel color, to be read over the trace
        const write = (text: string, x: number, y: number) => {
            const wide = ctx.measureText(text).width, before = ctx.textAlign === "right" ? 1 : ctx.textAlign === "center" ? 0.5 : 0;
            ctx.fillStyle = css("--panel", "#181e28"); ctx.fillRect(x - before * wide - 2, y - 12, wide + 4, 13);
            ctx.fillStyle = css("--fg", "#d8dee9"); ctx.fillText(text, x, y);
        };
        // each marker carries its number; the readings are listed in a corner, where two cannot cover each other
        const readings = marks.map((m, k) => `${k + 1}: ${X(m.hz).toFixed(3)} ${unit[1]}, ${m.level.toFixed(1)}`);
        if (marks.length === 2) readings.push(`2 - 1: ${((marks[1]!.hz - marks[0]!.hz) / unit[0]).toFixed(3)} ${unit[1]}, ${(marks[1]!.level - marks[0]!.level).toFixed(1)} dB`);
        ctx.textAlign = "left"; ctx.textBaseline = "bottom";
        (view.lines || []).forEach((l, k) => write(l.label, f.m.l + 6, f.m.t + f.ph - 18 - 14 * k));
        marks.forEach((m, k) => {
            const px = f.X(X(m.hz)), py = f.Y(m.level);
            ctx.fillStyle = css("--fg", "#d8dee9"); ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - 4, py - 7); ctx.lineTo(px + 4, py - 7); ctx.fill();
            ctx.textAlign = "center"; ctx.textBaseline = "bottom"; write(String(k + 1), px, py - 8);
        });
        ctx.textAlign = "right"; ctx.textBaseline = "bottom";
        readings.forEach((text, k) => write(text, f.m.l + f.pw - 4, f.m.t + 15 + 14 * k));
        canvas.frequencyAt = (px) => (px >= f.m.l && px <= f.m.l + f.pw ? f.invX(px) * unit[0] + base : null);
        crosshair(ctx, f, at, (fx) => {
            const out = [`${fx.toFixed(2)} ${unit[1]}`];
            for (const [list, tag] of [[segs, "live"], [pin ? pin.segments : [], "A"]] as const) {
                const hz = fx * unit[0] + base, s = list.find(s => hz >= s.freq[0]! && hz <= s.freq[s.freq.length - 1]!);
                if (s) out.push(`${tag} ${s.dbmPerHz[nearest(s.freq, hz)]!.toFixed(1)} ${level}`);
            }
            return out;
        });
        f.restore();
    },
    bars(ctx, w, h, view, pin, at) {
        const x = view.x, half = x.length > 1 ? (x[1]! - x[0]!) / 2 : 0.5;
        const ymax = Math.max(...Array.from(view.y), ...Array.from(pin ? pin.y : []), ...Array.from(view.reference || []), 1e-9) * 1.15;
        const f = framed(ctx, w, h, [x[0]! - half, x[x.length - 1]! + half], [0, ymax], view);
        const groups = pin ? 2 : 1;
        present(view, pin).forEach((v, g) => {
            ctx.fillStyle = g ? pinned() : live();
            for (let i = 0; i < v.x.length; i++) {
                const l = f.X(v.x[i]! - half), full = f.X(v.x[i]! + half) - l, bw = Math.max(1, (full - 2) / groups);
                ctx.fillRect(l + 1 + g * bw, f.Y(v.y[i]!), Math.max(1, bw - (pin ? 1 : 0)), f.Y(0) - f.Y(v.y[i]!));
            }
        });
        if (view.reference) {
            ctx.strokeStyle = css("--fg", "#d8dee9"); ctx.lineWidth = 1;
            for (let i = 0; i < x.length; i++) { ctx.beginPath(); ctx.moveTo(f.X(x[i]! - half) + 1, f.Y(view.reference[i]!)); ctx.lineTo(f.X(x[i]! + half) - 1, f.Y(view.reference[i]!)); ctx.stroke(); }
        }
        if (pin) legend(ctx, f, [["live", live()], [compareName, pinned()]]);
        crosshair(ctx, f, at, (px) => { const i = nearest(x, px); return [`x ${short(x[i]!)}`, `live ${short(view.y[i]!)}`, ...(pin ? [`A ${short(pin.y[nearest(pin.x, px)]!)}`] : [])]; });
        f.restore();
    },
    scatter(ctx, w, h, view, pin) {
        const side = Math.min(w, h), lim = 1.8;
        const f = framed(ctx, w, h, [-lim * w / side, lim * w / side], [-lim * h / side, lim * h / side], { title: view.title, xlabel: "I", ylabel: "Q" });
        if (view.regions) boundaries(ctx, f, view.ideal);
        if (view.path) { ctx.globalAlpha = 0.35; line(ctx, f, view.path.x, view.path.y, live(), 1); }
        ctx.globalAlpha = 0.5;
        if (pin) dots(ctx, f, pin.x, pin.y, pinned(), 1.6);
        dots(ctx, f, view.x, view.y, live(), 1.6);
        if (view.marked) { ctx.globalAlpha = 1; dots(ctx, f, view.marked.x, view.marked.y, css("--bad", "#e05555"), 2); }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = css("--fg", "#d8dee9"); ctx.lineWidth = 1;
        for (let k = 0; k < view.ideal.length; k += 2) { ctx.beginPath(); ctx.arc(f.X(view.ideal[k]!), f.Y(view.ideal[k + 1]!), 4, 0, 6.2832); ctx.stroke(); }
        if (pin) legend(ctx, f, [["live", live()], [compareName, pinned()]]);
        f.restore();
    },
    /** bits as cells, oldest first, left to right; the pinned run goes in a second panel below */
    raster(ctx, w, h, view, pin) {
        ctx.fillStyle = css("--fg", "#d8dee9"); ctx.font = "12px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText(view.title, 12, 4);
        const panels: [typeof view, string, string][] = [[view, live(), "live"]];
        if (pin) panels.push([pin, pinned(), compareName]);
        const ph = (h - 28) / panels.length;
        panels.forEach(([v, color, label], p) => {
            const top = 24 + p * ph, rows = pin ? v.rows / 2 : v.rows, n = Math.min(v.values.length, v.cols * rows), start = v.values.length - n;
            const cw = (w - 24) / v.cols, ch = (ph - (pin ? 16 : 4)) / rows, y0 = top + (pin ? 12 : 0);
            if (pin) { ctx.fillStyle = css("--dim", "#8b95a5"); ctx.font = "11px system-ui, sans-serif"; ctx.fillText(label, 12, top - 1); }
            ctx.fillStyle = css("--grid", "#2b3340"); ctx.fillRect(12, y0, cw * v.cols, ch * Math.ceil(n / v.cols));
            ctx.fillStyle = color;
            for (let i = 0; i < n; i++) {
                const a = v.values[start + i]!;
                if (!a) continue;
                ctx.globalAlpha = a; ctx.fillRect(12 + (i % v.cols) * cw, y0 + Math.floor(i / v.cols) * ch, Math.max(1, cw - 1), Math.max(1, ch - 1));
            }
            ctx.globalAlpha = 1;
        });
    },
    eye(ctx, w, h, view, pin) {
        const all = present(view, pin);
        let ymax = 0;
        for (const v of all) for (const t of v.traces) for (const a of t.i) ymax = Math.max(ymax, Math.abs(a));
        ymax = (ymax || 1) * 1.1;
        const f = framed(ctx, w, h, [0, view.length - 1], [-ymax, ymax], { title: view.title, xlabel: "samples", ylabel: "amplitude" });
        for (const [v, color] of [[pin, pinned()], [view, live()]] as const) {
            if (!v) continue;
            ctx.globalAlpha = 0.22; ctx.strokeStyle = color; ctx.lineWidth = 1;
            for (const t of v.traces) { ctx.beginPath(); for (let k = 0; k < t.i.length; k++) { const x = f.X(k * (view.length - 1) / (t.i.length - 1)), y = f.Y(t.i[k]!); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke(); }
        }
        ctx.globalAlpha = 1;
        if (pin) legend(ctx, f, [["live", live()], [compareName, pinned()]]);
        f.restore();
    },
} as Draws;
/** dark to light, so that more power is always lighter: [position, r, g, b] */
const HEAT: [number, number, number, number][] = [[0, 8, 12, 36], [0.25, 38, 45, 120], [0.5, 40, 130, 150], [0.75, 120, 200, 100], [1, 253, 240, 160]];
const heat = Array.from({ length: 256 }, (_, i) => {
    const a = i / 255, k = Math.max(1, HEAT.findIndex((s) => s[0] >= a)), [p, ...lo] = HEAT[k - 1]!, [q, ...hi] = HEAT[k]!;
    return lo.map((v, c) => Math.round(v + (a - p) / (q - p) * (hi[c]! - v)));
});
const images = new WeakMap<WaterfallView, { lo: number; image: HTMLCanvasElement }>();
/** the cells of a waterfall as an image, one pixel each, newest row at the top; levels from `lo` to `hi` dB */
function heatImage(view: WaterfallView, lo: number, hi: number) {
    const made = images.get(view);
    if (made?.lo === lo) return made.image;
    const image = document.createElement("canvas");
    image.width = view.cols; image.height = view.rows;
    const c = image.getContext("2d")!, data = c.createImageData(view.cols, view.rows);
    for (let r = 0; r < view.rows; r++) {
        for (let k = 0; k < view.cols; k++) {
            const v = view.values[(view.rows - 1 - r) * view.cols + k]!, rgb = heat[Math.max(0, Math.min(255, Math.round(255 * (v - lo) / (hi - lo)))) || 0]!;
            data.data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], 4 * (r * view.cols + k));
        }
    }
    c.putImageData(data, 0, 0);
    images.set(view, { lo, image });
    return image;
}
/**
 * Power against frequency and time: {freq (Hz of each column, ascending), rows, cols, values (dBm/Hz, oldest row first),
 * spanS}. A pinned run goes below, with axes of its own.
 */
draw.waterfall = (ctx, w, h, view, pin, at) => {
    const lo = view.freq[0]!, hi = view.freq[view.cols - 1]!;
    const unit: Unit = hi - lo >= 5e5 ? [1e6, "MHz"] : [1e3, "kHz"], time: Unit = view.spanS >= 2 ? [1, "s"] : view.spanS >= 2e-3 ? [1e-3, "ms"] : [1e-6, "us"];
    let top = -Infinity;
    for (const v of view.values) if (v > top) top = v;
    top = Math.ceil(top / 5) * 5;
    // both runs share the colour scale, so that a difference in level shows
    const panels = present(view, pin), height = h / panels.length;
    panels.forEach((v, i) => {
        const span = v.spanS / time[0], local = at && { x: at.x, y: at.y - i * height };
        ctx.save(); ctx.translate(0, i * height);
        const f = framed(ctx, w, height, [lo / unit[0], hi / unit[0]], [-span, 0], { title: i ? compareName : view.title,
            xlabel: i === panels.length - 1 ? unit[1] : "", ylabel: pin ? time[1] : `time before now (${time[1]})` });
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(heatImage(v, top - 60, top), f.m.l, f.m.t, f.pw, f.ph);
        ctx.imageSmoothingEnabled = true;
        crosshair(ctx, f, local, (fx) => {
            const row = Math.max(0, Math.min(v.rows - 1, Math.floor((1 - (local!.y - f.m.t) / f.ph) * v.rows)));
            return [`${fx.toFixed(2)} ${unit[1]}`, `${v.values[row * v.cols + nearest(v.freq, fx * unit[0])]!.toFixed(1)} ${v.level || "dBm/Hz"}`, `scale: ${top - 60} to ${top}`];
        });
        f.restore();
        ctx.restore();
    });
};

/** how often each place is hit, {x, y, ideal}: a scatter for more points than dots can show */
draw.density = (ctx, w, h, view) => {
    const side = Math.min(w, h), lim = 1.8, xr = lim * w / side, yr = lim * h / side;
    const f = framed(ctx, w, h, [-xr, xr], [-yr, yr], { title: view.title, xlabel: "I", ylabel: "Q" });
    const cell = 3, cols = Math.max(1, Math.ceil(f.pw / cell)), rows = Math.max(1, Math.ceil(f.ph / cell)), count = new Uint32Array(cols * rows);
    let most = 0;
    for (let k = 0; k < view.x.length; k++) {
        const c = Math.floor((view.x[k]! + xr) / (2 * xr) * cols), r = Math.floor((yr - view.y[k]!) / (2 * yr) * rows);
        if (c >= 0 && c < cols && r >= 0 && r < rows) most = Math.max(most, ++count[r * cols + c]!);
    }
    ctx.fillStyle = `rgb(${heat[0]!.join()})`; ctx.fillRect(f.m.l, f.m.t, f.pw, f.ph);
    for (let k = 0; k < count.length; k++) {
        if (!count[k]) continue;
        // a log scale, so that the rare far ones show
        ctx.fillStyle = `rgb(${heat[Math.round(64 + 191 * Math.log(count[k]!) / Math.log(most || 2))]!.join()})`;
        ctx.fillRect(f.m.l + (k % cols) * cell, f.m.t + Math.floor(k / cols) * cell, cell, cell);
    }
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1;
    for (let k = 0; k < view.ideal.length; k += 2) { ctx.beginPath(); ctx.arc(f.X(view.ideal[k]!), f.Y(view.ideal[k + 1]!), 4, 0, 6.2832); ctx.stroke(); }
    f.restore();
};

/**
 * Rows of spans along a shared axis, such as the parts of a frame: {rows: [{label, spans: [{from, to, label, kind}]}],
 * xlabel}. `kind` (0 to 3) picks the shade.
 */
draw.bands = (ctx, w, h, view) => {
    const left = view.axis ? 170 : 76, top = 26, bottom = view.axis ? 48 : 34, pw = w - left - 12, row = (h - top - bottom) / view.rows.length;
    const end = Math.max(...view.rows.flatMap((r) => r.spans.map((s) => s.to))), X = (v: number) => left + v / end * pw;
    const shades = [live(), css("--dim", "#8b95a5"), pinned(), css("--good", "#4caf7d")];
    ctx.fillStyle = css("--fg", "#d8dee9"); ctx.font = "12px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(view.title, 12, 4);
    ctx.font = "11px system-ui, sans-serif"; ctx.textBaseline = "middle";
    view.rows.forEach((r, k) => {
        const y = top + k * row, tall = Math.min(34, row - 6);
        ctx.fillStyle = css("--fg", "#d8dee9"); ctx.textAlign = "left"; ctx.fillText(r.label, 8, y + tall / 2, left - 12);
        ctx.textAlign = "center";
        for (const s of r.spans) {
            const x = X(s.from), width = Math.max(2, X(s.to) - x - 1);
            ctx.globalAlpha = 0.45; ctx.fillStyle = shades[s.kind % shades.length]!; ctx.fillRect(x, y, width, tall);
            ctx.globalAlpha = 1; ctx.fillStyle = css("--fg", "#d8dee9");
            const text = view.axis || view.counts === false ? s.label : `${s.label} ${s.to - s.from}`;
            if (ctx.measureText(text).width < width - 4) ctx.fillText(text, x + width / 2, y + tall / 2);
            else if (ctx.measureText(s.label).width < width - 2) ctx.fillText(s.label, x + width / 2, y + tall / 2);
            else if (view.axis) {                               // too narrow to hold its name: beside it
                const before = x + width + 6 + ctx.measureText(s.label).width > w;
                ctx.textAlign = before ? "right" : "left"; ctx.fillText(s.label, before ? x - 4 : x + width + 4, y + tall / 2); ctx.textAlign = "center";
            }
        }
    });
    ctx.fillStyle = css("--dim", "#8b95a5"); ctx.textAlign = "center";
    if (view.axis) {
        const step = niceStep(end, pw / 70);
        for (let v = 0; v <= end + 1e-9; v += step) ctx.fillText(String(Number(v.toFixed(3))), X(v), h - 32);
    }
    ctx.fillText(view.axis || view.counts === false ? view.xlabel ?? "" : `${end} ${view.xlabel}`, left + pw / 2, h - 16);
};

/**
 * A level diagram, one row per stage from the top: {rows: [{label, value}], unit}. Each row marks its value on a shared
 * scale and a line joins them, so that gains lean right and losses left.
 */
draw.levels = (ctx, w, h, view) => {
    const left = Math.min(150, w * 0.36), right = 48, top = 26, bottom = 30, pw = w - left - right, row = (h - top - bottom) / view.rows.length;
    const values = view.rows.map((r) => r.value), step = niceStep(Math.max(...values) - Math.min(...values) || 1, 4);
    const lo = Math.floor(Math.min(...values) / step) * step, hi = Math.max(lo + step, Math.ceil(Math.max(...values) / step) * step);
    const X = (v: number) => left + (v - lo) / (hi - lo) * pw, Y = (k: number) => top + (k + 0.5) * row;
    ctx.fillStyle = css("--fg", "#d8dee9"); ctx.font = "12px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText(view.title, 12, 4, w - 16);
    ctx.font = "10px system-ui, sans-serif"; ctx.strokeStyle = css("--grid", "#2b3340"); ctx.lineWidth = 1; ctx.textAlign = "center";
    for (let v = lo; v <= hi + step * 1e-6; v += step) {
        ctx.beginPath(); ctx.moveTo(X(v), top); ctx.lineTo(X(v), h - bottom); ctx.stroke();
        ctx.fillStyle = css("--dim", "#8b95a5"); ctx.fillText(String(Number(v.toFixed(3))), X(v), h - bottom + 4);
    }
    ctx.fillStyle = css("--dim", "#8b95a5"); ctx.fillText(view.unit, left + pw / 2, h - 13);
    line(ctx, { X, Y }, values, values.map((_, k) => k), live(), 1.4);
    ctx.textBaseline = "middle";
    view.rows.forEach((r, k) => {
        ctx.fillStyle = live(); ctx.beginPath(); ctx.arc(X(r.value), Y(k), 3, 0, 6.2832); ctx.fill();
        ctx.fillStyle = css("--fg", "#d8dee9"); ctx.textAlign = "left"; ctx.fillText(r.label, 8, Y(k), left - 14);
        ctx.textAlign = "right"; ctx.fillText(r.value.toFixed(1), w - 6, Y(k));
    });
};

/** draw one view of the model, optionally with the same view of a pinned run, and a crosshair at `at` */
function view(canvas: HTMLCanvasElement, v: View, pin?: View | null, at?: Point) {
    const { ctx, w, h } = setup(canvas);
    (draw[v.type] as Draw<View>)(ctx, w, h, v, pin && pin.type === v.type ? pin : null, at);
}

export { spectrum, timeSeries, constellation, eye, pattern, view };

