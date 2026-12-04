// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The page frame: the header's behavior, and the run loop. */
import { aboutDialog } from "./about";
import { $, element } from "./dom";

export interface HeaderSpec {
    title: string;
    pick: { id: string; label: string };
    layout?: boolean;
    pause?: boolean;
    time?: string;
    extra?: string;
    run?: string;
    compare?: boolean;
    strip?: string;
}
export interface PaceOptions {
    times?: readonly number[];
    time?: number;
    updates?: readonly number[];
    rate?: number;
    legacy?(query: URLSearchParams): number | null;
}
export interface ClockOptions {
    time(): number;
    updates(): number;
    paused(): boolean;
    report?(text: string): void;
    /** for a model in the page */
    slice?(): number;
    busy?(): boolean;
    advance?(seconds: number): void;
    draw?(): void;
    /** for a model that runs elsewhere */
    run?(seconds: number, budgetMs: number): Promise<number | null>;
    threaded?(): boolean;
}

/** the pieces of the Run group that pages have in common */
const RUN = {
    pause: `<button id="pause" class="primary" aria-label="Pause"><span class="ic" aria-hidden="true">⏸</span><span class="tx">Pause</span></button>`,
    pace: (what: string | undefined) => `<label data-min="advanced" title="How much ${what} time passes in one real second"><span class="tx">Time</span> <select id="time" aria-label="Time"></select></label>`
        + `<label data-min="advanced" title="How often the page advances and the plots are drawn"><span class="tx">Updates</span> <select id="updates" aria-label="Updates per second"></select></label>`,
};
const COMPARE = `<div class="hgroup compare" role="group" aria-label="Compare" data-more data-min="advanced"><span class="glabel">Compare</span>`
    + `<label><input type="checkbox" id="passband"> Passband waveform</label><button id="target" aria-pressed="true" hidden>Hide target</button><button id="pin">Keep a copy</button><button id="unpin" hidden>Remove copy</button></div>`;

/**
 * The header's markup. o: {title, pick: {id, label} (the lesson or scenario list), layout (a Layout button), pause,
 * time (what passes: "modem", "simulated"), run (more markup for the Run group), compare, strip (more instructor tools)}
 */
function headerMarkup(o: HeaderSpec) {
    return `<div class="bar1"><h1>${o.title}</h1>
<label class="pick"><span class="tx">${o.pick.label}</span> <select id="${o.pick.id}" aria-label="${o.pick.label}"></select></label>
<div class="hgroup tools" data-more>${o.layout ? `<button id="layout-button" title="Sidebar, widgets and layouts">Layout ▾</button>` : ""}<button id="keys-button" data-min="advanced" aria-keyshortcuts="?">Keys (?)</button></div>
<button id="more-button" aria-expanded="false" aria-controls="more-body" aria-label="More">⋯</button><div id="more-body"></div></div>
<div class="bar2"><div class="hgroup run" role="group" aria-label="Run"><span class="glabel">Run</span>${o.pause ? RUN.pause : ""}${o.extra ?? ""}${RUN.pace(o.time)}${o.run ?? ""}<span id="achieved"></span></div>${o.compare ? COMPARE : ""}</div>
<div id="instructor" class="strip" hidden><b>Instructor mode</b> <button id="share">Copy student link</button> <input id="link" readonly hidden aria-label="Student link"> <span id="copied" role="status"></span> ${o.strip ?? ""}</div>`;
}

/**
 * Sets up the header: builds it from `spec` (see headerMarkup), if given. On a narrow screen the elements marked `data-more` move into the
 * menu behind the ⋯ button, and back again when the screen is wide. Adds the About button to the header's tools.
 */
export function header(spec?: HeaderSpec) {
    if (spec) document.querySelector("header.appbar")!.innerHTML = headerMarkup(spec);
    const tools = document.querySelector("header.appbar .tools");
    if (tools) {
        const about = element("button", "ⓘ"), dialog = aboutDialog();
        about.id = "about-button"; about.title = "About"; about.setAttribute("aria-label", "About"); about.onclick = () => dialog.showModal();
        tools.append(about);
    }
    const body = document.getElementById("more-body"), button = document.getElementById("more-button");
    if (!body || !button) return;
    const more = body, trigger = button;
    const movers = [...document.querySelectorAll("[data-more]")].map(e => { const home = document.createComment(""); e.before(home); return { e, home }; });
    const narrow = matchMedia("(max-width: 700px)");
    const close = () => { more.classList.remove("open"); trigger.setAttribute("aria-expanded", "false"); };
    const place = () => { for (const { e, home } of movers) { if (narrow.matches) more.appendChild(e); else home.after(e); } close(); };
    button.onclick = () => { const open = more.classList.toggle("open"); trigger.setAttribute("aria-expanded", String(open)); };
    document.addEventListener("pointerdown", (e) => { const at = e.target as Element; if (more.classList.contains("open") && !more.contains(at) && !trigger.contains(at) && !at.closest?.(".menu")) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && more.classList.contains("open") && !document.querySelector(".menu")) { close(); trigger.focus(); } });
    narrow.addEventListener("change", place);
    place();
}

/** the Pause / Run button: an icon, and its word (which a narrow screen leaves out) */
export function setPaused(button: HTMLElement, paused: boolean) {
    button.innerHTML = `<span class="ic" aria-hidden="true">${paused ? "▶" : "⏸"}</span><span class="tx">${paused ? "Run" : "Pause"}</span>`;
    button.setAttribute("aria-label", paused ? "Run" : "Pause");
    button.classList.add("primary");
}

// ------------------------------------------------------------------ time and updates
/** a time scale (simulated seconds per real second) as text: "10×", "0.1×", "100 µs/s" */
export function formatTime(scale: number) {
    if (scale >= 0.1) return `${+scale.toPrecision(3)}×`;
    for (const [unit, size] of [["ms", 1e-3], ["µs", 1e-6], ["ns", 1e-9]] as const) if (scale >= size * 0.999) return `${+(scale / size).toPrecision(3)} ${unit}/s`;
    return `${scale.toExponential(0)}×`;
}

/** the scales offered when a page has no ranges of its own: 1, 2, 5 per decade from 1 µs/s to 30× */
export const TIMES = [1e-6, 2e-6, 5e-6, 1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 1e-2, 2e-2, 5e-2, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30];
export const UPDATES = [1, 2, 4, 8, 12, 20];

/** the entry of `list` closest to `v` on a logarithmic scale */
export const nearest = (list: readonly number[], v: number) => list.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));

/**
 * The two controls that set how fast a simulation runs, in the page's selects #time and #updates:
 * Time is the scale (simulated seconds per real second: 0.1 means one real second simulates 0.1 s) and Updates is how
 * many times a second the model advances and the plots are redrawn. Each update advances time()/updates() seconds.
 * o: {times (the scales offered), time (default), updates (list), rate (default updates), legacy(query) -> scale or null}
 * Returns {time(), updates(), setTime(scale), step(by), write(query), onChange(fn)}.
 */
export function pace(o: PaceOptions = {}) {
    const q = new URLSearchParams(location.search), times = o.times ?? TIMES, ups = o.updates ?? UPDATES;
    const tSel = $<HTMLSelectElement>("time"), uSel = $<HTMLSelectElement>("updates"), listeners: (() => void)[] = [];
    tSel.replaceChildren(...times.map(v => new Option(formatTime(v), String(v))));
    uSel.replaceChildren(...ups.map(v => new Option(`${v}/s`, String(v))));
    const asked = q.has("time") ? Number(q.get("time")) : o.legacy?.(q) ?? null;
    tSel.value = String(nearest(times, asked !== null && asked > 0 ? asked : o.time ?? times[0]!));
    const u = Number(q.get("updates"));
    uSel.value = String(ups.includes(u) ? u : o.rate ?? ups[0]);
    for (const sel of [tSel, uSel]) sel.onchange = () => listeners.forEach(f => f());
    return {
        time: () => Number(tSel.value), updates: () => Number(uSel.value),
        setTime(scale: number) { tSel.value = String(nearest(times, scale)); },
        /** a new default (for a page whose natural speed depends on what it shows); also selected */
        setDefault(scale: number) { o.time = scale; tSel.value = String(nearest(times, scale)); },
        /** the next or previous scale on offer */
        step(by: number) { const i = Math.max(0, Math.min(times.length - 1, tSel.selectedIndex + by)); if (i !== tSel.selectedIndex) { tSel.selectedIndex = i; listeners.forEach(f => f()); } },
        /** writes the settings that differ from the page's defaults into a URLSearchParams */
        write(query: URLSearchParams) {
            for (const name of ["time", "updates", "speed", "rate"]) query.delete(name);
            if (Number(tSel.value) !== nearest(times, o.time ?? times[0]!)) query.set("time", tSel.value);
            if (Number(uSel.value) !== (o.rate ?? ups[0])) query.set("updates", uSel.value);
        },
        onChange: (f: () => void) => listeners.push(f),
    };
}

/**
 * The run loop. Every 1/updates() seconds it advances the model by the simulated time that has passed (time() simulated
 * seconds per real second), in slices of slice() seconds, drops what does not fit in the time budget rather than fall ever
 * further behind, and then redraws if anything changed. Once a second it reports, if the machine cannot keep up, the
 * time scale it did reach.
 * o: {time(), updates(), slice(), paused(), busy(), advance(seconds), draw(), report(text)}
 * Returns {markDirty(), stop()}.
 *
 * For a model that runs elsewhere, give run(seconds, budgetMs) -> Promise of the simulated seconds it managed, in place
 * of slice, busy, advance and draw: it advances and draws. Only one is under way at a time, one that falls due meanwhile
 * starts as soon as it ends, and threaded() says whether the budget may take nearly the whole period.
 */
export function clock(o: ClockOptions) {
    let last = performance.now(), asked = 0, done = 0, dirty = true, period = 0, id: ReturnType<typeof setInterval> | undefined, reported = last;
    let busy = false, late = false;
    const account = (want: number, got: number, now: number) => {
        asked += want; done += got;
        if (now - reported >= 1000) {
            o.report?.(done < 0.9 * asked ? `(this machine manages ${formatTime(done / asked * o.time())})` : "");
            asked = done = 0; reported = now;
        }
    };
    const elsewhere = () => {
        if (busy) { late = true; return; }
        const now = performance.now(), elapsed = Math.min(now - last, 4 * period) / 1000;
        last = now;
        if (o.paused() || document.hidden) return;
        const want = elapsed * o.time();
        busy = true;
        // a long budget would keep a changed setting waiting
        o.run!(want, o.threaded!() ? Math.min(200, 0.85 * period) : Math.min(70, 0.7 * period))
            .then((got) => { if (got !== null) account(want, got, performance.now()); }, (e) => console.error(e))
            .finally(() => { busy = false; if (late) { late = false; elsewhere(); } });
    };
    const run = () => {
        if (o.run) return elsewhere();
        const now = performance.now(), elapsed = Math.min(now - last, 4 * period) / 1000;
        last = now;
        if (o.paused() || document.hidden || o.busy!()) return;
        const want = elapsed * o.time(), slice = o.slice!(), budget = Math.min(70, 0.7 * period);
        let got = 0;
        while (want - got > 1e-12 && performance.now() - now < budget) {
            const t = Math.min(slice, want - got);
            o.advance!(t);
            got += t; dirty = true;
        }
        account(want, got, now);
        if (dirty) { dirty = false; o.draw!(); }
    };
    // the period follows the Updates control
    const timer = setInterval(() => {
        const want = 1000 / o.updates();
        if (want !== period) { period = want; clearInterval(id); id = setInterval(run, period); }
    }, 100);
    return { markDirty: () => { dirty = true; }, stop: () => { clearInterval(id); clearInterval(timer); } };
}
