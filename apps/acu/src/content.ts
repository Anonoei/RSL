// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Adds the sites, antennas and lessons of a content file. The whole file is checked before anything changes. */
import { SITES, ANTENNAS, DISH_SIZES, Site, AntennaRecord, antennaOf } from "./scenario/station";
import { KU } from "./scenario/band";
import { LESSONS, CONTROLS, PANELS, STEPS, Lesson } from "./lessons";
import { FAULTS, MODES } from "./operations";
import { LEVELS } from "@rsl/block";
import { EXTRAS } from "./visibility";

type Obj = Record<string, unknown>;
/** [field, is it right, what it has to be] */
type Check = [string, boolean, string];

const SECTIONS = ["sites", "antennas", "lessons"];
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown) => typeof v === "string" && v.length > 0;
const num = (v: unknown, min = -Infinity, max = Infinity) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const optional = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v);
const texts = (v: unknown) => Array.isArray(v) && v.every(isText);
const among = (v: unknown, known: readonly unknown[]) => Array.isArray(v) && v.every(x => known.includes(x));

function siteChecks(s: Obj): Check[] {
    return [["name", isText(s.name), "has to be text"], ["latDeg", num(s.latDeg, -90, 90), "has to be from -90 to 90"],
        ["lonDeg", num(s.lonDeg, -180, 180), "has to be from -180 to 180"], ["altM", num(s.altM), "has to be a number"]];
}

const AXIS_FIELDS = ["fastDegS", "slowDegS", "accelDegS2", "backlashDeg", "encoderDeg", "minDeg", "maxDeg", "minPulseS"];
/** the axis divides by these, or would never get anywhere */
const POSITIVE = ["fastDegS", "slowDegS", "accelDegS2", "encoderDeg"];
const isAxis = (v: unknown) => isObj(v) && AXIS_FIELDS.every(x => num(v[x])) && POSITIVE.every(x => (v[x] as number) > 0)
    && num(v.backlashDeg, 0) && num(v.minPulseS, 0) && (v.minDeg as number) < (v.maxDeg as number);
function antennaChecks(a: Obj): Check[] {
    const numbers = ["efficiency", "blockageRatio", "antennaTempK", "feedLossDb", "cableLossDb", "omtIsolationDb", "feedAxialRatioDb", "windDeg", "lnbGainDb"];
    return [
        ["diameterM", num(a.diameterM) && (a.diameterM as number) > 0, "has to be more than 0"],
        ["optics", a.optics === "offset" || a.optics === "center-fed", "has to be offset or center-fed"],
        ["bucW", num(a.bucW) && (a.bucW as number) > 0, "has to be more than 0"],
        ...numbers.map((f): Check => [f, num(a[f]), "has to be a number"]),
        ...["az", "el", "pol"].map((f): Check => [f, isAxis(a[f]), `needs the numbers ${AXIS_FIELDS.join(", ")}: speeds, acceleration and encoder step above 0, minDeg below maxDeg`]),
    ];
}

/** what a goal's condition needs besides its kind */
const CONDITIONS: Record<string, (c: Obj) => boolean> = {
    offAxis: c => num(c.beamwidths), polarization: c => num(c.deg), faultsClear: () => true, stowed: () => true,
    loggedIn: c => c.level === "operator" || c.level === "supervisor", mode: c => (MODES as unknown[]).includes(c.mode),
    carrier: c => num(c.satellite, 0) && num(c.symbolRate) && num(c.powerW),
};
const isGoal = (g: unknown) => isObj(g) && num(g.holdS, 0) && Array.isArray(g.conditions) && g.conditions.length > 0
    && g.conditions.every(c => isObj(c) && Object.keys(CONDITIONS).includes(c.kind as string) && CONDITIONS[c.kind as string]!(c));

function lessonChecks(l: Obj, sites: string[], sizes: number[]): Check[] {
    const ids = CONTROLS.map(c => c.id), marks = [...ids, ...PANELS];
    const setting = ([id, v]: [string, unknown]) => {
        const c = CONTROLS.find(x => x.id === id);
        if (!c) return false;
        if (c.type === "enum") return ((id === "site" ? sites : id === "dish" ? sizes : c.options!) as unknown[]).includes(v);
        return c.type === "bool" ? typeof v === "boolean" : num(v, c.min, c.max);
    };
    const ops = l.ops;
    return [
        ["id", isText(l.id), "has to be text"], ["title", isText(l.title), "has to be text"], ["task", isText(l.task), "has to be text"],
        ["background", optional(l.background, isText), "has to be text"], ["hints", optional(l.hints, texts), "has to be a list of texts"],
        ["settings", optional(l.settings, v => isObj(v) && Object.entries(v).every(setting)), `takes ${ids.join(", ")}, each with a value it allows`],
        ["lock", optional(l.lock, v => among(v, marks)), `takes ${marks.join(", ")}`],
        ["highlight", optional(l.highlight, v => among(v, marks)), `takes ${marks.join(", ")}`],
        ["tab", optional(l.tab, v => (STEPS as readonly unknown[]).includes(v)), `has to be one of ${STEPS.join(", ")}`],
        ["level", optional(l.level, v => (LEVELS as readonly unknown[]).includes(v)), `has to be one of ${LEVELS.join(", ")}`],
        ["maxLevel", optional(l.maxLevel, v => (LEVELS as readonly unknown[]).includes(v)), `has to be one of ${LEVELS.join(", ")}`],
        ["show", optional(l.show, v => among(v, [...PANELS, ...EXTRAS])), `takes ${[...PANELS, ...EXTRAS].join(", ")}`],
        ["select", optional(l.select, v => v === "linear" || v === "circular" || num(v, 0)), "has to be a number, linear or circular"],
        ["ops", optional(ops, v => isObj(v) && optional(v.access, x => typeof x === "boolean")
            && optional(v.faults, x => among(x, Object.keys(FAULTS))) && optional(v.mode, x => (MODES as unknown[]).includes(x))),
            `takes access, faults (${Object.keys(FAULTS).join(", ")}) and mode (${MODES.join(", ")})`],
        ["goal", optional(l.goal, isGoal), `needs holdS and conditions of the kinds ${Object.keys(CONDITIONS).join(", ")}`],
    ];
}

/** replaces the entry with the same key where it is, or appends */
function merge<T>(into: T[], entries: T[], key: keyof T) {
    for (const entry of entries) {
        const i = into.findIndex(x => x[key] === entry[key]);
        if (i < 0) into.push(entry); else into[i] = entry;
    }
}

export function addContent(file: object, name = "content"): void {
    const fail = (what: string): never => { throw new Error(`${name}: ${what}`); };
    if (!isObj(file)) fail("is not an object");
    const content = file as Obj;
    for (const section of Object.keys(content))
        if (!SECTIONS.includes(section)) fail(`${section} is not a section of this page (it takes ${SECTIONS.join(", ")})`);

    const entries = <T>(section: string, key: string, checks: (e: Obj) => Check[]): T[] => {
        const list = content[section] ?? [];
        if (!Array.isArray(list)) fail(`${section} has to be a list`);
        return (list as unknown[]).map((e, i) => {
            if (!isObj(e)) fail(`${section}[${i}] is not an object`);
            const entry = e as Obj, wrong = checks(entry).find(c => !c[1]);
            if (wrong) fail(`${section}[${entry[key] ?? i}].${wrong[0]} ${wrong[2]}`);
            return structuredClone(entry) as T;
        });
    };
    const sites = entries<Site>("sites", "name", siteChecks);
    const antennas = entries<AntennaRecord>("antennas", "diameterM", antennaChecks);
    // the antenna model knows the ranges of its own settings
    for (const a of antennas) {
        try { antennaOf({ ...a, lnb: { nfDb: KU.lnbNfDb, gainDb: a.lnbGainDb }, bucMaxW: a.bucW }); }
        catch (e) { fail(`antennas[${a.diameterM}] ${(e as Error).message}`); }
    }
    const names = [...SITES, ...sites].map(s => s.name), sizes = [...ANTENNAS, ...antennas].map(a => a.diameterM);
    const lessons = entries<Lesson>("lessons", "id", l => lessonChecks(l, names, sizes));

    merge(SITES, sites, "name");
    merge(ANTENNAS, antennas, "diameterM");
    ANTENNAS.sort((a, b) => a.diameterM - b.diameterM);
    DISH_SIZES.splice(0, DISH_SIZES.length, ...ANTENNAS.map(a => a.diameterM));
    merge(LESSONS, lessons, "id");
}
