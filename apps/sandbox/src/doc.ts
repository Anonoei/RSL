// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** The graph document: plain data that describes a graph, and the code that checks it and builds it into a running graph. */
import * as block from "@rsl/block";
import * as modem from "@rsl/modem";
import type { Block, Probe } from "@rsl/block";
import { typeOf, Params, Shared, Value } from "./registry";

export interface NodeDoc {
    id: string;
    type: string;
    label?: string;
    x: number;
    y: number;
    /** the part of the signal path the node belongs to (a frame in the editor) */
    group?: string;
    params: Params;
    extra?: Params;
    /** the signals listed for a block that takes them */
    signals?: Params[];
}
/** `port` is the index of the input of `to` that this edge feeds */
export interface EdgeDoc { from: string; to: string; port: number }
/** an oscillator wire: the oscillator of `from` drives the oscillator input of `to` (a unit has one) */
export interface OscDoc {
    from: string; to: string;
    /** which input of `to` it feeds: its oscillator input when absent, its 10 MHz reference input ("ref"), or its DC input ("dc") */
    input?: "ref" | "dc";
}
export interface GroupDoc {
    id: string; label: string;
    /** drawn as one box (the parts inside still run) */
    collapsed?: boolean;
    /** a black box: students cannot open it, and see nothing of what is in it that is not shown */
    sealed?: boolean;
    /** the library item it came from, which gives it settings of its own, and those set that way */
    item?: string;
    settings?: Record<string, number | boolean>;
}
export interface RunDoc {
    /** source samples (or bits) per step */
    chunk: number;
    /** steps run before the first picture */
    warm: number;
    /** samples kept at each node */
    capacity: number;
}
export interface GraphDoc {
    version: 1;
    title: string;
    /** the modem's frame format and the station reference (GPS, 10 MHz), shared by the blocks that need them */
    shared: { link: Params; reference?: Params };
    groups: GroupDoc[];
    nodes: NodeDoc[];
    edges: EdgeDoc[];
    /** oscillator wires, which carry an oscillator and not a signal */
    osc?: OscDoc[];
    /** the nodes shown as the graph's inputs and outputs: by default the sources and the ends */
    io?: { inputs: string[]; outputs: string[] };
    run?: Partial<RunDoc>;
}

/** the fewest samples (or bits) that are run at once when advancing by time */
const MIN_STEP = 64;
/** steps left out of the counts after a receiver that uses the station reference finds the frames again */
const RELOCK_CHUNKS = 10;
export const RUN_DEFAULTS: RunDoc = { chunk: 4096, warm: 8, capacity: 1 << 14 };

export interface Issue { level: "error" | "warning"; node?: string; edge?: number; message: string }

export const emptyDoc = (title = "Untitled"): GraphDoc => ({ version: 1, title, shared: { link: {} }, groups: [], nodes: [], edges: [] });

/** the edges that feed `id`, in input order */
export const inputsOf = (doc: GraphDoc, id: string): EdgeDoc[] => doc.edges.filter(e => e.to === id).sort((a, b) => a.port - b.port);

/** node ids with every node after the ones it takes input from; null if there is a cycle */
export function order(doc: GraphDoc): string[] | null {
    const indeg = new Map<string, number>(doc.nodes.map(n => [n.id, 0])), out = new Map<string, string[]>();
    for (const e of doc.edges) {
        if (!indeg.has(e.from) || !indeg.has(e.to)) continue;
        indeg.set(e.to, indeg.get(e.to)! + 1);
        out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    }
    // keep the document's own order among nodes that are ready, so that the order is stable
    const ready = doc.nodes.map(n => n.id).filter(id => indeg.get(id) === 0), result: string[] = [];
    while (ready.length) {
        const id = ready.shift()!;
        result.push(id);
        for (const to of out.get(id) ?? []) { indeg.set(to, indeg.get(to)! - 1); if (indeg.get(to) === 0) ready.push(to); }
    }
    return result.length === doc.nodes.length ? result : null;
}

/** the data a node puts out, if it can be told without running (a domain), following "same as the input" upstream */
export function outDomain(doc: GraphDoc, id: string, seen = new Set<string>()): string | null {
    const node = doc.nodes.find(n => n.id === id), t = node && typeOf(node.type);
    if (!t || seen.has(id)) return null;
    seen.add(id);
    if (t.out !== "same") return t.out;
    const first = inputsOf(doc, id)[0];
    return first ? outDomain(doc, first.from, seen) : "baseband";
}

/** whether a block is an oscillator, which has no signal */
const isOscillator = (doc: GraphDoc, id: string) => typeOf(doc.nodes.find(n => n.id === id)?.type ?? "")?.out === "osc";

/** the reason an oscillator wire is not allowed in the document, or null; a wire into a unit that has one already would replace it */
export function checkOscEdge(doc: GraphDoc, e: OscDoc): string | null {
    const find = (id: string) => doc.nodes.find(n => n.id === id);
    const [a, b] = [find(e.from), find(e.to)];
    if (!a || !b) return `no block '${!a ? e.from : e.to}'`;
    const [from, to] = [typeOf(a.type), typeOf(b.type)];
    if (!from?.oscOut) return `'${a.id}' has no oscillator output`;
    if (e.input === "dc") {
        if (!to?.dcIn) return `'${b.id}' has no DC input`;
        if (from.oscOut !== "dc") return `only a DC supply connects to a DC input, not '${a.id}'`;
    } else if (e.input === "ref") {
        if (!to?.refIn) return `'${b.id}' has no 10 MHz reference input`;
        if (from.oscOut !== "ref10") return `only a 10 MHz reference source or distribution amplifier connects to a 10 MHz reference input, not '${a.id}'`;
        if (a === b) return "a reference cannot feed itself";
    } else {
    if (from.oscOut === "ref10" && to?.refIn && !to.oscIn) return `a 10 MHz reference goes to the 10 MHz reference input of '${b.id}', not an oscillator input`;
    if (!to?.oscIn) return `'${b.id}' has no oscillator input`;
    if (a === b) return "an oscillator cannot drive itself";
    if (from.oscOut === "dc") return `a DC supply goes to the DC input of a bias-T, not an oscillator input`;
    if (from.oscOut === "ref10" && to.oscIn !== "reference") return `a 10 MHz reference goes to a 10 MHz reference input (the second diamond on a unit that takes one), or to a PLL's reference, not to '${b.id}' oscillator input`;
    if (from.oscOut === "lo" && to.oscIn === "clock") return `a local oscillator drives mixers and converters, not sample clocks: use a clock generator for '${b.id}'`;
    if (from.oscOut === "clock" && to.oscIn === "lo") return `a clock generator drives ADCs and DACs, not mixers and converters: use a local oscillator for '${b.id}'`;
    }
    const others = (doc.osc ?? []).filter(o => !(o.from === e.from && o.to === e.to && o.input === e.input) && !(o.to === e.to && o.input === e.input));
    if (!e.input && to?.oscIn === "lo") {
        const taken = others.find(o => o.from === e.from && !o.input && typeOf(find(o.to)?.type ?? "")?.oscIn === "lo");
        if (taken) return `'${a.id}' already drives '${taken.to}': a local oscillator drives one converter or mixer`;
    }
    // following the references up from the source must not come back to the unit
    for (let at: string | undefined = e.from, steps = 0; at && steps <= doc.nodes.length; steps++) {
        if (at === e.to) return "that would make the oscillators a loop";
        at = others.find(o => o.to === at)?.from;
    }
    return null;
}

export function validate(doc: GraphDoc): Issue[] {
    const issues: Issue[] = [], ids = new Set<string>();
    for (const n of doc.nodes) {
        if (ids.has(n.id)) issues.push({ level: "error", node: n.id, message: `two blocks are called '${n.id}'` });
        // those two spell the items of what students see
        if (n.id.includes("/") || n.id.startsWith("@")) issues.push({ level: "error", node: n.id, message: `block name '${n.id}' may not contain '/' or start with '@'` });
        ids.add(n.id);
        const t = typeOf(n.type);
        if (!t) { issues.push({ level: "error", node: n.id, message: `unknown block type '${n.type}'` }); continue; }
        for (const name of Object.keys(n.params)) if (!t.params.some(p => p.name === name)) issues.push({ level: "error", node: n.id, message: `unknown parameter '${name}'` });
        if (n.signals && !t.signals) issues.push({ level: "error", node: n.id, message: "takes no list of signals" });
        else for (const s of n.signals ?? []) {
            try { block.fullSignal(s as Partial<block.BandSignal>); } catch (e) { issues.push({ level: "error", node: n.id, message: (e as Error).message }); }
        }
    }
    doc.edges.forEach((e, i) => {
        for (const end of [e.from, e.to]) if (!ids.has(end)) issues.push({ level: "error", edge: i, message: `no block '${end}'` });
        if (e.from === e.to) issues.push({ level: "error", edge: i, message: "a block cannot feed itself" });
    });
    for (const n of doc.nodes) {
        const t = typeOf(n.type);
        if (!t) continue;
        const ins = inputsOf(doc, n.id).filter(e => ids.has(e.from));
        const ports = new Set(ins.map(e => e.port));
        if (ports.size !== ins.length) issues.push({ level: "error", node: n.id, message: "two connections feed the same input" });
        if (ins.length < t.minIn) issues.push({ level: "error", node: n.id, message: `needs ${t.minIn === t.maxIn ? t.minIn : `at least ${t.minIn}`} input${t.minIn === 1 ? "" : "s"}, has ${ins.length}` });
        if (ins.length > t.maxIn) issues.push({ level: "error", node: n.id, message: `takes at most ${t.maxIn} input${t.maxIn === 1 ? "" : "s"}, has ${ins.length}` });
        if (t.accepts.length && t.maxIn === 1) {
            for (const e of ins) {
                const d = outDomain(doc, e.from);
                if (d && !t.accepts.includes(d as never)) issues.push({ level: "warning", node: n.id, message: `takes ${t.accepts.join(" or ")} data, but '${e.from}' puts out ${d}` });
            }
        }
    }
    for (const e of doc.edges) {
        for (const end of [e.from, e.to]) if (ids.has(end) && isOscillator(doc, end)) issues.push({ level: "error", node: end, message: "an oscillator has no signal: wire it at an oscillator input, not in the signal path" });
    }
    const seen = new Set<string>();
    (doc.osc ?? []).forEach(e => {
        const key = `${e.to}|${e.input ?? ""}`;
        if (seen.has(key)) issues.push({ level: "error", node: e.to, message: "two oscillators feed the same input" });
        seen.add(key);
        const reason = checkOscEdge(doc, e);
        if (reason) issues.push({ level: "error", message: reason });
    });
    if (order(doc) === null) issues.push({ level: "error", message: "the connections form a loop" });
    else issues.push(...outOfBand(doc));
    return issues;
}

const hzText = (f: number): string => f >= 1e9 ? `${+(f / 1e9).toFixed(3)} GHz` : `${+(f / 1e6).toFixed(3)} MHz`;

/**
 * Warns where a carrier misses a band-pass filter, as when a unit is fed the wrong IF. The carrier frequency is followed
 * through the graph from the settings alone; where they do not fix it (a mixer, a sampler, a combiner) nothing is said.
 */
function outOfBand(doc: GraphDoc): Issue[] {
    const issues: Issue[] = [], carrier = new Map<string, number>();
    const wired = new Set((doc.osc ?? []).filter(e => !e.input).map(e => e.to));
    const unknown = new Set(["Mixer", "Adc", "Ddc", "Duc", "Sum", "PowerCombiner", "RfSwitch", "Diplexer", "Circulator"]);
    for (const id of order(doc)!) {
        const n = doc.nodes.find(x => x.id === id), t = n && typeOf(n.type);
        if (!n || !t) continue;
        const value = (name: string) => n.params[name] ?? t.params.find(p => p.name === name)?.default;
        const from = inputsOf(doc, id)[0], fc = from ? carrier.get(from.from) : undefined;
        const check = (center: string, width: string) => {
            const f0 = Number(value(center)), half = Number(value(width)) / 2;
            if (fc && Math.abs(fc - f0) > half) issues.push({ level: "warning", node: id, message: `gets ${hzText(fc)}, outside its passband of ${hzText(f0 - half)} to ${hzText(f0 + half)}` });
        };
        if (n.type === "BandFilter" && value("kind") === "bandpass") check("centerHz", "bandwidthHz");
        if (n.type === "Lnb" || n.type === "Buc") check("inputCenterHz", "inputBandwidthHz");
        let out = fc;
        if (n.type === "ModSource" || n.type === "ToneSource" || n.type === "PulseShaper" || n.type === "Band") out = Number(value("fc"));
        else if (n.type === "TransponderBlock") out = Number(value("downlinkHz"));
        else if (n.type === "Converter" || n.type === "Lnb" || n.type === "Buc") {
            const up = n.type === "Buc" || (n.type === "Converter" && value("direction") === "up");
            out = fc === undefined || wired.has(id) ? undefined : Math.abs(fc + (up ? 1 : -1) * Number(value("loHz")));
        } else if (unknown.has(n.type)) out = undefined;
        if (out !== undefined) carrier.set(id, out);
    }
    return issues;
}

/** the graph's inputs and outputs: the ones named in the document, or else the sources and the nodes nothing reads */
export function ioOf(doc: GraphDoc): { inputs: string[]; outputs: string[] } {
    const known = new Set(doc.nodes.map(n => n.id));
    const keep = (l: string[]) => l.filter(id => known.has(id));
    const fed = new Set(doc.edges.map(e => e.to)), read = new Set(doc.edges.map(e => e.from));
    // an oscillator puts out no signal and takes none
    const signal = (n: { id: string }) => !isOscillator(doc, n.id);
    return {
        inputs: doc.io ? keep(doc.io.inputs) : doc.nodes.filter(n => signal(n) && !fed.has(n.id)).map(n => n.id),
        outputs: doc.io ? keep(doc.io.outputs) : doc.nodes.filter(n => signal(n) && !read.has(n.id)).map(n => n.id),
    };
}

/**
 * Gives nodes a place: in signal order, left to right in rows of `perRow`, and a new row where a group begins, so that a
 * long path reads like text instead of one long line.
 */
export function layout(doc: GraphDoc, perRow = 5, dx = 200, dy = 84): void {
    const ord = order(doc) ?? doc.nodes.map(n => n.id);
    let col = 0, row = 0, group: string | undefined = undefined, first = true;
    for (const id of ord) {
        const n = doc.nodes.find(x => x.id === id)!;
        if (!first && (n.group !== group || col >= perRow)) { row += n.group !== group ? 1.5 : 1; col = 0; }
        first = false; group = n.group;
        n.x = 40 + col * dx; n.y = 50 + row * dy;
        col++;
    }
}

/** a graph being run */
export interface Built {
    doc: GraphDoc;
    graph: block.Graph;
    shared: Shared & { station: block.ReferenceStation };
    probes: Map<string, Probe>;
    blocks: Map<string, Block>;
    run: RunDoc;
    /** source samples fed so far */
    steps: number;
    /** simulated seconds run so far; 0 until the graph's time base is known */
    timeS(): number;
    /** the message of the block that failed, once one has (nothing runs after that) */
    error: { node: string | null; message: string } | null;
    step(n?: number): boolean;
    /** the rate of the source that sets the graph's time (samples or bits per second), once it has produced something */
    timeBase(): number | null;
    /** the simulated time of one step of `run.chunk` */
    chunkSeconds(): number | null;
    /** runs the graph for `seconds` of simulated time, in steps of at most `run.chunk`; false if it cannot say how much that is yet */
    advance(seconds: number): boolean;
    /** a setting of a block (an oscillator's included), live. (The link's settings are not live: change the document and build again, as the receiver must start over on the new frames.) */
    setParam(id: string, name: string, value: Value): void;
    /** a setting of the station reference, live */
    setReference(name: string, value: Value): void;
    reset(): void;
}

export function build(doc: GraphDoc): Built {
    const errors = validate(doc).filter(i => i.level === "error");
    if (errors.length) throw new Error(errors.map(i => (i.node ? `${i.node}: ` : "") + i.message).join("; "));
    const shared = { link: new modem.LinkFormat(doc.shared.link), station: new block.ReferenceStation(doc.shared.reference) } satisfies Shared;
    const graph = new block.Graph(), blocks = new Map<string, Block>(), probes = new Map<string, Probe>();
    const run = { ...RUN_DEFAULTS, ...doc.run };
    // oscillators are blocks of the document but not of the signal graph: they are asked for their oscillator when used
    const oscillators = new Set(doc.nodes.filter(n => isOscillator(doc, n.id)).map(n => n.id));
    for (const id of order(doc)!) {
        const n = doc.nodes.find(x => x.id === id)!, t = typeOf(n.type)!;
        const b = t.make(n.params, n.extra ?? defaultsOf(t.extra), shared, n.signals);
        blocks.set(id, b);
        if (oscillators.has(id)) continue;
        graph.add(id, b, inputsOf(doc, id).map(e => e.from));
        probes.set(id, graph.probe(id, run.capacity));
    }
    // a document with a reference source takes every unit's 10 MHz from the end of a wire: a unit with none has none
    const wired = doc.nodes.some(n => typeOf(n.type)?.oscOut === "ref10" && typeOf(n.type)?.out === "osc" && !typeOf(n.type)?.refIn);
    for (const e of doc.osc ?? []) {
        const to = blocks.get(e.to) as unknown as { oscillatorInput: Block | null; station?: block.StationLike }, from = blocks.get(e.from)!;
        const relay = typeOf(doc.nodes.find(n => n.id === e.to)!.type)!.oscOut === "ref10";      // a distribution amplifier passes it on
        if (e.input === "dc") (to as unknown as { dcInput: unknown }).dcInput = from;
        else if (e.input === "ref" && !relay) {
            to.station = from as unknown as block.StationLike;
            if ((to as unknown as Block).specs().some(p => p.name === "reference")) (to as unknown as Block).set("reference", "external");
        }
        else to.oscillatorInput = from;
    }
    if (wired) for (const [id, b] of blocks) {
        const t = typeOf(doc.nodes.find(n => n.id === id)!.type)!;
        if (t.usesReference && !(doc.osc ?? []).some(e => e.to === id && e.input === "ref")) (b as unknown as { station?: block.StationLike }).station = block.NO_REFERENCE;
    }
    const built: Built = {
        doc, graph, shared, probes, blocks, run, steps: 0, error: null,
        step(n = run.chunk) {
            if (built.error) return false;
            try {
                graph.step(n); built.steps += n;
                // a receiver that finds the frames again (a unit back on its reference) starts its counts afresh
                const now = [...blocks.values()].some(b => (b as unknown as { locked?: unknown }).locked === true);
                // whenever the receiver finds the frames, the error meter takes a few frames more to line up, and what it
                // counted until then is not held against anyone
                if (now && !synced) restartCounts(RELOCK_CHUNKS);
                synced = now;
                // the receiver needs a few frames to catch up with a change: what it makes meanwhile is not counted
                if (settleAt !== null && built.steps >= settleAt) { clearNow(); settleAt = null; }
                return true;
            }
            catch (e) { built.error = { node: failedNode(e), message: (e as Error).message }; return false; }
        },
        timeS() { const fs = base(); return fs ? built.steps / fs : 0; },
        timeBase() { return base(); },
        chunkSeconds() { const fs = base(); return fs ? run.chunk / fs : null; },
        advance(seconds) {
            const fs = base();
            if (!fs) return false;
            owed += seconds * fs;
            // very small steps wait until there is something worth running
            while (owed >= MIN_STEP && !built.error) { const n = Math.min(Math.floor(owed), run.chunk); built.step(n); owed -= n; }
            return true;
        },
        setParam(id, name, value) {
            if (oscillators.has(id)) blocks.get(id)!.set(name, value); else graph.setParam(id, name, value);
            restartCounts();
        },
        setReference(name, value) { shared.station.set(name, value); restartCounts(); },
        reset() { graph.reset(); for (const id of oscillators) blocks.get(id)!.reset(); built.steps = 0; built.error = null; owed = 0; synced = false; settleAt = null; },
    };
    /** error counts describe one set of settings: a change starts them again */
    let settleAt: number | null = null;
    let synced = false;
    const clearNow = () => { for (const b of blocks.values()) (b as unknown as { clearStats?: () => void }).clearStats?.(); };
    const restartCounts = (chunks = 3) => { clearNow(); settleAt = built.steps + chunks * run.chunk; };
    /** the first input of the graph sets its time: one step of n is n samples (or bits) of it */
    let owed = 0;
    const base = (): number | null => {
        const id = ioOf(doc).inputs[0], p = id ? probes.get(id) : undefined, fs = p && p.count ? p.meta?.Fs : undefined;
        return fs && fs > 0 ? fs : null;
    };
    /** the message of a block's failure starts with its class name; find the node of that class (the first, if several) */
    const failedNode = (e: unknown): string | null => {
        const m = /^(\w+)[ :]/.exec((e as Error).message)?.[1];
        return doc.nodes.find(n => n.type === m)?.id ?? null;
    };
    return built;
}

/** whether any block of the document is set to follow the station reference, or to want one it has not got */
export function usesReference(doc: GraphDoc): boolean {
    // a document with a reference source of its own wires every unit: the shared station is not in use
    if (doc.nodes.some(n => typeOf(n.type)?.oscOut === "ref10" && !typeOf(n.type)?.refIn)) return false;
    return doc.nodes.some(n => {
        const t = typeOf(n.type);
        return !!t?.usesReference && (n.params.reference ?? t.params.find(p => p.name === "reference")?.default) !== "internal";
    });
}

/** whether a PLL of a running graph has its reference, and in words; null for any other block */
export function oscillatorLock(built: Built, id: string): { locked: boolean; text: string } | null {
    const b = built.blocks.get(id) as unknown as { status?: () => { locked: boolean; text: string } } | undefined;
    return typeOf(built.doc.nodes.find(n => n.id === id)?.type ?? "")?.oscIn === "reference" ? b?.status?.() ?? null : null;
}

/** how a block of a running graph stands with the reference; null for one that does not use it */
export function referenceStatus(built: Built, id: string): block.UnitReference | null {
    // (a PLL has a `status` of its own: its lock, not the station reference's)
    if (!typeOf(built.doc.nodes.find(n => n.id === id)?.type ?? "")?.usesReference) return null;
    const s = (built.blocks.get(id) as unknown as { status?: () => block.UnitReference } | undefined)?.status?.();
    return s && s.state !== "internal" ? s : null;
}

export const defaultsOf = (specs: { name: string; default: Value }[]): Params => Object.fromEntries(specs.map(s => [s.name, s.default]));
