// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Antenna control unit: manual commands, presets, routines and the event log. */
import { fspl } from "@rsl/rf";
import { Pedestal, AxisName } from "../mechanics/pedestal";
import { Speed } from "../mechanics/axis";
import { Satellite } from "../scenario/satellites";
import { Band, Pol, isCircular, polTilt } from "../scenario/band";
import { beamLossDb } from "../scenario/footprint";
import { occupiedHz } from "../scenario/carriers";
import { AntennaPackage, Site, antennaOf } from "../scenario/station";
import { atmosphereDb, chainGainDb, lookAt } from "../link/environment";
import type { Port } from "../link/downlink";
import { Routine, moveTo, stepTrack, acquire, polOptimize, autoPeak, programTrack, TRACK_BW } from "./routines";
import { db, wrap180, wrapPol, RAD } from "../util";

/** everything the controller can touch or read */
export interface Plant {
    readonly site: Site;
    readonly band: Band;
    readonly pkg: AntennaPackage;
    readonly satellites: Satellite[];
    readonly pedestal: Pedestal;
    readonly timeS: number;
    /** power in a band at a port, W, before measurement noise */
    power(port: Port, freqHz: number, bandwidthHz: number): number;
    /** a receiver reading of that power, dBm */
    noisy(watts: number, bandwidthHz: number, tauS: number): number;
    trace(port: Port, centerHz: number, spanHz: number, points: number, rbwHz: number): Float64Array;
    /** the controller is about to do something that must not happen while transmitting */
    inhibit(reason: string): void;
    /** another satellite has been selected */
    selectionChanged(): void;
    /** why the console does not let this command through (not logged in, wrong mode, a drive fault), or null */
    refuse?(action: "drive" | "routine" | "transmit", axis?: AxisName): string | null;
}

export interface Target { az: number; el: number; pol: number }

/** a beacon this far below its predicted level is not the main lobe (the first sidelobe is about -24 dB), dB */
export const PEAK_MARGIN_DB = 6;
/** and it has to stand this far above the receiver noise, dB */
const NOISE_MARGIN_DB = 4;

/** the beacon level, mount offsets, feed angle and receive polarization recorded at the last peak */
export interface Reference {
    satId: string; levelDbm: number; offsets: Target; polDeg: number; rxPol: Pol; timeS: number
}

export const ROUTINES = {
    acquire: { label: "Acquire", run: acquire },
    stepTrack: { label: "Step-track", run: stepTrack },
    polOptimize: { label: "Optimize polarization", run: polOptimize },
    autoPeak: { label: "Peak + pol", run: autoPeak },
    programTrack: { label: "Program track", run: programTrack },
} as const;
export type RoutineName = keyof typeof ROUTINES | "goto";

export class Acu {
    private chosen: string | null = null;
    /** polarization wanted on receive port X; the transmitter then uses the orthogonal one */
    rxPol: Pol = "H";
    speed: Speed = "fast";
    reference: Reference | null = null;
    log: { timeS: number; text: string }[] = [];
    private routine: { name: RoutineName; gen: Routine<unknown> } | null = null;

    constructor(readonly plant: Plant) {}

    get selected() { return this.chosen; }
    /** selecting a satellite also fits the matching feed (linear or circular) if the present one does not suit it */
    set selected(satId: string | null) {
        const changed = satId !== this.chosen;
        if (changed) this.plant.inhibit("satellite changed");
        this.chosen = satId;
        if (satId) this.fitFeed(satId);
        if (changed) this.plant.selectionChanged();
    }
    private fitFeed(satId: string) {
        const sat = this.satellite(satId);
        if (isCircular(this.rxPol) !== (sat.polarization === "circular")) {
            const first = this.rxPol === "H" || this.rxPol === "R";
            this.rxPol = sat.polarization === "circular" ? (first ? "R" : "L") : (first ? "H" : "V");
            this.say(`${sat.name} is ${sat.polarization}ly polarized: ${sat.polarization} feed fitted`);
        }
    }

    get mode(): string {
        if (this.routine) return this.routine.name === "goto" ? "Slewing" : ROUTINES[this.routine.name].label;
        return this.plant.pedestal.moving ? "Moving" : "Idle";
    }
    get busy() { return this.routine !== null; }
    /** a routine is searching or trimming, as against moving where told or following */
    get peaking() { return this.routine !== null && this.routine.name !== "goto" && this.routine.name !== "programTrack"; }

    /**
     * How far the mount is from the tracked position of the selected satellite: the ephemeris corrected by the last
     * peak, or the peaked feed angle for a circular feed. Null without a peak on it.
     */
    trackingError(): { beamwidths: number; polDeg: number } | null {
        const ref = this.reference;
        if (!ref || ref.satId !== this.selected) return null;
        const t = this.target(ref.satId), o = ref.offsets, e = this.plant.pedestal.encoders();
        const off = Math.hypot((e.az - t.az - o.az) * Math.cos(t.el * RAD), e.el - t.el - o.el);
        const pol = isCircular(this.rxPol) ? ref.polDeg : t.pol + o.pol;
        return { beamwidths: off / this.beamwidthDeg(ref.satId), polDeg: Math.abs(wrapPol(e.pol - pol)) };
    }

    say(text: string) {
        this.log.push({ timeS: this.plant.timeS, text });
        if (this.log.length > 200) this.log.shift();
    }

    private satellite(satId: string): Satellite {
        const s = this.plant.satellites.find(s => s.id === satId);
        if (!s) throw new Error(`unknown satellite ${satId}`);
        return s;
    }
    name(satId: string) { return this.satellite(satId).name; }

    /** pointing predicted from the published ephemeris, in encoder coordinates */
    target(satId: string): Target {
        const sat = this.satellite(satId), look = lookAt(this.plant.site, sat, this.plant.timeS);
        return {
            az: this.azEncoderFor(look.azimuthDeg), el: look.elevationDeg,
            // a circular feed has no published angle to preset; its orientation only trims the isolation
            pol: isCircular(this.rxPol) ? this.plant.pedestal.pol.encoder : wrapPol(look.skewDeg + polTilt(this.rxPol) + sat.polOffsetDeg),
        };
    }

    /**
     * The azimuth encoder reading for a compass bearing, in the turn the mount's travel covers. A bearing outside the
     * travel gives a reading beyond the nearer limit, where a move will stop.
     */
    azEncoderFor(bearingDeg: number): number {
        const { minDeg, maxDeg } = this.plant.pedestal.az.spec, middle = (minDeg + maxDeg) / 2;
        return middle + wrap180(bearingDeg - middle);
    }

    /** the satellite's beacon and the port it is co-polarized with */
    beacon(satId: string): { freqHz: number; port: Port } {
        const b = this.satellite(satId).beacons[0]!;
        return { freqHz: b.freqHz, port: b.pol === this.rxPol ? "X" : "Y" };
    }

    private dish(freqHz: number) {
        const a = antennaOf(this.plant.pkg);
        return { beamwidthDeg: a.beamwidthDeg(freqHz), gainDbi: a.effectiveGainDbi(freqHz, 0, 0) };
    }
    beamwidthDeg(satId: string): number { return this.dish(this.beacon(satId).freqHz).beamwidthDeg; }

    /** beacon level a perfectly pointed antenna should read in clear weather, dBm at the analyzer */
    expectedBeaconDbm(satId: string): number {
        const sat = this.satellite(satId), b = sat.beacons[0]!, look = lookAt(this.plant.site, sat, this.plant.timeS);
        const eirp = b.eirpDbw - beamLossDb(sat.beam, sat.lonDeg, this.plant.site.latDeg, this.plant.site.lonDeg);
        return eirp - fspl(look.rangeM, b.freqHz) - atmosphereDb(this.plant.band, look.elevationDeg, 0) + this.dish(b.freqHz).gainDbi
            + chainGainDb(this.plant.pkg) + 30;
    }

    /** receiver noise in a bandwidth, read just below the downlink band, dBm */
    noiseFloorDbm(bandwidthHz: number): number {
        return db(this.plant.power("X", this.plant.band.downlinkHz[0] - 20e6, bandwidthHz)) + 30;
    }

    /** correlation between the measured spectrum on port X and the satellite's published carrier plan */
    planMatch(satId: string): number {
        const [lo, hi] = this.plant.band.downlinkHz, n = 251, step = (hi - lo) / (n - 1);
        const seen = this.plant.trace("X", (lo + hi) / 2, hi - lo, n, step);
        const plan = Array.from({ length: n }, (_, i) => {
            const f = lo + i * step;
            let w = 0.02;
            for (const t of this.satellite(satId).transponders) {
                if (t.pol !== this.rxPol || Math.abs(f - t.downlinkHz) > t.bandwidthHz / 2) continue;
                w += 0.03;
                for (const c of t.carriers) {
                    const occ = Math.max(occupiedHz(c), step);
                    if (Math.abs(f - t.downlinkHz - c.offsetHz) <= occ / 2) w += 10 ** (c.powerDb / 10) * 36e6 / occ;
                }
            }
            return db(w);
        });
        const mean = (a: ArrayLike<number>) => Array.from(a).reduce((s, v) => s + v, 0) / a.length;
        const ma = mean(seen), mb = mean(plan);
        let ab = 0, aa = 0, bb = 0;
        for (let i = 0; i < n; i++) { const x = seen[i]! - ma, y = plan[i]! - mb; ab += x * y; aa += x * x; bb += y * y; }
        return ab / Math.sqrt(aa * bb || 1);
    }

    /** whether a beacon reading is strong enough to peak on */
    beaconLocked(satId: string, levelDbm: number): boolean {
        const expected = this.expectedBeaconDbm(satId), floor = this.noiseFloorDbm(TRACK_BW);
        return levelDbm >= Math.max(expected - PEAK_MARGIN_DB, floor + NOISE_MARGIN_DB);
    }

    /** why a reading is no beacon, for the log */
    noBeacon(satId: string, levelDbm: number): string {
        return `no beacon: ${levelDbm.toFixed(1)} dBm, predicted ${this.expectedBeaconDbm(satId).toFixed(1)}`;
    }

    /** record the present position and level as peaked; refused without a beacon */
    markPeak(satId: string, levelDbm: number): boolean {
        if (!this.beaconLocked(satId, levelDbm)) {
            this.say(`peak not marked, ${this.noBeacon(satId, levelDbm)}`);
            return false;
        }
        const t = this.target(satId), e = this.plant.pedestal.encoders();
        const offsets = { az: e.az - t.az, el: e.el - t.el, pol: wrapPol(e.pol - t.pol) };
        this.reference = { satId, levelDbm, offsets, polDeg: e.pol, rxPol: this.rxPol, timeS: this.plant.timeS };
        return true;
    }

    /** the feed angle has just been optimized: it is part of the tracked position */
    polarizationPeaked(satId: string) {
        if (this.reference?.satId !== satId) return;
        this.reference.polDeg = this.plant.pedestal.pol.encoder;
        this.reference.offsets.pol = wrapPol(this.plant.pedestal.pol.encoder - this.target(satId).pol);
    }

    private abortQuietly() {
        if (!this.routine) return false;
        this.routine = null;
        this.plant.pedestal.stop();
        return true;
    }
    abort() {
        if (this.abortQuietly()) this.say("routine aborted");
        else this.plant.pedestal.stop();
    }

    /** start moving an axis; a manual command overrides any routine */
    jog(axis: AxisName, dir: 1 | -1, speed: Speed = this.speed) {
        const why = this.plant.refuse?.("drive", axis);
        if (why) { this.say(why); return; }
        this.plant.inhibit("manual drive");
        if (this.abortQuietly()) this.say("routine aborted by manual command");
        this.plant.pedestal[axis].jog(dir, speed);
    }
    release(axis: AxisName) { if (!this.routine) this.plant.pedestal[axis].stop(); }

    goto(position: Partial<Target>) {
        for (const axis of Object.keys(position) as AxisName[]) {
            const why = this.plant.refuse?.("drive", axis);
            if (why) { this.say(why); return; }
        }
        this.plant.inhibit("manual drive");
        this.abortQuietly();
        for (const [axis, value] of Object.entries(position) as [AxisName, number][]) {
            const { minDeg, maxDeg } = this.plant.pedestal[axis].spec;
            if (value < minDeg || value > maxDeg) {
                this.say(`${axis} ${value.toFixed(1)} is outside the mount's travel (${minDeg} to ${maxDeg}); stopping at the limit`);
                position = { ...position, [axis]: Math.max(minDeg, Math.min(maxDeg, value)) };
            }
        }
        this.routine = { name: "goto", gen: moveTo(this, position) };
    }
    gotoTarget() {
        if (!this.selected) return;
        this.say(`driving to ${this.name(this.selected)}`);
        this.goto(this.target(this.selected));
    }

    start(name: keyof typeof ROUTINES) {
        if (!this.selected) { this.say("select a satellite first"); return; }
        const why = this.plant.refuse?.("routine");
        if (why) { this.say(why); return; }
        if (name !== "programTrack") this.plant.inhibit("manual drive");
        this.abortQuietly();
        this.routine = { name, gen: ROUTINES[name].run(this, this.selected) as Routine<unknown> };
    }

    /** advance the active routine by one simulation step */
    step() {
        if (this.routine && this.routine.gen.next().done) this.routine = null;
    }
}
