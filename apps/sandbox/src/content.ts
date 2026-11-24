// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Adds the catalog, links and scenarios of a content file. A file with anything wrong in it changes nothing. */
import { ANTENNAS, BANDS, FAULTS, SITES } from "./catalog";
import { LINK_FILES, LinkSpec, linkScenario } from "./links";
import { SCENARIOS } from "./scenarios";
import { check } from "./codec";
import { layout, build, defaultsOf } from "./doc";
import * as modem from "@rsl/modem";
import * as block from "@rsl/block";
import { typeOf } from "./registry";
import type { Scenario } from "./scenario";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const num = (v: unknown, min = -Infinity, max = Infinity) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const isValue = (v: unknown) => ["number", "boolean", "string"].includes(typeof v);
const isSettings = (v: unknown) => isObj(v) && Object.values(v).every(isValue);

/** [field, is it right, what it has to be] */
type Check = [string, boolean, string];
const CATALOG: Record<string, { into: Record<string, unknown>; checks: (e: Obj) => Check[] }> = {
    antennas: { into: ANTENNAS, checks: e => [["type", isText(e.type) && !!typeOf(e.type), "has to be a block type"], ["label", isText(e.label), "has to be text"],
        ["params", isSettings(e.params), "has to be settings"], ["extra", e.extra === undefined || isSettings(e.extra), "has to be settings"]] },
    sites: { into: SITES, checks: e => [["name", isText(e.name), "has to be text"], ["latDeg", num(e.latDeg, -90, 90), "has to be from -90 to 90"],
        ["lonDeg", num(e.lonDeg, -180, 180), "has to be from -180 to 180"], ["heightM", num(e.heightM), "has to be a number"]] },
    bands: { into: BANDS, checks: e => [["name", isText(e.name), "has to be text"], ["fromHz", num(e.fromHz, 0), "has to be a frequency"],
        ["toHz", num(e.toHz) && (e.toHz as number) > (e.fromHz as number), "has to be above fromHz"]] },
    faults: { into: FAULTS, checks: e => [["role", ["tx", "txant", "path", "rxant", "lna", "relay"].includes(e.role as string), "has to be tx, txant, path, rxant, lna or relay"],
        ["param", isText(e.param), "has to name a setting"], ["value", isValue(e.value), "has to be a value"], ["note", isText(e.note), "has to be text"]] },
};
const SECTIONS = [...Object.keys(CATALOG), "links", "scenarios"];

/** replaces the entry with the same id where it is, or appends */
function merge<T extends { id: string }>(into: T[], entry: T) {
    const i = into.findIndex(x => x.id === entry.id);
    if (i < 0) into.push(entry); else into[i] = entry;
}
/** an id stands for one thing: what the other list had under it goes */
function drop(from: { id: string }[], id: string) {
    const i = from.findIndex(x => x.id === id);
    if (i >= 0) from.splice(i, 1);
}

export function addContent(file: object, name = "content"): void {
    const fail = (what: string): never => { throw new Error(`${name}: ${what}`); };
    if (!isObj(file)) fail("is not an object");
    const content = file as Obj;
    for (const section of Object.keys(content))
        if (!SECTIONS.includes(section)) fail(`${section} is not a section of this page (it takes ${SECTIONS.join(", ")})`);

    /** an entry of a list, checked by `use`, with where it is in the message of what is wrong */
    const each = <T>(section: string, use: (entry: Obj) => T): T[] => {
        const list = content[section] ?? [];
        if (!Array.isArray(list)) fail(`${section} has to be a list`);
        return (list as unknown[]).map((e, i) => {
            const where = `${section}[${isObj(e) && isText(e.id) ? e.id : i}]`;
            if (!isObj(e) || !isText(e.id)) fail(`${where}.id has to be text`);
            const entry = e as Obj;
            if (entry.id === "free" || entry.id === "custom") fail(`${where}.id is taken by the page itself`);
            try { return use(structuredClone(entry)); }
            catch (err) { return fail(`${where} ${(err as Error).message}`); }
        });
    };

    // links are checked against the catalog with this file's parts in it, so the parts go in first and come out on failure
    const before = Object.values(CATALOG).map(c => ({ ...c.into }));
    try {
        for (const [section, { into, checks }] of Object.entries(CATALOG)) {
            const entries = content[section] ?? {};
            if (!isObj(entries)) fail(`${section} has to be an object of parts by name`);
            for (const [key, e] of Object.entries(entries as Obj)) {
                if (!isObj(e)) fail(`${section}[${key}] is not an object`);
                const wrong = checks(e as Obj).find(c => !c[1]);
                if (wrong) fail(`${section}[${key}].${wrong[0]} ${wrong[2]}`);
                into[key] = structuredClone(e);
            }
        }
        // every antenna of the file has to be one its block takes, and every link there already has to still be one
        for (const [key, a] of Object.entries((content.antennas ?? {}) as Record<string, { type: string; params: Obj }>)) {
            const type = typeOf(a.type)!, shared = { link: new modem.LinkFormat(), station: new block.ReferenceStation() };
            try { type.make({ role: "rx", ...a.params } as never, defaultsOf(type.extra), shared); }
            catch (err) { fail(`antennas[${key}] ${(err as Error).message}`); }
        }
        const replaced = new Set(((content.links ?? []) as { id?: unknown }[]).map?.(l => l?.id));
        if (Object.keys(CATALOG).some(section => section in content)) for (const l of LINK_FILES) {
            if (replaced.has(l.id)) continue;
            try { build(linkScenario(structuredClone(l)).doc); }
            catch (err) { fail(`would break the link '${l.id}': ${(err as Error).message}`); }
        }
        const links = each("links", e => { build(linkScenario(structuredClone(e)).doc); return e as unknown as LinkSpec; });
        const scenarios = each("scenarios", e => {
            const s = e as unknown as Scenario, arranged = Array.isArray(s.doc?.nodes) && s.doc.nodes.every(n => num(n?.x) && num(n?.y));
            check(s);
            if (!arranged) layout(s.doc);
            return s;
        });
        for (const l of links) { drop(SCENARIOS, l.id); merge(LINK_FILES, l); }
        for (const s of scenarios) { drop(LINK_FILES, s.id); merge(SCENARIOS, s); }
    } catch (err) {
        Object.values(CATALOG).forEach(({ into }, i) => {
            for (const key of Object.keys(into)) delete into[key];
            Object.assign(into, before[i]);
        });
        throw err;
    }
}
