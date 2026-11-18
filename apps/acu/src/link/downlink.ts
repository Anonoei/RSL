// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Everything arriving at the two OMT ports, as spectral components at the analyzer input. Each satellite goes through
 * the same dish pattern (main lobe, nulls, sidelobes), polarization coupling and path. System noise is added once.
 */
import { reflectorResponse, couplingGain, pointingOffset, fspl, K_B } from "@rsl/rf";
import { stationFeedTilt } from "@rsl/satellite";
import { Pol, otherPol, polJones } from "../scenario/band";
import { Satellite } from "../scenario/satellites";
import { Transponder } from "../scenario/transponders";
import { carrierAt } from "../scenario/carriers";
import { beamLossDb } from "../scenario/footprint";
import { atmosphereDb, chainGainDb, lookAt, systemTempK } from "./environment";
import { gainAt, intermodK, relayDensity, scheduledDrive, channelShape } from "./transponder-state";
import { UplinkContext, UplinkHit, TX_ROLLOFF, CULL_DEG, satTiltDeg } from "./uplink";
import { Product, Tone, thirdOrder } from "./intermod";
import { RAD, undb } from "../util";

export type Port = "X" | "Y";
export type Shape =
    | { type: "rrc"; symbolRate: number; rolloff: number }
    | { type: "line" }
    | { type: "channel"; bandwidthHz: number }
    /** shares of the power in equal bins from `startHz` (relative to freqHz) */
    | { type: "bins"; startHz: number; stepHz: number; share: Float64Array };

export interface Component {
    satId: string;
    tpId?: string;
    carrierId?: string;
    /** "uplink" is one of our carriers (index in `uplink`) coming back */
    kind: "carrier" | "beacon" | "relay" | "uplink" | "intermod";
    uplink?: number;
    /** downlink polarization it was sent on */
    pol: Pol;
    /** RF frequency, Hz */
    freqHz: number;
    shape: Shape;
    /** watts at the analyzer input from each port; for a "channel" shape, W/Hz at the center */
    x: number;
    y: number;
}

export interface Received {
    components: Component[];
    /** system noise density at the analyzer input, W/Hz (the same on both ports) */
    noise: number;
    systemTempK: number;
}

/** intermodulation of one transponder, relative to its saturated output */
export interface Intermod { bins: Component["shape"] & { type: "bins" }; total: number; lines: Product[] }

const BINS = 160;

/** spread third-order products over a grid around the transponder (lines are kept exact), through the output filter */
function collect(tp: Transponder, products: Product[]): Intermod {
    const span = 2 * tp.bandwidthHz, step = span / BINS, power = new Float64Array(BINS), lines: Product[] = [];
    for (const p of products) {
        const df = p.freqHz - tp.downlinkHz, w = p.power * channelShape(df, tp.bandwidthHz);
        if (Math.abs(df) >= tp.bandwidthHz || w < 1e-12) continue;
        if (p.widthHz === 0) { lines.push({ ...p, power: w }); continue; }
        // a raised-cosine hump of total width twice the equivalent symbol rate
        const first = Math.max(0, Math.floor((df - p.widthHz + span / 2) / step)), last = Math.min(BINS - 1, Math.floor((df + p.widthHz + span / 2) / step));
        let sum = 0;
        const weight = (k: number) => 1 + Math.cos(Math.PI * Math.max(-1, Math.min(1, (-span / 2 + (k + 0.5) * step - df) / Math.max(p.widthHz, step))));
        for (let k = first; k <= last; k++) sum += weight(k);
        if (sum <= 0) { power[first] = power[first]! + w; continue; }
        for (let k = first; k <= last; k++) power[k] = power[k]! + w * weight(k) / sum;
    }
    const total = power.reduce((a, b) => a + b, 0);
    return { bins: { type: "bins", startHz: -span / 2, stepHz: step, share: power.map(v => (total ? v / total : 0)) }, total, lines };
}

export type IntermodCache = Map<string, { key: string; value: Intermod }>;

function intermodOf(tp: Transponder, ctx: UplinkContext, hit: UplinkHit | undefined, cache: IntermodCache): Intermod {
    const x0 = scheduledDrive(tp), drive = hit?.drive ?? x0;
    const active = tp.carriers.map(c => ({ c, now: carrierAt(c, ctx.timeS) })).filter(a => a.now.on);
    const key = `${drive.toPrecision(3)}|${active.map(a => `${a.c.id}@${Math.round(a.now.offsetHz / 2e5)}`).join()}|${
        hit?.arrivals.map(a => `${Math.round(a.emission.freqHz / 1e3)}:${a.emission.symbolRate}:${a.drive.toPrecision(3)}`).join() ?? ""}`;
    const known = cache.get(tp.id);
    if (known?.key === key) return known.value;
    // input drive is shared among the scheduled carriers in proportion to their nominal power
    const nominal = tp.carriers.reduce((s, c) => s + undb(c.powerDb), 0);
    const tones: Tone[] = active.map(({ c, now }) => ({ freqHz: tp.downlinkHz + now.offsetHz, widthHz: c.symbolRate, power: x0 * undb(c.powerDb) / nominal }));
    for (const a of hit?.arrivals ?? [])
        tones.push({ freqHz: a.emission.freqHz - ctx.band.translationHz, widthHz: a.emission.symbolRate, power: a.drive });
    // very weak signals (our leakage into a far satellite) make no products worth counting
    const value = collect(tp, thirdOrder(tones.filter(t => t.power > 1e-6), intermodK(drive)));
    cache.set(tp.id, { key, value });
    return value;
}

const PORT_TILT = { X: 0, Y: 90 };

export interface DownlinkOptions {
    /** only what can fall inside this RF window */
    window?: [number, number];
    cache?: IntermodCache;
}

export function computeDownlink(ctx: UplinkContext, hits: UplinkHit[], options: DownlinkOptions = {}): Received {
    const p = ctx.pointing, iso = undb(-ctx.pkg.omtIsolationDb), gain = chainGainDb(ctx.pkg);
    const tsys = systemTempK(ctx.band, ctx.pkg, p.el, ctx.rainDb);
    const cache = options.cache ?? new Map(), [lo, hi] = options.window ?? [0, Infinity];
    const near = (f: number, reach: number) => f + reach >= lo && f - reach <= hi;
    const components: Component[] = [];
    for (const sat of ctx.satellites) addSatellite(sat);

    function addSatellite(sat: Satellite) {
        const look = lookAt(ctx.site, sat, ctx.timeS, true);
        if (look.elevationDeg <= 0) return;
        const o = pointingOffset(p.az, p.el, look.azimuthDeg, look.elevationDeg), d = o.directionDeg * RAD;
        if (o.offAxisDeg > CULL_DEG) return;
        const right = o.offAxisDeg * Math.cos(d), up = o.offAxisDeg * Math.sin(d);
        const tilt = stationFeedTilt(p.pol, look.skewDeg, "downlink");
        const eirpBase = sat.beam.peakEirpDbw - beamLossDb(sat.beam, sat.lonDeg, ctx.site.latDeg, ctx.site.lonDeg);
        const atm = atmosphereDb(ctx.band, look.elevationDeg, ctx.rainDb);

        /** port power gains (analyzer watts per watt of EIRP) for a downlink polarization at one frequency */
        const portsAt = (freqHz: number) => {
            const resp = (["X", "Y"] as Port[]).map(port => reflectorResponse(ctx.reflector, freqHz, right, up,
                polJones(port === "X" ? ctx.rxPol : otherPol(ctx.rxPol), tilt + PORT_TILT[port], ctx.pkg.feedAxialRatioDb)));
            const path = undb(gain - fspl(look.rangeM, freqHz) - atm);
            return (pol: Pol) => {
                const wave = polJones(pol, satTiltDeg(sat, pol), sat.axialRatioDb);
                const gx = couplingGain(resp[0]!, wave), gy = couplingGain(resp[1]!, wave);
                return { x: path * (gx + iso * gy), y: path * (gy + iso * gx) };
            };
        };

        for (const b of sat.beacons) {
            if (!near(b.freqHz, 0)) continue;
            const g = portsAt(b.freqHz)(b.pol), w = undb(b.eirpDbw - (sat.beam.peakEirpDbw - eirpBase));
            components.push({ satId: sat.id, kind: "beacon", pol: b.pol, freqHz: b.freqHz, shape: { type: "line" }, x: w * g.x, y: w * g.y });
        }
        for (const tp of sat.transponders) {
            if (!near(tp.downlinkHz, tp.bandwidthHz)) continue;
            const g = portsAt(tp.downlinkHz)(tp.pol), eirpSat = eirpBase + tp.eirpOffsetDb;
            const hit = hits.find(h => h.tpId === tp.id), x0 = scheduledDrive(tp), drive = hit?.drive ?? x0;
            // an extra uplink raises the drive and compresses everything already in the transponder
            const compression = gainAt(drive) / gainAt(x0);
            const add = (c: Omit<Component, "satId" | "tpId" | "pol" | "x" | "y">, watts: number) =>
                components.push({ satId: sat.id, tpId: tp.id, pol: tp.pol, ...c, x: watts * g.x, y: watts * g.y });
            add({ kind: "relay", freqHz: tp.downlinkHz, shape: { type: "channel", bandwidthHz: tp.bandwidthHz } },
                relayDensity(sat, tp, eirpSat, drive));
            for (const c of tp.carriers) {
                const now = carrierAt(c, ctx.timeS);
                if (!now.on) continue;
                add({ carrierId: c.id, kind: "carrier", freqHz: tp.downlinkHz + now.offsetHz,
                    shape: c.symbolRate ? { type: "rrc", symbolRate: c.symbolRate, rolloff: c.rolloff } : { type: "line" } },
                    undb(eirpSat + c.powerDb) * compression);
            }
            for (const a of hit?.arrivals ?? []) {
                const e = a.emission;
                add({ kind: e.carrier === undefined ? "intermod" : "uplink", ...(e.carrier === undefined ? {} : { uplink: e.carrier }),
                    freqHz: e.freqHz - ctx.band.translationHz,
                    shape: e.symbolRate ? { type: "rrc", symbolRate: e.symbolRate, rolloff: TX_ROLLOFF } : { type: "line" } },
                    undb(eirpSat) * a.outRel);
            }
            const im = intermodOf(tp, ctx, hit, cache);
            if (im.total > 0) add({ kind: "intermod", freqHz: tp.downlinkHz, shape: im.bins }, undb(eirpSat) * im.total);
            for (const l of im.lines) add({ kind: "intermod", freqHz: l.freqHz, shape: { type: "line" } }, undb(eirpSat) * l.power);
        }
    }
    return { components, noise: K_B * tsys * undb(gain), systemTempK: tsys };
}
