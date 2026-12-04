// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * What students see of a graph. A block's items are its settings, readings, plots and true values; the graph's columns
 * (`@in`, `@out`), the link settings (`@link`) and the station reference (`@reference`) own items too.
 */
import type { Goal, ItemKind, Level, OscillatorError, ParamSpec } from "@rsl/block";
import { inLevel, itemId } from "@rsl/block";
export { setSeen, setHideAll } from "@rsl/block";
import type { Built, GraphDoc } from "./doc";
import { ioOf, usesReference } from "./doc";
import { typeOf, LINK_PARAMS, REFERENCE_PARAMS, SIGNALS_SETTING } from "./registry";
import type { rules, Policy } from "./scenario";
import { nodeViews, inputViews, columnViews, readings, Viewer, View } from "./views";

const short = (v: number) => Number(v.toPrecision(3));
const hertz = (v: number) => Math.abs(v) >= 1e6 ? `${short(v / 1e6)} MHz` : Math.abs(v) >= 1e3 ? `${short(v / 1e3)} kHz` : `${short(v)} Hz`;

/** the true values of an owner as [label, value, key]: what is really so, whatever the equipment shows */
export function truths(built: Built, id: string, viewer: Viewer = {}): [string, string, string][] {
    const out: [string, string, string][] = [];
    if (id === "@reference") {
        if (usesReference(built.doc)) out.push(["10 MHz error", `${short(built.shared.station.status().ppm)} ppm`, "error"]);
    } else {
        const b = built.blocks.get(id) as unknown as { oscillatorError?: (elapsedS: number) => OscillatorError | null } | undefined;
        if (b?.oscillatorError) {
            // (an oscillator block has no running oscillator to ask: its drift is counted from the graph's time)
            const e = b.oscillatorError(built.timeS());
            out.push(["Frequency error", e ? `${short(e.ppm)} ppm (${hertz(e.hz)})` : "-", "frequency"]);
        }
    }
    const owner = viewer.owner ?? id;
    return viewer.sees ? out.filter(([, , key]) => viewer.sees!(itemId(owner, "truth", key))) : out;
}

/**
 * A message about a block that cannot run, as the viewer may read it: it can quote a setting or a true value, so one
 * whom the scenario keeps from any of the block's is told only that it cannot run. `node`: null if no block can be named.
 */
export function errorText(doc: GraphDoc, r: ReturnType<typeof rules>, node: string | null, message: string): string {
    const n = doc.nodes.find(x => x.id === node), t = n && typeOf(n.type);
    if (!n || !t) return r.hidesSome ? "the graph cannot run" : message;
    const items = [...t.params.map(p => itemId(n.id, "setting", p.name)), ...t.extra.map(p => itemId(n.id, "setting", `x.${p.name}`)),
        ...(t.signals ? [itemId(n.id, "setting", SIGNALS_SETTING.name)] : []), ...(t.oscillator ? [itemId(n.id, "truth", "frequency")] : [])];
    return items.some(r.chosenHidden) ? "this block cannot run" : message;
}

export interface Item { item: string; kind: ItemKind; label: string }

/**
 * Every item of an owner, for the instructor to choose from. Plots and readings are those the running graph has made;
 * without one (`built` null) there are none yet.
 */
export function itemsOf(built: Built | null, doc: GraphDoc, owner: string): Item[] {
    const out = new Map<string, Item>();
    const add = (kind: ItemKind, name: string, label: string) => {
        const item = itemId(owner, kind, name);
        if (!out.has(item)) out.set(item, { item, kind, label });
    };
    const plots = (views: View[], prefix: string, side: string, label: string) => {
        for (const v of views) add("plot", side + v.id.slice(prefix.length + 1), label + v.title);
    };
    if (owner === "@in" || owner === "@out") {
        const column = owner === "@in" ? "in" : "out";
        if (!built) return [];
        for (const id of ioOf(doc)[column === "in" ? "inputs" : "outputs"]) for (const [label, , key] of readings(built, id)) add("reading", key, label);
        plots(columnViews(built, column), column, "", "");
    } else if (owner === "@link") {
        if (doc.nodes.some(n => typeOf(n.type)?.usesLink)) for (const p of LINK_PARAMS) add("setting", p.name, p.label ?? p.name);
    } else if (owner === "@reference") {
        if (usesReference(doc)) {
            for (const p of REFERENCE_PARAMS) add("setting", p.name, p.label ?? p.name);
            add("reading", "state", "10 MHz state");
            add("truth", "error", "10 MHz error");
        }
    } else {
        const n = doc.nodes.find(x => x.id === owner), t = n && typeOf(n.type);
        if (!n || !t) return [];
        for (const p of t.params) add("setting", p.name, p.label ?? p.name);
        for (const p of t.extra) add("setting", `x.${p.name}`, p.label ?? p.name);
        if (t.signals) add("setting", SIGNALS_SETTING.name, SIGNALS_SETTING.label);
        if (t.usesReference) add("reading", "reference", "Reference");
        if (t.oscIn === "reference") add("reading", "lock", "Lock");
        if (built?.blocks.has(owner)) {
            plots(nodeViews(built, owner), "out", "out.", "Output: ");
            inputViews(built, owner).forEach(({ views }, i) => plots(views, `in${i}`, "in.", "Input: "));
        }
        if (t.oscillator) add("truth", "frequency", "Frequency error");
    }
    return [...out.values()];
}

/** the levels of the plots and readings, by name (settings declare their own); anything not listed is basic */
const PLOT_LEVELS: Record<string, Level> = { eye: "advanced", llr: "advanced", waterfall: "advanced",
    "eq taps": "advanced", "eq feedback": "advanced", "eq response": "advanced", "eq delay": "expert",
    "eye q": "advanced", ccdf: "advanced", levels: "advanced", amam: "advanced", ampm: "advanced",
    bitspec: "advanced", runs: "advanced", acf: "expert", "block error ratio": "advanced", corrected: "advanced",
    "gain (dB)": "advanced", "estimate (Hz)": "advanced", "sampling offset (samples)": "advanced", "samples per symbol": "advanced",
    delay: "advanced", iterations: "advanced", split: "advanced", path: "advanced", "latency (ms)": "advanced", "loss (%)": "advanced",
    "ldpc iterations": "advanced", "ldpc convergence": "expert", survivors: "expert", "crc steps": "expert", "link phase noise": "expert",
    "phase (deg)": "expert", "frequency (Hz)": "advanced", "phase error (deg)": "advanced", "equalizer error": "advanced" };
const READING_LEVELS: Record<string, Level> = {
    papr: "advanced", rate: "advanced", center: "advanced", badFrames: "advanced", lost: "advanced", lockups: "advanced", noiseTemp: "expert",
};

/** the declaration of a setting item, and the value the document gives it */
function settingOf(doc: GraphDoc, owner: string, name: string): { spec: ParamSpec; value: unknown; target: string } | undefined {
    const find = (list: ParamSpec[], id = name) => list.find(p => p.name === id);
    if (owner === "@link" || owner === "@reference") {
        const link = owner === "@link", spec = find(link ? LINK_PARAMS : REFERENCE_PARAMS);
        const values = (link ? doc.shared.link : doc.shared.reference) as Record<string, unknown> | undefined;
        return spec && { spec, value: values?.[name], target: `${link ? "link" : "reference"}.${name}` };
    }
    const n = doc.nodes.find(x => x.id === owner), t = n && typeOf(n.type);
    if (!n || !t) return undefined;
    if (t.signals && name === SIGNALS_SETTING.name) return { spec: SIGNALS_SETTING, value: n.signals?.length ? n.signals : undefined, target: `${owner}.${name}` };
    const extra = name.startsWith("x."), id = extra ? name.slice(2) : name, spec = find(extra ? t.extra : t.params, id);
    return spec && { spec, value: (extra ? n.extra : n.params)?.[id], target: `${owner}.${name}` };
}

/** the level an item is declared with */
export function levelOf(doc: GraphDoc, item: string): Level {
    const [owner, kind, name] = item.split("/") as [string, ItemKind, string];
    if (kind === "setting") return settingOf(doc, owner, name)?.spec.level ?? "basic";
    return (kind === "plot" ? PLOT_LEVELS[name.replace(/^(out|in)\./, "")] : READING_LEVELS[name]) ?? "basic";
}

/**
 * Whether a page at `level` shows an item. Whatever its level, an item in the policy's `show` is shown, and so is a
 * setting that the scenario locks or has in its goal, or one that differs from its block's default (seeds aside).
 */
export function atLevel(doc: GraphDoc, policy: Policy, item: string, level: Level, goal?: Goal): boolean {
    const [owner, kind, name] = item.split("/") as [string, ItemKind, string];
    const s = kind === "setting" ? settingOf(doc, owner, name) : undefined;
    if (s && (policy.lock.includes(s.target) || (goal?.conditions ?? []).some(c => c.kind === "setting" && c.target === s.target)
        || (s.value !== undefined && s.value !== s.spec.default && s.spec.name !== "seed"))) return true;
    return inLevel(item, level, levelOf(doc, item), policy.levels, policy);
}

/**
 * Whether a page at `level` offers the blocks to add. Above basic it does wherever blocks can be added; at basic only
 * where the scenario is about adding them: it has a goal, a palette of its own, or no blocks to begin with.
 */
export function paletteAt(policy: Policy, level: Level, goal?: Goal, blank = false): boolean {
    return policy.structure === "free" && (level !== "basic" || blank || !!goal || policy.palette !== null);
}
