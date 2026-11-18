// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Automatic pointing routines. Each is a generator advanced once per simulation step. They see only what a real
 * controller sees: encoders, the receivers, the clock and published satellite data.
 */
import type { Acu } from "./acu";
import { AXES, AxisName } from "../mechanics/pedestal";
import { isCircular } from "../scenario/band";
import { Speed } from "../mechanics/axis";
import { clamp, db, undb, wrapPol, RAD } from "../util";

export type Routine<T = void> = Generator<void, T, void>;
export type Position = Partial<Record<AxisName, number>>;

export function* waitStill(acu: Acu): Routine {
    while (acu.plant.pedestal.moving) yield;
}

/**
 * Drive to encoder readings, all axes together. With `approach`, every axis arrives going upward, so the gear backlash is always taken
 * up on the same side.
 */
export function* moveTo(acu: Acu, target: Position, speed: Speed = "fast", approach = true): Routine {
    const ped = acu.plant.pedestal;
    const names = AXES.filter(a => target[a] !== undefined);
    /** the axes that first have to get below their target, to come back up to it */
    const below = new Set<AxisName>();
    for (const a of names) {
        const axis = ped[a], t = target[a]!;
        const margin = 1.5 * axis.spec.backlashDeg + 2 * axis.spec.encoderDeg;
        if (approach && axis.encoder > t - margin + axis.spec.encoderDeg) { axis.moveTo(t - margin, speed); below.add(a); }
        else axis.moveTo(t, speed);
    }
    // every axis moves at once: one that went below turns back as soon as it is there, whatever the others are doing
    while (below.size) {
        yield;
        for (const a of below) if (!ped[a].moving) { ped[a].moveTo(target[a]!, speed); below.delete(a); }
    }
    yield* waitStill(acu);
}

/** average the power in a band for `tauS` seconds; returns dBm with measurement noise */
export function* measure(acu: Acu, port: "X" | "Y", freqHz: number, bandwidthHz: number, tauS: number): Routine<number> {
    let sum = 0, n = 0;
    for (let t0 = acu.plant.timeS; ;) {
        yield;
        sum += acu.plant.power(port, freqHz, bandwidthHz); n++;
        if (acu.plant.timeS - t0 >= tauS - 1e-9) break;
    }
    return acu.plant.noisy(sum / n, bandwidthHz, tauS);
}

/** the beacon receiver's bandwidth, Hz */
export const TRACK_BW = 10e3;
function* beaconLevel(acu: Acu, satId: string, tauS = 0.2): Routine<number> {
    const b = acu.beacon(satId);
    return yield* measure(acu, b.port, b.freqHz, TRACK_BW, tauS);
}

/**
 * Step-track: bracket the maximum on each axis, then fit a parabola in dB (the main lobe is parabolic in dB). Returns
 * the peak level, or null, back where it started, when what it climbed is not the beacon.
 */
export function* stepTrack(acu: Acu, satId: string, passes = 2): Routine<number | null> {
    const hpbw = acu.beamwidthDeg(satId), { az, el } = acu.plant.pedestal, from = { az: az.encoder, el: el.encoder };
    acu.say(`step-track on ${acu.name(satId)}`);
    for (let pass = 0; pass < passes; pass++) {
        for (const a of ["el", "az"] as AxisName[]) {
            const axis = acu.plant.pedestal[a];
            const stretch = a === "az" ? 1 / Math.max(0.15, Math.cos(acu.plant.pedestal.el.encoder * RAD)) : 1;
            const step = Math.max(0.2 * hpbw * stretch, 3 * axis.spec.encoderDeg), start = axis.encoder;
            const seen = new Map<number, number>();
            function* at(k: number): Routine<number> {
                yield* moveTo(acu, { [a]: start + k * step });
                const level = yield* beaconLevel(acu, satId);
                seen.set(k, level);
                return level;
            }
            yield* at(-1); yield* at(0); yield* at(1);
            let best = 0;
            for (let guard = 0; guard < 30; guard++) {
                best = [...seen.keys()].reduce((x, y) => (seen.get(y)! > seen.get(x)! ? y : x));
                if (!seen.has(best + 1)) yield* at(best + 1);
                else if (!seen.has(best - 1)) yield* at(best - 1);
                else break;
            }
            const la = seen.get(best - 1) ?? seen.get(best)!, lb = seen.get(best)!, lc = seen.get(best + 1) ?? seen.get(best)!;
            const curve = la - 2 * lb + lc;
            const shift = curve < 0 ? clamp(0.5 * (la - lc) / curve, -0.5, 0.5) : 0;
            yield* moveTo(acu, { [a]: start + (best + shift) * step });
        }
    }
    const level = yield* beaconLevel(acu, satId, 1);
    if (!acu.beaconLocked(satId, level)) {
        acu.say(`step-track failed, ${acu.noBeacon(satId, level)}`);
        yield* moveTo(acu, from);
        return null;
    }
    acu.markPeak(satId, level);
    acu.say(`peaked: beacon ${level.toFixed(1)} dBm (predicted ${acu.expectedBeaconDbm(satId).toFixed(1)})`);
    return level;
}

/** grid offsets of a square spiral, ring by ring */
function* spiral(rings: number): Generator<[number, number]> {
    yield [0, 0];
    for (let k = 1; k <= rings; k++) {
        for (let j = -k + 1; j <= k; j++) yield [k, j];
        for (let i = k - 1; i >= -k; i--) yield [i, k];
        for (let j = k - 1; j >= -k; j--) yield [-k, j];
        for (let i = -k + 1; i <= k; i++) yield [i, -k];
    }
}

export const SCAN_RADIUS_DEG = 3;
/**
 * The least correlation with the published carrier plan that confirms a satellite, on a dish large enough to resolve it
 * (`Band.resolvingDishM`).
 */
export const PLAN_MATCH_MIN = 0.6;
const PLAN_LOOKS = 3, PLAN_LOOK_S = 2;
/** program track turns the feed once it is this far out, deg */
const POL_DEADBAND_DEG = 0.5;

/** the plan correlation averaged over a few looks, since bursting carriers come and go */
function* planLooks(acu: Acu, satId: string): Routine<number> {
    let sum = 0;
    for (let i = 0; i < PLAN_LOOKS; i++) {
        for (const t0 = acu.plant.timeS; i && acu.plant.timeS - t0 < PLAN_LOOK_S - 1e-9;) yield;
        sum += acu.planMatch(satId);
    }
    return sum / PLAN_LOOKS;
}

/** spiral search around the ephemeris position for the satellite's own beacon, then peak and confirm */
export function* acquire(acu: Acu, satId: string): Routine<boolean> {
    const hpbw = acu.beamwidthDeg(satId), step = 0.7 * hpbw, expected = acu.expectedBeaconDbm(satId);
    const b = acu.beacon(satId);
    const first = acu.target(satId);
    acu.say(`acquiring ${acu.name(satId)}: beacon ${(b.freqHz / 1e6).toFixed(2)} MHz, predicted ${expected.toFixed(1)} dBm`);
    yield* moveTo(acu, first);
    // a level this far below the prediction can only be the main lobe, never the first sidelobe (about -24 dB)
    const threshold = Math.max(expected - 10, acu.noiseFloorDbm(TRACK_BW) + 4);
    for (const [i, j] of spiral(Math.ceil(SCAN_RADIUS_DEG / step))) {
        const t = acu.target(satId);
        const el = t.el + j * step, az = t.az + i * step / Math.max(0.15, Math.cos(el * RAD));
        yield* moveTo(acu, { az, el }, "fast", false);
        const level = yield* beaconLevel(acu, satId, 0.1);
        if (level < threshold) continue;
        acu.say(`signal ${level.toFixed(1)} dBm at ${(i * step).toFixed(2)}, ${(j * step).toFixed(2)} deg from prediction`);
        const peak = yield* stepTrack(acu, satId);
        if (peak === null) { acu.say("continuing the search"); continue; }
        const { band, pkg } = acu.plant;
        if (pkg.diameterM < band.resolvingDishM) {
            acu.reference = null;
            acu.say(`${acu.name(satId)} not confirmed: a ${pkg.diameterM} m dish cannot resolve satellites at ${band.name} band `
                + `(${band.resolvingDishM} m or larger)`);
            return false;
        }
        const match = yield* planLooks(acu, satId);
        if (match < PLAN_MATCH_MIN) {
            acu.reference = null;
            acu.say(`${acu.name(satId)} not confirmed: carrier plan does not match `
                + `(correlation ${match.toFixed(2)}, need ${PLAN_MATCH_MIN})`);
            return false;
        }
        acu.say(`${acu.name(satId)} confirmed: beacon found, carrier plan correlation ${match.toFixed(2)}`);
        return true;
    }
    yield* moveTo(acu, acu.target(satId));
    acu.say(`${acu.name(satId)} not found within ${SCAN_RADIUS_DEG} deg`);
    return false;
}

/**
 * Polarization optimization: null the beacon on the cross-polarized port. The cross-port power is a sinusoid in twice
 * the feed angle, so three readings locate the null. A circular feed only trims a weak residual, so it is measured over
 * wide angles, in a narrower bandwidth and for longer. Returns the isolation, or null without a beacon to work on.
 */
export function* polOptimize(acu: Acu, satId: string): Routine<number | null> {
    const b = acu.beacon(satId), cross = b.port === "X" ? "Y" : "X", pol = acu.plant.pedestal.pol;
    // however the feed is turned, the two ports together hold the whole beacon
    const co0 = yield* measure(acu, b.port, b.freqHz, TRACK_BW, 1), x0 = yield* measure(acu, cross, b.freqHz, TRACK_BW, 1);
    const both = db(undb(co0) + undb(x0));
    if (!acu.beaconLocked(satId, both)) {
        acu.say(`polarization left alone, ${acu.noBeacon(satId, both)}`);
        return null;
    }
    acu.say("optimizing polarization on the cross-pol port");
    const circular = isCircular(acu.rxPol), bandwidth = circular ? 100 : 1e3, tau = circular ? 8 : 1.5;
    let null_ = pol.encoder;
    for (const half of circular ? [45, 45] : [30, 10, 5]) {
        const center = clamp(null_, pol.spec.minDeg + half + 1, pol.spec.maxDeg - half - 1);
        const rows: number[][] = [];
        for (const offset of [-half, 0, half]) {
            yield* moveTo(acu, { pol: center + offset });
            const dbm = yield* measure(acu, cross, b.freqHz, bandwidth, tau);
            const th = 2 * pol.encoder * RAD;
            rows.push([1, Math.cos(th), Math.sin(th), undb(dbm)]);
        }
        const [, c, s] = solve(rows);
        // nulls repeat every 180 degrees; the one in (-90, 90] is always within the axis limits
        null_ = wrapPol(0.5 * Math.atan2(-s!, -c!) / RAD);
    }
    yield* moveTo(acu, { pol: null_ });
    acu.polarizationPeaked(satId);
    const co = yield* measure(acu, b.port, b.freqHz, bandwidth, 1), x = yield* measure(acu, cross, b.freqHz, bandwidth, tau);
    acu.say(`pol set to ${pol.encoder.toFixed(1)} deg: cross-pol ${(co - x).toFixed(1)} dB down`);
    return co - x;
}

/** Gaussian elimination of an augmented 3x4 system */
function solve(m: number[][]): number[] {
    for (let c = 0; c < 3; c++) {
        let p = c;
        for (let r = c + 1; r < 3; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
        [m[c], m[p]] = [m[p]!, m[c]!];
        for (let r = 0; r < 3; r++) {
            if (r === c || m[c]![c] === 0) continue;
            const f = m[r]![c]! / m[c]![c]!;
            m[r] = m[r]!.map((v, k) => v - f * m[c]![k]!);
        }
    }
    return m.map((row, i) => row[3]! / (row[i] || 1));
}

/** peak, polarize, peak again */
export function* autoPeak(acu: Acu, satId: string): Routine {
    if ((yield* stepTrack(acu, satId, 1)) === null) return;
    if ((yield* polOptimize(acu, satId)) === null) return;
    yield* stepTrack(acu, satId, 1);
}

/**
 * Follow the ephemeris (and, for a linear feed, the polarization it predicts), corrected by the offsets found when
 * peaking, re-peaking every `repeakS` seconds (0 = never). Runs until aborted.
 */
export function* programTrack(acu: Acu, satId: string, repeakS = 600): Routine {
    if (acu.reference?.satId !== satId && (yield* stepTrack(acu, satId)) === null) return;
    acu.say(`program track on ${acu.name(satId)}`);
    let peakedAt = acu.plant.timeS;
    for (; ;) {
        const t = acu.target(satId), o = acu.reference!.offsets, ped = acu.plant.pedestal;
        const az = t.az + o.az, el = t.el + o.el, deadband = 0.04 * acu.beamwidthDeg(satId);
        const goal: Position = {};
        if (Math.abs(el - ped.el.encoder) > deadband || Math.abs(az - ped.az.encoder) * Math.cos(t.el * RAD) > deadband)
            Object.assign(goal, { az, el });
        // the nearer of the equivalent feed angles: they repeat every half turn
        const turn = isCircular(acu.rxPol) ? 0 : wrapPol(t.pol + o.pol - ped.pol.encoder);
        if (Math.abs(turn) > POL_DEADBAND_DEG) goal.pol = ped.pol.encoder + turn;
        if (Object.keys(goal).length) yield* moveTo(acu, goal);
        if (repeakS > 0 && acu.plant.timeS - peakedAt > repeakS) { yield* stepTrack(acu, satId, 1); peakedAt = acu.plant.timeS; }
        yield;
    }
}
