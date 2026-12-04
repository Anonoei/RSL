// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Scenarios as text: a link (compressed, in the part of the address after #) or a file. */
import { isLevel, ReferenceStation } from "@rsl/block";
import type { Scenario } from "./scenario";
import { validate } from "./doc";
import { checkGoal } from "./goals";
import { linkScenario } from "./links";

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64 = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
    const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream as never));
    return new Uint8Array(await out.arrayBuffer());
}

/** the JSON text of a scenario, for a file */
export const toJson = (s: Scenario) => JSON.stringify(s, null, 1);

/** a scenario as compressed, address-safe text */
export async function encode(s: Scenario): Promise<string> {
    return toB64(await pipe(new TextEncoder().encode(JSON.stringify(s)), new CompressionStream("deflate-raw")));
}

/** reads either kind of text back; throws if it is not a scenario that can be built */
export async function decode(text: string): Promise<Scenario> {
    const t = text.trim();
    const json = t.startsWith("{") ? t : new TextDecoder().decode(await pipe(fromB64(t), new DecompressionStream("deflate-raw")));
    const x = JSON.parse(json);
    // a link file describes a link in a few lines; a scenario file is the whole graph
    return check(x && typeof x === "object" && !Array.isArray(x) && "tx" in x && !("doc" in x) ? linkScenario(x) : x);
}

/** the run settings a scenario from outside may ask for: whole numbers, small enough not to stall or exhaust the page */
const RUN_LIMITS = { chunk: [64, 1 << 20], warm: [0, 1000], capacity: [1024, 1 << 22] } as const;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string";
const isList = <T>(v: unknown, each: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.every(each);
/** a table of settings: plain values by name */
const isSettings = (v: unknown) => isObject(v) && Object.values(v).every(x => ["number", "boolean", "string"].includes(typeof x));
function need(ok: boolean, what: string): asserts ok {
    if (!ok) throw new Error(`the scenario's ${what}`);
}

/** whether a name is an item of this document that a level can be given to */
const isItem = (doc: Scenario["doc"], item: string) => {
    const m = /^([^/]+)\/(setting|reading|plot)\/[\w@ .-]+$/.exec(item);
    return !!m && (["@in", "@out", "@link", "@reference"].includes(m[1]!) || doc.nodes.some(n => n.id === m[1]));
};

/** a scenario read from outside, checked as far as it matters for showing and running it */
export function check(x: unknown): Scenario {
    const s = x as Scenario;
    if (!isObject(x) || !isObject(x.doc) || !Array.isArray(x.doc.nodes) || !Array.isArray(x.doc.edges) || !isObject(x.lesson) || !isObject(x.policy)) throw new Error("this is not a scenario");
    if (s.doc.version !== 1) throw new Error(`scenario version ${s.doc.version} is not supported`);
    s.id = isText(s.id) && s.id ? s.id : "custom";
    s.policy.structure ??= "free"; s.policy.lock ??= []; s.policy.hide ??= []; s.policy.show ??= []; s.policy.highlight ??= []; s.policy.palette ??= null;
    s.doc.title ??= ""; s.doc.shared ??= { link: {} }; s.doc.groups ??= [];

    const l = s.lesson;
    need(isText(l.title) && isText(l.task), "lesson needs a title and a task");
    need(l.background === undefined || isText(l.background), "background has to be text");
    need(l.hints === undefined || isList(l.hints, isText), "hints have to be a list of texts");
    const p = s.policy;
    need(["free", "params", "fixed"].includes(p.structure), "policy has an unknown structure");
    need(isList(p.lock, isText) && isList(p.hide, isText) && isList(p.show, isText) && isList(p.highlight, isText) && (p.palette === null || isList(p.palette, isText)), "policy needs lists of names");
    need(p.level === undefined || isLevel(p.level), "policy level has to be basic, advanced or expert");
    need(p.maxLevel === undefined || isLevel(p.maxLevel), "policy maxLevel has to be basic, advanced or expert");
    need(p.levels === undefined || (isObject(p.levels) && Object.entries(p.levels).every(([item, v]) => isLevel(v) && isItem(s.doc, item))), "policy levels takes items, each with a level");

    need(isText(s.doc.title), "title has to be text");
    need(isObject(s.doc.shared) && isSettings(s.doc.shared.link ?? {}), "link settings are not valid");
    s.doc.shared.link ??= {};
    const ref = s.doc.shared.reference;
    need(ref === undefined || isSettings(ref), "reference settings are not valid");
    if (ref) new ReferenceStation(ref);        // throws on a setting it does not take
    need(Array.isArray(s.doc.groups) && s.doc.groups.every(q => isObject(q) && isText(q.id) && isText(q.label) && (q.collapsed === undefined || typeof q.collapsed === "boolean") && (q.sealed === undefined || typeof q.sealed === "boolean") && (q.item === undefined || isText(q.item))
        && (q.settings === undefined || (isObject(q.settings) && Object.values(q.settings).every(v => typeof v === "number" || typeof v === "boolean")))), "groups are not valid");
    need(s.doc.nodes.every(n => isObject(n) && isText(n.id) && isText(n.type) && isSettings(n.params) && (n.extra === undefined || isSettings(n.extra)) && (n.signals === undefined || (Array.isArray(n.signals) && n.signals.length <= 200 && n.signals.every(isSettings)))),
        "blocks each need a name, a type and settings");
    need(s.doc.edges.every(e => isObject(e) && isText(e.from) && isText(e.to) && Number.isInteger(e.port) && e.port >= 0), "connections each need two ends and a port");
    need(s.doc.osc === undefined || isList(s.doc.osc, (e): e is { from: string; to: string } => isObject(e) && isText(e.from) && isText(e.to) && (e.input === undefined || e.input === "ref" || e.input === "dc")), "oscillator wires each need two ends");
    need(s.doc.io === undefined || (isObject(s.doc.io) && isList(s.doc.io.inputs, isText) && isList(s.doc.io.outputs, isText)), "inputs and outputs are not valid");
    need(s.doc.run === undefined || isObject(s.doc.run), "run settings are not valid");
    for (const [name, [min, max]] of Object.entries(RUN_LIMITS)) {
        const v = s.doc.run?.[name as keyof typeof RUN_LIMITS];
        need(v === undefined || (Number.isInteger(v) && v >= min && v <= max), `run setting '${name}' has to be a whole number from ${min} to ${max}`);
    }

    const bad = validate(s.doc).filter(i => i.level === "error" && /unknown block type|no block|block name|oscillator|same input|signal/.test(i.message));
    if (bad.length) throw new Error(bad[0]!.message);
    if (l.goal !== undefined) { const wrong = checkGoal(s.doc, l.goal); need(!wrong.length, `goal is not usable: ${wrong[0]}`); }
    return s;
}

/** the address of a page that opens this scenario */
export async function link(base: string, s: Scenario): Promise<string> {
    return `${base.split("#")[0]}#s=${await encode(s)}`;
}

/**
 * The page's address for the scenario on screen: the query it already has, which scenario and mode, and, for a
 * scenario that is not built in, the fragment that holds it (without that a reload would lose it).
 */
export function address(search: string, hash: string, o: { scenario: string; custom: boolean; instructor: boolean }): string {
    const q = new URLSearchParams(search);
    q.set("scenario", o.scenario);
    if (o.instructor) q.set("instructor", "1");
    return `?${q.toString()}${o.custom ? hash : ""}`;
}

/** the scenario in an address, if there is one */
export async function fromAddress(hash: string): Promise<Scenario | null> {
    const m = /(?:^#|&)s=([\w-]+)/.exec(hash);
    return m ? decode(m[1]!) : null;
}
