// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Lessons for the console: a starting station, what the student may change, and a goal that the simulator can check. */
import { Goal, Evaluate, Condition, Level } from "@rsl/block";
import { Simulator } from "./sim";
import { BandName } from "./scenario/band";
import { SITES, DISH_SIZES } from "./scenario/station";
import { clearSlots } from "./link/uplink";
import type { FaultKind, Role, Mode } from "./operations";

export type Setting = string | number | boolean;

/** a setting of the station that the page offers as a control (the same shape the shared panel draws) */
export interface AcuControl {
    id: string;
    label: string;
    type: "number" | "int" | "enum" | "bool";
    options?: (string | number)[];
    min?: number;
    max?: number;
    step?: number;
    unit?: string;
    default: Setting;
}

export const CONTROLS: AcuControl[] = [
    { id: "band", label: "Band", type: "enum", options: ["Ku", "C"], default: "Ku" },
    { id: "seed", label: "Sky seed", type: "int", min: 1, max: 9999, default: 1 },
    // the sites and sizes are those of the content files loaded so far
    { id: "site", label: "Site", type: "enum", get options() { return SITES.map(s => s.name); }, get default() { return SITES[0]?.name ?? ""; } },
    { id: "dish", label: "Antenna (m)", type: "enum", options: DISH_SIZES, default: 2.4 },
    { id: "rain", label: "Rain (at Ku)", type: "number", min: 0, max: 15, step: 0.5, unit: "dB", default: 0 },
    { id: "wind", label: "Wind", type: "number", min: 0, max: 5, step: 0.5, default: 0 },
];

/** the parts of the console a lesson can lock or point at, besides the settings above */
export const PANELS = ["satellites", "controller", "sky", "analyzer", "beacon", "uplink", "receiver", "beam", "footprint", "operations"];

/** the pages of the console */
export const STEPS = ["setup", "antenna", "receive", "transmit"] as const;
export type Step = typeof STEPS[number];

export interface Lesson {
    id: string;
    title: string;
    task: string;
    background?: string;
    hints?: string[];
    /** settings on top of the defaults */
    settings?: Record<string, Setting>;
    /** locked controls and panels */
    lock?: string[];
    /** panels worth a look */
    highlight?: string[];
    /** the page the lesson opens on */
    tab?: Step;
    /** the level the lesson starts at (basic) and the highest a student may switch to (expert) */
    level?: Level;
    maxLevel?: Level;
    /** panels and extras to show at any level, besides those highlighted */
    show?: string[];
    /** the satellite to select first: an index, or the first with this polarization */
    select?: number | "linear" | "circular";
    /** how the console starts: a login asked for, faults on the station, the operating mode */
    ops?: { access?: boolean; faults?: FaultKind[]; mode?: Mode };
    goal?: Goal;
}

/** the lessons of the content files */
export const LESSONS: Lesson[] = [];

export function lesson(id: string): Lesson {
    const l = LESSONS.find(x => x.id === id);
    if (!l) throw new Error(`no lesson '${id}'`);
    return { ...l, settings: { ...l.settings }, lock: l.lock ?? [], highlight: l.highlight ?? [] };
}

/** every setting, from the defaults and then `settings` */
export function valuesFor(settings: Record<string, Setting> = {}): Record<string, Setting> {
    return Object.fromEntries(CONTROLS.map(c => [c.id, settings[c.id] ?? c.default]));
}

/** a station for these settings; `errors: false` gives a mount without installation errors (for tests) */
export function create(settings: Record<string, Setting> = {}, o: { errors?: boolean; ops?: Lesson["ops"] } = {}): Simulator {
    const v = valuesFor(settings);
    const site = SITES.find(s => s.name === v.site) ?? SITES[0]!;
    const sim = new Simulator({ seed: Number(v.seed) || 1, site, diameterM: Number(v.dish), band: v.band as BandName, errors: o.errors });
    sim.rainDb = Number(v.rain);
    sim.pedestal.wind = Number(v.wind);
    if (o.ops?.access) sim.ops.requireAccess();
    for (const k of o.ops?.faults ?? []) sim.ops.inject(k);
    if (o.ops?.mode) sim.ops.setMode(o.ops.mode);
    sim.touch();
    return sim;
}

/** the satellite a lesson starts with */
export function firstSatellite(sim: Simulator, l: Pick<Lesson, "select">): string {
    const s = l.select ?? 0;
    const found = typeof s === "number" ? sim.satellites[s] : sim.satellites.find(x => x.polarization === s);
    return (found ?? sim.satellites[0]!).id;
}

/** a carrier a station has been told to put up */
export interface Assignment { satId: string; tpId: string; freqHz: number; symbolRate: number; powerW: number }

/** how near the assignment a carrier has to be */
const FREQ_TOLERANCE_HZ = 50e3, RATE_TOLERANCE = 0.01, POWER_TOLERANCE_DB = 0.5;

/**
 * The assignment of a "carrier" condition (`satellite`: an index; `symbolRate`; `powerW`) on this sky: the widest
 * clear slot of that satellite after the one where the station's default carrier waits, rounded to a kilohertz.
 */
export function assignment(sim: Simulator, c: Condition): Assignment | null {
    const sat = sim.satellites[c.satellite as number];
    if (!sat) return null;
    const slots = clearSlots(sat, sat.transponders[0]!.pol), slot = slots[1] ?? slots[0]!;
    return { satId: sat.id, tpId: slot.transponder.id, freqHz: Math.round(slot.freqHz / 1e3) * 1e3,
        symbolRate: c.symbolRate as number, powerW: c.powerW as number };
}

/**
 * What a lesson's goal can ask of the station, all of it about this instant.
 * offAxis: the beam lies within `beamwidths` half-power widths of the selected satellite.
 * polarization: on it (to a quarter beamwidth), with the linear feed within `deg` of the satellite's polarization.
 * faultsClear, loggedIn (`level`), mode (`mode`), stowed: the console's, whatever the sky is doing.
 * carrier: the assigned carrier, and no other, is radiated without the override and with no NOC violation.
 */
export function evaluator(sim: Simulator): Evaluate {
    const rank = { none: 0, operator: 1, supervisor: 2 };
    return c => {
        // what is about the console and not the sky
        if (c.kind === "faultsClear") return sim.ops.activeFaults.length === 0;
        if (c.kind === "loggedIn") return rank[sim.ops.level as Role] >= rank[c.level as Role];
        if (c.kind === "mode") return sim.ops.mode === c.mode;
        if (c.kind === "stowed") return sim.ops.stowed;
        const id = sim.acu.selected;
        if (!id) return false;
        if (c.kind === "carrier") {
            const want = assignment(sim, c), on = sim.uplink.carriers.filter(x => x.on), mine = on[0];
            if (!want || want.satId !== id || on.length !== 1 || !mine) return false;
            if (mine.mode !== "carrier" || Math.abs(mine.freqHz - want.freqHz) > FREQ_TOLERANCE_HZ
                || Math.abs(mine.symbolRate / want.symbolRate - 1) > RATE_TOLERANCE
                || Math.abs(10 * Math.log10(mine.powerW / want.powerW)) > POWER_TOLERANCE_DB) return false;
            const noc = sim.noc();
            return sim.uplink.on && !sim.uplink.override && sim.muteReason === null && !!noc
                && noc.carriers.some(x => x.transponder?.id === want.tpId) && noc.violations.length === 0;
        }
        const me = sim.truth().satellites.find(s => s.id === id);
        if (!me) return false;
        const ratio = me.offAxisDeg / sim.acu.beamwidthDeg(id);
        if (c.kind === "offAxis") return ratio < (c.beamwidths as number);
        if (c.kind === "polarization") return ratio < 0.25 && Number.isFinite(me.polErrorDeg) && Math.abs(me.polErrorDeg) < (c.deg as number);
        return false;
    };
}
