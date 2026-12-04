// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Cards of plots: each canvas follows the pointer for its read-out, and redraws are held to one per frame. */
import { element } from "./dom";
import { view as drawView } from "./plots";
import { analyzer } from "./analyzer";
import type { PlotCanvas, Point, SpectrumView, View } from "./views";

const pointers = new WeakMap<HTMLCanvasElement, Point>(), analyzers = new WeakMap<HTMLCanvasElement, ReturnType<typeof analyzer>>();
const spectrumOf = (canvas: PlotCanvas) => (canvas.shown?.[0].type === "spectrum" ? analyzers.get(canvas) : undefined);
const redraw = (canvas: PlotCanvas) => canvas.shown && drawView(canvas, spectrumOf(canvas)?.dress(canvas.shown[0] as SpectrumView) ?? canvas.shown[0], canvas.shown[1], pointers.get(canvas));
const requestRedraw = (canvas: PlotCanvas) => { canvas.pending ||= requestAnimationFrame(() => { canvas.pending = 0; redraw(canvas); }); };

/** a new plot card at the end of `parent`; its canvas is the card's first child */
export function plotCard(parent: Element, className = "") {
    const card = element("div", "", `card ${className}`.trim()), canvas = document.createElement("canvas");
    card.appendChild(canvas); parent.appendChild(card);
    wireCanvas(canvas, card);
    return card;
}

/** gives a page's own canvas the pointer read-out and the spectrum's markers and hold that a plot card's has */
export function wireCanvas(canvas: PlotCanvas, card: HTMLElement = canvas.parentElement!) {
    canvas.onpointermove = (e) => { const r = canvas.getBoundingClientRect(); pointers.set(canvas, { x: e.clientX - r.left, y: e.clientY - r.top }); requestRedraw(canvas); };
    canvas.onpointerleave = () => { pointers.delete(canvas); requestRedraw(canvas); };
    // on a spectrum: a click places a marker, a double click holds. A card that does something on a click keeps it
    canvas.onclick = (e) => {
        const a = spectrumOf(canvas), x = e.clientX - canvas.getBoundingClientRect().left;
        if (!a || card.onclick || !canvas.frequencyAt) return;
        if (e.detail === 2) a.toggleHold();
        else if (e.detail === 1) { const hz = canvas.frequencyAt(x); if (hz !== null) a.mark(hz); }
        requestRedraw(canvas);
    };
}

/** draws `view` on a card's canvas, with `other` (the pinned run) behind it */
export function showView(canvas: PlotCanvas, view: View, other?: View | null) {
    canvas.shown = [view, other ?? null];
    if (view.type === "spectrum") {
        if (!analyzers.has(canvas)) analyzers.set(canvas, analyzer());
        analyzers.get(canvas)!.sweep(view as SpectrumView);
    }
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", view.title);
    redraw(canvas);
}

/** `showView` on a card that may have nothing yet: it then keeps its place, empty */
export function showSlot(card: HTMLElement, view?: View | null, other?: View | null) {
    card.style.visibility = view ? "" : "hidden";
    if (view) showView(card.firstChild as PlotCanvas, view, other);
}

/** a list of plot cards in `box`, one per id, made again only when the ids change. A click on a card selects its id.
    The function returned updates the list and gives the cards by id */
export function cardList(box: Element, select: (id: string) => void) {
    const cards = new Map<string, HTMLDivElement>();
    let shown = "";
    return (ids: string[], { chosen, label }: { chosen?: string | null; label(id: string): string }) => {
        if (shown !== ids.join()) {
            shown = ids.join(); box.replaceChildren(); cards.clear();
            for (const id of ids) {
                const card = plotCard(box);
                card.onclick = () => select(id);
                cards.set(id, card);
            }
        }
        for (const [id, card] of cards) {
            card.classList.toggle("chosen", id === chosen);
            card.title = `Show ${label(id)}`;
        }
        return cards;
    };
}

/** makes `grid` hold one card for each view; `others` are matched to them by id */
export function fillGrid(grid: Element, views: View[], others: View[] = []) {
    while (grid.children.length > views.length) grid.lastElementChild!.remove();
    while (grid.children.length < views.length) plotCard(grid);
    views.forEach((v, i) => showView(grid.children[i]!.firstChild as PlotCanvas, v, others.find((o) => o.id === v.id)));
}

/** whether an element is on the screen. A widget that is not in the layout has no width; a box that is still empty has
    no height, and counts, or it would never be filled */
export function onScreen(e: Element) { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom >= 0 && r.top < innerHeight; }

/** returns a function that calls `draw` at the next frame, once however often it is asked; a resize also asks */
export function onFrame(draw: () => void) {
    let queued = 0;
    const ask = () => { queued ||= requestAnimationFrame(() => { queued = 0; draw(); }); };
    window.addEventListener("resize", ask);
    return ask;
}
