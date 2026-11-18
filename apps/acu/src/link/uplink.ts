// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** The station's transmitter: its carriers and their intermodulation, what they drive on each satellite, and the NOC. */
import { reflectorResponse, couplingGain, pointingOffset, Reflector } from "@rsl/rf";
import { stationFeedTilt } from "@rsl/satellite";
import { Satellite } from "../scenario/satellites";
import { Transponder } from "../scenario/transponders";
import { Band, Pol, polTilt, otherPol, polJones } from "../scenario/band";
import { reachHz, lineWidthHz } from "../scenario/carriers";
import { beamLossDb } from "../scenario/footprint";
import { AntennaPackage, Site } from "../scenario/station";
import { atmosphereDb, lookAt } from "./environment";
import { gainAt, scheduledDrive } from "./transponder-state";
import { thirdOrder } from "./intermod";
import { RAD, db, undb } from "../util";

export interface UplinkCarrier {
    on: boolean;
    freqHz: number;
    mode: "cw" | "carrier";
    symbolRate: number;
    /** modulation and coding when `mode` is "carrier" */
    modcod: string;
    /** requested transmitter output, W (what it would give if it did not compress) */
    powerW: number;
}

export interface UplinkSettings {
    /** master transmit switch */
    on: boolean;
    /** transmit even when the interlock objects */
    override: boolean;
    carriers: UplinkCarrier[];
}

export const MAX_CARRIERS = 4;
export const TX_ROLLOFF = 0.25;
const WAVEGUIDE_DB = 0.3;
/** isolation between a satellite's two receive polarizations, dB */
const SAT_ISOLATION_DB = 33;
/** the transmitter's third-order intercept above its saturated output, dB */
const BUC_OIP3_DB = 7;
/** intermodulation products weaker than this below the strongest carrier are dropped */
const PRODUCT_FLOOR_DB = 70;

export const txBandwidthHz = (c: UplinkCarrier) => (c.mode === "cw" ? 1e3 : c.symbolRate * (1 + TX_ROLLOFF));

/** one signal leaving the transmitter: a carrier of ours, or an intermodulation product */
export interface Emission {
    /** index into the carrier list; undefined for an intermodulation product */
    carrier?: number;
    freqHz: number;
    /** symbol rate, 0 for a line */
    symbolRate: number;
    watts: number;
}

export interface Transmitter {
    emissions: Emission[];
    outputW: number;
    /** gain compression of the transmitter, dB */
    compressionDb: number;
    /** strongest intermodulation product relative to the strongest carrier, dB (-Infinity if none) */
    imDbc: number;
}

/**
 * The block upconverter / power amplifier: a Rapp limiter (smoothness 2) on the total power, plus third-order products
 * from its intercept point.
 */
export function transmitter(u: UplinkSettings, maxW: number): Transmitter {
    const active = u.on ? u.carriers.map((c, i) => ({ c, i })).filter(x => x.c.on && x.c.powerW > 0) : [];
    const wanted = active.reduce((s, x) => s + x.c.powerW, 0);
    if (!wanted) return { emissions: [], outputW: 0, compressionDb: 0, imDbc: -Infinity };
    const gain = 1 / Math.sqrt(1 + (wanted / maxW) ** 2);
    const carriers: Emission[] = active.map(({ c, i }) => ({ carrier: i, freqHz: c.freqHz, symbolRate: c.mode === "cw" ? 0 : c.symbolRate, watts: c.powerW * gain }));
    const oip3 = maxW * undb(BUC_OIP3_DB), strongest = Math.max(...carriers.map(e => e.watts));
    const products = thirdOrder(carriers.map(e => ({ freqHz: e.freqHz, widthHz: e.symbolRate, power: e.watts })), 1 / oip3 ** 2)
        .filter(p => p.power > strongest * undb(-PRODUCT_FLOOR_DB));
    const top = Math.max(0, ...products.map(p => p.power));
    return {
        emissions: [...carriers, ...products.map(p => ({ freqHz: p.freqHz, symbolRate: p.widthHz, watts: p.power }))],
        outputW: wanted * gain, compressionDb: -db(gain), imDbc: top ? db(top / strongest) : -Infinity,
    };
}

/** one emission arriving in one transponder */
export interface Arrival {
    emission: Emission;
    /** power flux density, effective on this transponder's polarization, dBW/m^2 */
    fluxDbWm2: number;
    /** input drive x^2 from this emission alone */
    drive: number;
    /** retransmitted power relative to saturated output */
    outRel: number;
}

/** what our signals do to one transponder */
export interface UplinkHit {
    satId: string;
    tpId: string;
    /** total transponder drive x^2, including its scheduled traffic */
    drive: number;
    arrivals: Arrival[];
}

export interface UplinkContext {
    site: Site;
    band: Band;
    pkg: AntennaPackage;
    reflector: Reflector;
    satellites: Satellite[];
    timeS: number;
    rainDb: number;
    pointing: { az: number; el: number; pol: number };
    /** polarization received on port X; the transmit port takes the orthogonal one */
    rxPol: Pol;
}

/** angle (linear) or ellipse orientation of a satellite's downlink polarization */
export const satTiltDeg = (sat: Satellite, pol: Pol) => polTilt(pol) + sat.polOffsetDeg;

/** station EIRP (dBW) toward a satellite, effective on each of its two receive polarizations */
export function eirpToward(ctx: UplinkContext, sat: Satellite, freqHz: number, powerW: number): Partial<Record<Pol, number>> | null {
    const look = lookAt(ctx.site, sat, ctx.timeS, true);
    if (look.elevationDeg <= 0) return null;
    const p = ctx.pointing, o = pointingOffset(p.az, p.el, look.azimuthDeg, look.elevationDeg);
    const tilt = stationFeedTilt(p.pol + 90, look.skewDeg, "uplink"), d = o.directionDeg * RAD;
    const station = polJones(otherPol(ctx.rxPol), tilt, ctx.pkg.feedAxialRatioDb);
    const r = reflectorResponse(ctx.reflector, freqHz, o.offAxisDeg * Math.cos(d), o.offAxisDeg * Math.sin(d), station);
    // a receive port is oriented opposite to the downlink polarization it is paired with
    const ports: Pol[] = sat.polarization === "circular" ? ["R", "L"] : ["H", "V"];
    const toPort = (pol: Pol) => couplingGain(r, polJones(pol, -satTiltDeg(sat, pol), sat.axialRatioDb));
    const iso = undb(-SAT_ISOLATION_DB), a = toPort(ports[0]!), b = toPort(ports[1]!), base = db(powerW) - WAVEGUIDE_DB;
    return { [ports[0]!]: base + db(a + iso * b), [ports[1]!]: base + db(b + iso * a) };
}

const spreadingDb = (rangeM: number) => db(4 * Math.PI * rangeM ** 2);
/** satellites farther than this from the beam are not worth computing */
export const CULL_DEG = 25;

export function computeUplink(ctx: UplinkContext, tx: Transmitter): UplinkHit[] {
    const hits: UplinkHit[] = [];
    if (!tx.emissions.length) return hits;
    for (const sat of ctx.satellites) {
        const look = lookAt(ctx.site, sat, ctx.timeS, true);
        if (look.elevationDeg <= 0 || pointingOffset(ctx.pointing.az, ctx.pointing.el, look.azimuthDeg, look.elevationDeg).offAxisDeg > CULL_DEG) continue;
        const covering = (f: number) => sat.transponders.filter(t => Math.abs(f - t.uplinkHz) <= t.bandwidthHz / 2);
        const loss = beamLossDb(sat.beam, sat.lonDeg, ctx.site.latDeg, ctx.site.lonDeg);
        const atm = atmosphereDb(ctx.band, look.elevationDeg, ctx.rainDb, true);
        const found = new Map<Transponder, Arrival[]>();
        // the antenna response varies slowly with frequency, so one evaluation per band serves every emission
        const at = tx.emissions[0]!.freqHz, unit = eirpToward(ctx, sat, at, 1);
        if (!unit) continue;
        for (const emission of tx.emissions) {
            for (const tp of covering(emission.freqHz)) {
                const flux = unit[tp.uplinkPol]! + db(emission.watts) - spreadingDb(look.rangeM) - atm;
                const drive = undb(flux - (tp.sfdDbWm2 + tp.padDb + loss));
                const list = found.get(tp) ?? [];
                list.push({ emission, fluxDbWm2: flux, drive, outRel: 0 });
                found.set(tp, list);
            }
        }
        for (const [tp, arrivals] of found) {
            const total = scheduledDrive(tp) + arrivals.reduce((s, a) => s + a.drive, 0);
            for (const a of arrivals) a.outRel = a.drive * gainAt(total);
            hits.push({ satId: sat.id, tpId: tp.id, drive: total, arrivals });
        }
    }
    return hits;
}

/** the center (uplink Hz) of the widest unscheduled slot in a transponder, and its width */
export function clearSlot(tp: Transponder, taken: UplinkCarrier[] = []): { freqHz: number; widthHz: number } {
    const used = [
        ...tp.carriers.map(c => {
            const half = reachHz(c);
            return [c.offsetHz - half, c.offsetHz + half] as const;
        }),
        ...taken.map(c => [c.freqHz - tp.uplinkHz - txBandwidthHz(c) / 2, c.freqHz - tp.uplinkHz + txBandwidthHz(c) / 2] as const),
    ].sort((a, b) => a[0] - b[0]);
    const edge = 0.46 * tp.bandwidthHz;
    let from = -edge, best = { freqHz: tp.uplinkHz, widthHz: 0 };
    for (const [lo, hi] of [...used, [edge, Infinity] as const]) {
        const to = Math.min(lo, edge);
        if (to - from > best.widthHz) best = { freqHz: tp.uplinkHz + (from + to) / 2, widthHz: to - from };
        from = Math.max(from, hi);
    }
    return best;
}

export interface Slot { transponder: Transponder; freqHz: number; widthHz: number }

/** the widest clear slot of each of a satellite's transponders on one downlink polarization, widest first */
export function clearSlots(sat: Satellite, pol: Pol): Slot[] {
    const on = sat.transponders.filter(t => t.pol === pol);
    return (on.length ? on : sat.transponders.filter(t => t.pol === sat.transponders[0]!.pol))
        .map(transponder => ({ transponder, ...clearSlot(transponder) }))
        .sort((a, b) => b.widthHz - a.widthHz);
}

/** acceptance limits of the (fictional) network operations center */
export const NOC_LIMITS = { xpdDb: 30, circularXpdDb: 27, minIboDb: 3, neighbourCiDb: 25, spuriousDbc: -30 };

export interface NocCarrier {
    index: number;
    /** transponder the carrier is in on the selected satellite */
    transponder: Transponder | undefined;
    iboDb: number;
    /** wanted over unwanted polarization at the satellite, dB */
    xpdDb: number;
    /** carrier level at the transponder output relative to saturation, dB */
    outDb: number;
}

export interface NocReport {
    carriers: NocCarrier[];
    neighbours: { satId: string; name: string; ciDb: number }[];
    transmitter: Transmitter;
    xpdLimitDb: number;
    violations: string[];
}

export function nocReport(ctx: UplinkContext, u: UplinkSettings, tx: Transmitter, hits: UplinkHit[], satId: string): NocReport | null {
    const sat = ctx.satellites.find(s => s.id === satId);
    if (!sat || !tx.emissions.length) return null;
    const wantedPol = ctx.rxPol, uplinkPol = otherPol(wantedPol);
    const xpdLimit = sat.polarization === "circular" ? NOC_LIMITS.circularXpdDb : NOC_LIMITS.xpdDb;
    const violations: string[] = [], carriers: NocCarrier[] = [], own = new Set<string>();
    for (const e of tx.emissions) {
        if (e.carrier === undefined) continue;
        const c = u.carriers[e.carrier]!, label = `carrier ${e.carrier + 1}`;
        const eirp = eirpToward(ctx, sat, e.freqHz, e.watts);
        if (!eirp) continue;
        const tp = sat.transponders.find(t => t.pol === wantedPol && Math.abs(e.freqHz - t.uplinkHz) <= t.bandwidthHz / 2);
        const arrival = hits.find(h => h.tpId === tp?.id)?.arrivals.find(a => a.emission === e);
        const compatible = uplinkPol in eirp;
        const xpd = compatible ? eirp[uplinkPol]! - eirp[otherPol(uplinkPol)]! : 0;
        const iboDb = arrival ? -db(arrival.drive) : Infinity;
        if (!compatible) violations.push(`${label}: ${sat.polarization} satellite, wrong feed polarization`);
        else if (xpd < xpdLimit) violations.push(`${label}: cross-pol isolation ${xpd.toFixed(1)} dB (need ${xpdLimit})`);
        if (!tp) violations.push(`${label}: no transponder at this frequency`);
        else {
            own.add(tp.id);
            if (Math.abs(e.freqHz - tp.uplinkHz) + txBandwidthHz(c) / 2 > tp.bandwidthHz / 2) violations.push(`${label}: spills over the edge of ${tp.id}`);
            for (const other of tp.carriers) {
                if (Math.abs(e.freqHz - tp.uplinkHz - other.offsetHz) < reachHz(other) + txBandwidthHz(c) / 2)
                    violations.push(`${label}: transmitting on top of carrier ${other.id}`);
            }
        }
        if (iboDb < NOC_LIMITS.minIboDb) violations.push(`${label}: overdriving: input back-off ${iboDb.toFixed(1)} dB`);
        carriers.push({ index: e.carrier, transponder: tp, iboDb, xpdDb: xpd, outDb: arrival ? db(arrival.outRel) : -Infinity });
    }
    if (tx.imDbc > NOC_LIMITS.spuriousDbc) violations.push(`transmitter intermodulation ${tx.imDbc.toFixed(1)} dBc: back off`);

    const neighbours: NocReport["neighbours"] = [];
    for (const other of ctx.satellites) {
        let worst = Infinity;
        for (const h of hits.filter(h => h.satId === other.id && !own.has(h.tpId))) {
            const t = other.transponders.find(t => t.id === h.tpId)!;
            for (const a of h.arrivals) {
                const bw = Math.max(a.emission.symbolRate * (1 + TX_ROLLOFF), 1e3);
                for (const c of t.carriers) {
                    const occ = lineWidthHz(c);
                    if (Math.abs(a.emission.freqHz - t.uplinkHz - c.offsetHz) > reachHz(c) + bw / 2) continue;
                    worst = Math.min(worst, c.powerDb - db(occ) - (db(a.outRel) - db(Math.max(bw, occ))));
                }
            }
        }
        if (worst === Infinity) continue;
        neighbours.push({ satId: other.id, name: other.name, ciDb: worst });
        if (worst < NOC_LIMITS.neighbourCiDb) violations.push(`interfering with ${other.name}: C/I ${worst.toFixed(1)} dB`);
    }
    return { carriers, neighbours: neighbours.sort((a, b) => a.ciDb - b.ciDb), transmitter: tx, xpdLimitDb: xpdLimit, violations };
}
