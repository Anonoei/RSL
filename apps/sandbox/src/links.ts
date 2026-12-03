// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Links described as data. A link file says what is at each end (a transmitter, an antenna, a receiver), what lies between
 * them (a path, and perhaps a fading channel) and what the student should achieve; `linkScenario` turns it into a
 * scenario. Nothing in it is about satellites: a hop between towers, a handheld and a repeater, a shortwave circuit and a
 * medium-wave ground wave are all the same kind of file. The content files hold a list of them.
 */
import type { Goal, Level } from "@rsl/block";
import { isLevel } from "@rsl/block";
import { emptyDoc, layout, GraphDoc } from "./doc";
import { typeOf } from "./registry";
import type { Params } from "./registry";
import { greatCircle, siteAttenuationDb } from "@rsl/rf";
import { ANTENNAS, BANDS, FAULTS, SITES } from "./catalog";
import type { Fault } from "./catalog";
import { Scenario, openPolicy } from "./scenario";

/** a block of the link: its type and its settings, or the name of a part of the catalog ("antenna:dish-1.2m") with settings to change */
export interface LinkBlock {
    type?: string; ref?: string; label?: string; params?: Params; extra?: Params;
    /** an Atmosphere block that takes its rain and gas loss from the climate maps (derived from ERA5) for a site of the catalog, over a path that rises at this elevation */
    climate?: { site: string; elevationDeg: number; percent?: number };
}

/** a relay: what receives the link at its end, amplifies, and sends it on over another leg */
export interface Relay { gainDb: number; txAntenna: LinkBlock; path: LinkBlock[]; rxAntenna: LinkBlock; lna?: { gainDb: number; nfDb: number } }

/** a fault of the catalog by name, or one spelled out ("node" is a block of the link) */
export type LinkFault = string | { node: string; param: string; value: number | boolean | string; note?: string };

export interface LinkSpec {
    /** a short name, for the address and the list */
    id: string;
    title: string;
    task: string;
    background?: string;
    hints?: string[];
    /** the radio that sends: the carrier, the modulation and the power at the antenna */
    tx: { carrierHz: number; symbolRate: number; modulation?: string; powerDbm: number; seed?: number };
    txAntenna: LinkBlock;
    /** the path, and what else lies on it (fading, atmosphere), in order */
    path: LinkBlock[];
    rxAntenna: LinkBlock;
    /** the first amplifier of the receiver, if there is one */
    lna?: { gainDb: number; nfDb: number };
    /** a band of the catalog that the carrier has to be inside */
    band?: string;
    /** sites of the catalog: the distance between them is the first path block's distance (unless the file gives one) and their heights are the antennas' */
    sites?: { tx: string; rx: string };
    /** more legs after the first: each ends at a relay that amplifies the signal and sends it on */
    relays?: Relay[];
    /** what is wrong with the link when the student gets it */
    faults?: LinkFault[];
    /** the carrier-to-noise ratio, in the bandwidth of one symbol rate, that the receiver needs (dB): what the student has to reach */
    requiredCnDb?: number;
    /** what the student may not change to get there: "tx.powerDbm", "path.distanceM" and so on, by the names `tx`, `txant`, `path1`, `path2`..., `rxant` */
    lock?: string[];
    /** the block types that may be added (any when absent) */
    palette?: string[];
    /** whether blocks may be added and wired (default: only settings change) */
    free?: boolean;
    /** how much the page shows: basic (default), advanced or expert */
    level?: Level;
    /** the highest level a student may switch to */
    maxLevel?: Level;
}

const PROBLEM = "a link file";
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const isSettings = (v: unknown) => v === undefined || (isObj(v) && Object.values(v).every(x => ["number", "boolean", "string"].includes(typeof x)));

/** a block of a link file with what it refers to filled in */
function resolve(b: LinkBlock, what: string): Required<Pick<LinkBlock, "type">> & LinkBlock {
    if (b.ref === undefined) return b as never;
    const m = /^antenna:(.+)$/.exec(b.ref), part = m ? ANTENNAS[m[1]!] : undefined;
    if (!part) throw new Error(`${PROBLEM}: ${what} refers to '${b.ref}', which is not in the catalog (antenna:${Object.keys(ANTENNAS).join(", antenna:")})`);
    return { type: part.type, label: b.label ?? part.label, params: { ...part.params, ...(b.params ?? {}) }, ...(part.extra || b.extra ? { extra: { ...part.extra, ...(b.extra ?? {}) } } : {}) };
}

/** a link read from outside, checked as far as it can be before it is built */
export function checkLink(x: unknown): LinkSpec {
    const need = (ok: boolean, what: string) => { if (!ok) throw new Error(`${PROBLEM}: ${what}`); };
    need(isObj(x), "is not an object");
    const s = x as unknown as LinkSpec;
    need(isText(s.id) && /^[\w-]+$/.test(s.id), "needs an id of letters, digits, - and _");
    need(isText(s.title) && isText(s.task), "needs a title and a task");
    need(s.background === undefined || typeof s.background === "string", "background has to be text");
    need(s.hints === undefined || (Array.isArray(s.hints) && s.hints.every(isText)), "hints have to be a list of texts");
    need(isObj(s.tx) && num(s.tx.carrierHz) && s.tx.carrierHz > 0 && num(s.tx.symbolRate) && s.tx.symbolRate > 0 && num(s.tx.powerDbm), "tx needs a carrier, a symbol rate and a power");
    need(s.tx.seed === undefined || num(s.tx.seed), "tx seed has to be a number");
    need(s.tx.modulation === undefined || isText(s.tx.modulation), "tx modulation has to be a name");
    const block = (b: unknown, what: string) => {
        need(isObj(b) && (isText(b.type) || isText(b.ref)) && isSettings(b.params) && isSettings(b.extra) && (b.label === undefined || typeof b.label === "string"), `${what} needs a block type (or the name of a catalog part) and settings`);
        const r = resolve(b as LinkBlock, what), c = (b as LinkBlock).climate;
        need(!!typeOf(r.type), `${what} is a block type that does not exist: '${r.type}'`);
        need(c === undefined || (r.type === "Atmosphere" && isObj(c) && isText(c.site) && !!SITES[c.site] && num(c.elevationDeg) && c.elevationDeg >= 5 && c.elevationDeg <= 90 && (c.percent === undefined || (num(c.percent) && c.percent >= 0.001 && c.percent <= 5))),
            `${what}: climate belongs on an Atmosphere block, with a site of the catalog, an elevation from 5 to 90 degrees and a percent from 0.001 to 5`);
    };
    block(s.txAntenna, "txAntenna"); block(s.rxAntenna, "rxAntenna");
    const legPath = (path: unknown, what: string) => {
        need(Array.isArray(path) && path.length > 0 && path.length <= 8, `${what} needs one to eight blocks`);
        (path as unknown[]).forEach((b, i) => block(b, `${what} ${i + 1}`));
    };
    legPath(s.path, "path");
    need(s.lna === undefined || (isObj(s.lna) && num(s.lna.gainDb) && num(s.lna.nfDb)), "lna needs a gain and a noise figure");
    need(s.band === undefined || (isText(s.band) && !!BANDS[s.band]), `band is not in the catalog (${Object.keys(BANDS).join(", ")})`);
    if (s.band) need(s.tx.carrierHz >= BANDS[s.band]!.fromHz && s.tx.carrierHz <= BANDS[s.band]!.toHz, `the carrier, ${(s.tx.carrierHz / 1e6).toFixed(3)} MHz, is outside the band ${BANDS[s.band]!.name} (${BANDS[s.band]!.fromHz / 1e6} to ${BANDS[s.band]!.toHz / 1e6} MHz)`);
    need(s.sites === undefined || (isObj(s.sites) && isText(s.sites.tx) && isText(s.sites.rx) && !!SITES[s.sites.tx] && !!SITES[s.sites.rx]), `sites need two names of the catalog (${Object.keys(SITES).join(", ")})`);
    need(s.relays === undefined || (Array.isArray(s.relays) && s.relays.length <= 4), "relays have to be a list of up to four");
    (s.relays ?? []).forEach((r, i) => {
        need(isObj(r) && num(r.gainDb), `relay ${i + 1} needs a gain`);
        block(r.txAntenna, `relay ${i + 1} txAntenna`); block(r.rxAntenna, `relay ${i + 1} rxAntenna`); legPath(r.path, `relay ${i + 1} path`);
        need(r.lna === undefined || (isObj(r.lna) && num(r.lna.gainDb) && num(r.lna.nfDb)), `relay ${i + 1} lna needs a gain and a noise figure`);
    });
    need(s.faults === undefined || (Array.isArray(s.faults) && s.faults.every(f => (isText(f) && !!FAULTS[f]) || (isObj(f) && isText(f.node) && isText(f.param) && ["number", "boolean", "string"].includes(typeof f.value)))), `faults are names of the catalog (${Object.keys(FAULTS).join(", ")}) or a block, a setting and a value`);
    need(s.requiredCnDb === undefined || num(s.requiredCnDb), "requiredCnDb has to be a number");
    need(s.lock === undefined || (Array.isArray(s.lock) && s.lock.every(isText)), "lock has to be a list of names");
    need(s.palette === undefined || (Array.isArray(s.palette) && s.palette.every(isText)), "palette has to be a list of block types");
    need(s.level === undefined || isLevel(s.level), "level has to be basic, advanced or expert");
    need(s.maxLevel === undefined || isLevel(s.maxLevel), "maxLevel has to be basic, advanced or expert");
    return s;
}

/** the names of the path blocks of leg `leg` (0 is the first): path, path2, path3... and, on the later legs, leg2, leg2b... */
const pathId = (leg: number, i: number) => leg === 0 ? (i === 0 ? "path" : `path${i + 1}`) : `leg${leg + 1}${i === 0 ? "" : String.fromCharCode(97 + i)}`;

/** the scenario of a link file; throws if the file is not a link */
export function linkScenario(spec: unknown): Scenario {
    const s = checkLink(spec), SPS = 8, SPAN = 16;
    const doc: GraphDoc = emptyDoc(s.title);
    const add = (id: string, raw: LinkBlock, label: string, role?: string) => {
        const b = resolve(raw, id), params: Params = { ...(role ? { role } : {}), ...(b.params ?? {}) };
        if (raw.climate) {
            const site = SITES[raw.climate.site]!, a = siteAttenuationDb({ latDeg: site.latDeg, lonDeg: site.lonDeg, freqHz: s.tx.carrierHz, elevationDeg: raw.climate.elevationDeg,
                percent: raw.climate.percent ?? 0.01, stationHeightKm: site.heightM / 1e3 });
            params.rainDb ??= +a.rainDb.toFixed(2); params.gasDb ??= +a.gasDb.toFixed(2);
        }
        doc.nodes.push({ id, type: b.type, params, x: 0, y: 0, label: b.label ?? label, ...(b.extra ? { extra: { ...b.extra } } : {}) });
    };
    doc.nodes.push({ id: "tx", type: "ModSource", params: { modulation: s.tx.modulation ?? "qpsk", symbolRate: s.tx.symbolRate, sps: SPS, spanSymbols: SPAN, fc: s.tx.carrierHz, powerDbm: s.tx.powerDbm, seed: s.tx.seed ?? 1 }, x: 0, y: 0, label: "Transmitter" });
    const chain = ["tx"];
    let last = "tx";                                               // the block at the end of the receiver so far
    const leg = (n: number, txAntenna: LinkBlock, path: LinkBlock[], rxAntenna: LinkBlock, lna?: { gainDb: number; nfDb: number }) => {
        const tx = n === 0 ? "txant" : `txant${n + 1}`, rx = n === 0 ? "rxant" : `rxant${n + 1}`, amp = n === 0 ? "lna" : `lna${n + 1}`;
        add(tx, txAntenna, n === 0 ? "Transmit antenna" : `Relay ${n} transmit antenna`, "tx");
        path.forEach((b, i) => add(pathId(n, i), b, i === 0 ? (n === 0 ? "Path" : `Leg ${n + 1}`) : "Channel"));
        add(rx, rxAntenna, n === 0 ? "Receive antenna" : `Relay ${n} receive antenna`, "rx");
        chain.push(tx, ...path.map((_, i) => pathId(n, i)), rx);
        last = rx;
        if (lna) {
            doc.nodes.push({ id: amp, type: "Amplifier", params: { gainDb: lna.gainDb, nfDb: lna.nfDb }, x: 0, y: 0, label: n === 0 ? "LNA" : `Relay ${n} LNA` });
            chain.push(amp); last = amp;
        }
    };
    leg(0, s.txAntenna, s.path, s.rxAntenna, s.lna);
    (s.relays ?? []).forEach((r, i) => {
        const id = i === 0 ? "relay" : `relay${i + 1}`;
        doc.nodes.push({ id, type: "Amplifier", params: { gainDb: r.gainDb }, x: 0, y: 0, label: `Relay ${i + 1}` });
        chain.push(id);
        leg(i + 1, r.txAntenna, r.path, r.rxAntenna, r.lna);
    });
    doc.nodes.push({ id: "mf", type: "FIRBlock", params: {}, extra: { shape: "rrc", beta: 0.35, span: SPAN, sps: SPS }, x: 0, y: 0, label: "Matched filter" });
    chain.push("mf");
    chain.slice(1).forEach((to, i) => doc.edges.push({ from: chain[i]!, to, port: 0 }));

    // sites: the distance between them, and their heights where the blocks have a height
    let background = s.background;
    if (s.sites) {
        const a = SITES[s.sites.tx]!, b = SITES[s.sites.rx]!, d = greatCircle(a.latDeg, a.lonDeg, b.latDeg, b.lonDeg).distanceM;
        const first = doc.nodes.find(n => n.id === "path")!, has = (id: string, name: string) => typeOf(doc.nodes.find(n => n.id === id)!.type)?.params.some(p => p.name === name);
        if (has("path", "distanceM") && first.params.distanceM === undefined) first.params.distanceM = d;
        if (has("path", "txHeightM") && first.params.txHeightM === undefined) first.params.txHeightM = a.heightM;
        if (has("path", "rxHeightM") && first.params.rxHeightM === undefined) first.params.rxHeightM = b.heightM;
        background = `${background ? `${background} ` : ""}${a.name} to ${b.name}: ${(d / 1e3).toFixed(1)} km.`;
    }
    if (s.band) background = `${background ? `${background} ` : ""}Band: ${BANDS[s.band]!.name}.`;

    // faults: the catalog's by role, or by block
    const roleId: Record<Fault["role"], string> = { tx: "tx", txant: "txant", path: "path", rxant: "rxant", lna: "lna", relay: "relay" };
    const notes: string[] = [];
    for (const f of s.faults ?? []) {
        const fault = typeof f === "string" ? { node: roleId[FAULTS[f]!.role], param: FAULTS[f]!.param, value: FAULTS[f]!.value, note: FAULTS[f]!.note } : f;
        const node = doc.nodes.find(n => n.id === fault.node);
        if (!node) throw new Error(`${PROBLEM}: a fault is on '${fault.node}', which the link does not have`);
        if (!typeOf(node.type)?.params.some(p => p.name === fault.param)) throw new Error(`${PROBLEM}: '${fault.node}' has no setting '${fault.param}'`);
        node.params[fault.param] = fault.value;
        if (fault.note) notes.push(fault.note);
    }
    layout(doc);

    // the goal: enough carrier over the noise at the receiver's input, by the means the file leaves open
    const goal: Goal | undefined = s.requiredCnDb === undefined ? undefined : {
        holdS: 3e-3,
        conditions: [{ kind: "metric", node: last, metric: "cnDb", op: ">", value: s.requiredCnDb },
            ...(s.lock ?? []).filter(l => /^[\w-]+\.[\w-]+$/.test(l) && doc.nodes.some(n => n.id === l.split(".")[0])).map(l => {
                const [id, name] = l.split(".") as [string, string];
                return { kind: "setting", target: l, in: [doc.nodes.find(n => n.id === id)!.params[name]] };
            }).filter(c => c.in[0] !== undefined)],
    };
    return {
        id: s.id, doc,
        lesson: { title: s.title, task: s.task, ...(background ? { background } : {}), ...(s.hints || notes.length ? { hints: [...(s.hints ?? []), ...notes] } : {}), ...(goal ? { goal } : {}) },
        policy: { ...openPolicy(), structure: s.free ? "free" : "params", palette: s.palette ?? null, lock: [...(s.lock ?? [])], highlight: ["path"], ...(s.level ? { level: s.level } : {}), ...(s.maxLevel ? { maxLevel: s.maxLevel } : {}) },
    };
}

/** the links of the content files */
export const LINK_FILES: LinkSpec[] = [];
