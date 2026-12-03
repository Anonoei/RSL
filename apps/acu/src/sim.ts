// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** The simulator: one station, one sky, a clock. */
import { RNG } from "@rsl/dsp";
import { Reflector, reflectorBeamwidthDeg, reflectorResponse, jones, pointingOffset } from "@rsl/rf";
import { Satellite, Orbiter, makeSatellites, makeSky } from "./scenario/satellites";
import { Band, BandName, BANDS, isCircular, polTilt } from "./scenario/band";
import { AntennaPackage, Site, SITES, antennaPackage, azimuthTravel, reflectorOf } from "./scenario/station";
import { AXES, InstallErrors, NO_ERRORS, Pedestal, randomErrors } from "./mechanics/pedestal";
import { lookAt, chainGainDb } from "./link/environment";
import {
    UplinkContext, UplinkHit, UplinkSettings, UplinkCarrier, Transmitter, transmitter, computeUplink, nocReport, clearSlots,
} from "./link/uplink";
import { Component, Port, Received, IntermodCache, computeDownlink } from "./link/downlink";
import { SpectrumSettings, bandPower, noisyDbm, spectrum, quality } from "./link/receivers";
import { demodulate } from "./link/modem";
import { modcod } from "./scenario/modcod";
import { Acu, Plant } from "./control/acu";
import { Operations } from "./operations";
import type { Action } from "./operations";
import type { AxisName } from "./mechanics/pedestal";
import { RAD, clamp, db, wrap180, wrapPol } from "./util";

export interface SimulatorOptions {
    seed?: number;
    site?: Site;
    diameterM?: number;
    band?: BandName;
    /** hidden mount installation errors: random (default), none, or given */
    errors?: boolean | InstallErrors | undefined;
}

/** the transmitter is muted when the beacon falls this far below its level at the last peak, dB */
export const INTERLOCK_DB = 3;
/** and inhibited when the mount is farther than this from the tracked position, in beamwidths and degrees of feed */
export const POINTING_LIMIT_BEAMWIDTHS = 0.5;
export const POL_LIMIT_DEG = 2;
/** carrier settings that cannot change on air */
const ON_AIR_FIXED = ["freqHz", "powerW", "mode", "symbolRate"] as const;
const STEP = 0.05;

interface Link { tx: Transmitter; hits: UplinkHit[]; received?: Received }

export class Simulator implements Plant {
    readonly seed: number;
    readonly site: Site;
    readonly band: Band;
    readonly pkg: AntennaPackage;
    private readonly reflector: Reflector;
    /** every spacecraft in the belt */
    readonly sky: Orbiter[];
    /** those with a payload in the station's band */
    readonly satellites: Satellite[];
    readonly pedestal: Pedestal;
    readonly acu: Acu;
    /** logging in, the operating mode, alarms and faults */
    readonly ops: Operations;
    /** error of the frequencies the analyzer indicates, from the LNB local oscillator, Hz */
    readonly lnbOffsetHz: number;
    timeS = 0;
    rainDb = 0;
    uplink: UplinkSettings;
    /** why the transmitter is not radiating, or null when it is */
    muteReason: string | null = "transmitter off";
    /** what tripped the transmit inhibit; it stays set until `resetAlarm` */
    alarm: string | null = null;
    /** whether a carrier has been set up by hand; until then the first one follows the selected satellite */
    private carrierSet = false;
    private cache: Link | null = null;
    private intermod: IntermodCache = new Map();
    private rng: RNG;
    private lastViolations = "";

    constructor(o: SimulatorOptions = {}) {
        this.seed = o.seed ?? 1;
        const site = o.site ?? SITES[0];
        if (!site) throw new Error("no sites are loaded (add the content files)");
        this.site = site;
        this.band = BANDS[o.band ?? "Ku"];
        const pkg = antennaPackage(o.diameterM ?? 2.4, this.band);
        this.pkg = { ...pkg, az: { ...pkg.az, ...azimuthTravel(this.site) } };
        this.reflector = reflectorOf(this.pkg);
        this.sky = makeSky(this.seed, this.site);
        this.satellites = makeSatellites(this.seed, this.site, this.band);
        const r = new RNG(this.seed ^ 0x5eed);
        this.lnbOffsetHz = (r.uniform() * 2 - 1) * 15e3;
        const random = randomErrors(r);
        const errors = typeof o.errors === "object" ? o.errors : o.errors === false ? NO_ERRORS : random;
        const first = this.satellites[0]!, home = lookAt(this.site, first, 0);
        const { minDeg, maxDeg } = this.pkg.az, middle = (minDeg + maxDeg) / 2;
        const az = clamp(middle + wrap180(home.azimuthDeg - middle) - 12, minDeg, maxDeg);
        this.pedestal = new Pedestal(this.pkg, errors, this.seed ^ 0xb1a57, { az, el: Math.max(5, home.elevationDeg - 8), pol: 0 });
        this.rng = new RNG(this.seed ^ 0x7ece1);
        this.uplink = { on: false, override: false, carriers: [
            { on: true, freqHz: first.transponders[0]!.uplinkHz, mode: "cw", symbolRate: 1e6, modcod: "QPSK 3/4", powerW: this.pkg.bucMaxW / 4 }] };
        this.acu = new Acu(this);
        this.ops = new Operations(this);
        this.placeDefaultCarrier(first);
    }

    /**
     * The same station with another antenna: same sky, clock, weather, selection and mount errors, and the antenna
     * exactly where this one points, so the two can be compared. The transmitter is switched off and the stored peak
     * forgotten, since neither carries over to a different dish.
     */
    withAntenna(diameterM: number): Simulator {
        const next = new Simulator({ seed: this.seed, site: this.site, band: this.band.name, diameterM, errors: this.pedestal.errors });
        next.timeS = this.timeS;
        next.rainDb = this.rainDb;
        next.pedestal.wind = this.pedestal.wind;
        for (const axis of AXES) next.pedestal[axis].adopt(this.pedestal[axis]);
        next.acu.speed = this.acu.speed;
        next.acu.selected = this.acu.selected;
        next.acu.rxPol = this.acu.rxPol;                    // after selecting, to keep a deliberately mismatched feed
        next.acu.log = [...this.acu.log];
        next.uplink = { on: false, override: this.uplink.override,
            carriers: this.uplink.carriers.map(c => ({ ...c, powerW: Math.min(c.powerW, next.pkg.bucMaxW) })) };
        next.carrierSet = this.carrierSet;
        next.ops.adopt(this.ops);
        next.acu.say(`antenna changed to ${diameterM} m`);
        return next;
    }

    private context(): UplinkContext {
        return { site: this.site, band: this.band, pkg: this.pkg, reflector: this.reflector, satellites: this.satellites,
            timeS: this.timeS, rainDb: this.rainDb, pointing: this.pedestal.truth(), rxPol: this.acu.rxPol };
    }
    /** drop cached results after changing settings or moving the mount by hand */
    touch() { this.cache = null; }

    /** the effective uplink: the settings, off while muted */
    private radiating(): UplinkSettings { return { ...this.uplink, on: this.uplink.on && this.muteReason === null }; }

    private link(): Link {
        if (!this.cache) {
            const tx = transmitter(this.radiating(), this.pkg.bucMaxW);
            this.cache = { tx, hits: computeUplink(this.context(), tx) };
        }
        return this.cache;
    }
    /** everything arriving at the receive ports, with RF frequencies as the satellites sent them */
    received(): Received {
        const l = this.link();
        return l.received ??= computeDownlink(this.context(), l.hits, { cache: this.intermod });
    }

    // --- receivers ---
    /** beacon receiver / power meter: it tracks the LNB offset, so frequencies are the transmitted ones */
    power(port: Port, freqHz: number, bandwidthHz: number): number {
        if (this.ops.faulted("beacon-receiver")) return 1e-18;                       // the receiver sees nothing
        const l = this.link();
        // only what can reach the measurement band needs computing
        const r = l.received ?? computeDownlink(this.context(), l.hits,
            { cache: this.intermod, window: [freqHz - bandwidthHz, freqHz + bandwidthHz] });
        return bandPower(r, port, freqHz, bandwidthHz);
    }
    noisy(watts: number, bandwidthHz: number, tauS: number): number { return noisyDbm(watts, bandwidthHz, tauS, this.rng); }
    /** spectrum analyzer: indicated frequencies are shifted by the LNB offset */
    analyzer(s: SpectrumSettings) {
        const t = spectrum(this.received(), { ...s, centerHz: s.centerHz - this.lnbOffsetHz }, this.rng);
        return { freq: t.freq.map(f => f + this.lnbOffsetHz), dbm: t.dbm };
    }
    trace(port: Port, centerHz: number, spanHz: number, points: number, rbwHz: number): Float64Array {
        return this.analyzer({ port, centerHz, spanHz, points, rbwHz, averages: 50 }).dbm;
    }

    private interlock(): string | null {
        if (this.alarm) return `inhibited: ${this.alarm}`;
        if (!this.uplink.on) return "transmitter off";
        const console = this.ops.transmitBlock();
        if (console) return console;
        if (this.uplink.override) return null;
        const ref = this.acu.reference, error = this.acu.trackingError();
        if (!ref || !error) return "peak on the selected satellite first";
        if (ref.rxPol !== this.acu.rxPol) return "receive polarization changed since the peak";
        if (this.acu.peaking) return "the controller is peaking";
        const { beamwidths, polDeg } = error, from = "from the tracked position";
        if (beamwidths > POINTING_LIMIT_BEAMWIDTHS) return `pointing ${beamwidths.toFixed(1)} beamwidths ${from}`;
        if (polDeg > POL_LIMIT_DEG) return `polarization ${polDeg.toFixed(1)} deg ${from}`;
        const b = this.acu.beacon(ref.satId), now = db(this.power(b.port, b.freqHz, 10e3)) + 30;
        if (now < ref.levelDbm - INTERLOCK_DB) return `beacon ${(ref.levelDbm - now).toFixed(1)} dB below the peak`;
        return null;
    }

    /** radiating, and so subject to the latching inhibit */
    private onAir() { return this.uplink.on && !this.uplink.override && this.muteReason === null; }

    private trip(reason: string) {
        this.alarm = reason;
        this.uplink.on = false;
        this.muteReason = `inhibited: ${reason}`;
        this.lastViolations = "";
        this.acu.say(`ALARM: transmitter inhibited: ${reason}`);
        this.touch();
    }
    inhibit(reason: string) { if (this.onAir()) this.trip(reason); }
    refuse(action: Action, axis?: AxisName): string | null { return this.ops.refuse(action, axis); }
    selectionChanged() {
        const sat = this.satellites.find(s => s.id === this.acu.selected);
        if (sat && !this.uplink.on) this.placeDefaultCarrier(sat);
    }
    private placeDefaultCarrier(sat: Satellite) {
        if (this.carrierSet) return;
        this.uplink.carriers[0]!.freqHz = Math.round(clearSlots(sat, this.acu.rxPol)[0]!.freqHz / 1e3) * 1e3;
        this.touch();
    }

    /** acknowledge the alarm; the transmitter stays off until switched on again */
    resetAlarm() {
        if (!this.alarm) return;
        if (!this.ops.can("supervisor")) { this.acu.say(this.ops.accessRequired && this.ops.level === "none" ? "log in first" : "resetting the transmit inhibit takes a supervisor"); return; }
        this.alarm = null;
        this.uplink.on = false;
        this.muteReason = "transmitter off";
        this.acu.say("transmit inhibit reset");
        this.touch();
    }

    /** change a carrier's settings; on air, one that moves or changes level goes off until it is enabled again */
    setCarrier(index: number, change: Partial<UplinkCarrier>) {
        const c = this.uplink.carriers[index]!;
        const changed = ON_AIR_FIXED.some(k => change[k] !== undefined && change[k] !== c[k]);
        if (changed) this.carrierSet = true;
        const drop = this.uplink.on && c.on && changed;
        Object.assign(c, change);
        if (drop) {
            c.on = false;
            this.acu.say(`carrier ${index + 1} off after a change: enable it again`);
        }
        this.touch();
    }

    noc() {
        const l = this.link();
        return this.acu.selected ? nocReport(this.context(), this.radiating(), l.tx, l.hits, this.acu.selected) : null;
    }

    private updateTransmitter() {
        const reason = this.interlock();
        if (reason && this.onAir()) { this.trip(reason); return; }
        if (reason !== this.muteReason) {
            if (this.uplink.on) this.acu.say(reason ? `TX muted: ${reason}` : "TX radiating");
            this.muteReason = reason;
            this.touch();
        }
        const violations = this.uplink.on && !reason ? this.noc()?.violations ?? [] : [];
        // report each kind of violation once, ignoring the changing numbers
        const key = violations.map(v => v.replace(/-?[\d.]+ dB.*/, "")).join("|");
        if (key !== this.lastViolations) {
            for (const v of violations) this.acu.say(`NOC: ${v}`);
            this.lastViolations = key;
        }
    }

    /** advance simulated time */
    step(dt: number) {
        for (let left = dt; left > 1e-9; left -= STEP) {
            const h = Math.min(STEP, left);
            this.pedestal.step(h);
            this.timeS += h;
            this.touch();
            this.acu.step();
            this.ops.step();
            if (this.uplink.on || this.muteReason !== "transmitter off") this.updateTransmitter();
        }
        this.touch();
    }
    /** step until the controller is idle; returns false if `limitS` simulated seconds pass first */
    runUntilIdle(limitS = 3600): boolean {
        const end = this.timeS + limitS;
        while (this.acu.busy || this.pedestal.moving) {
            if (this.timeS > end) return false;
            this.step(STEP);
        }
        return true;
    }

    /** modulated signals on port X from the selected satellite, strongest first: scheduled carriers and our own */
    signals(tpId?: string): Component[] {
        const sat = this.acu.selected;
        return this.received().components
            .filter(c => c.satId === sat && (!tpId || c.tpId === tpId) && c.pol === this.acu.rxPol && (c.kind === "carrier" || c.kind === "uplink"))
            .sort((a, b) => b.x - a.x);
    }

    /** quality of a signal on port X (default: the strongest from the selected satellite) */
    carrierQuality(component: Component | undefined = this.signals()[0]) {
        return component ? { component, ...quality(this.received(), component, "X") } : null;
    }

    /** the modcod a signal is sent with; null for an unmodulated one */
    private modcodOf(component: Component): string | null {
        const name = component.kind === "uplink" ? (this.uplink.carriers[component.uplink!]?.mode === "carrier" ? this.uplink.carriers[component.uplink!]!.modcod : "CW")
            : this.satellites.find(s => s.id === component.satId)?.transponders.find(t => t.id === component.tpId)
                ?.carriers.find(c => c.id === component.carrierId)?.modcod;
        return !name || name === "CW" ? null : name;
    }

    /** demodulate a modulated signal; null for an unmodulated one */
    demodulate(component: Component) {
        const name = this.modcodOf(component);
        return name ? demodulate(name, quality(this.received(), component, "X").cnTotalDb, this.rng) : null;
    }

    /** how far a modulated signal is above what its modcod needs, without drawing symbols; null for an unmodulated one */
    marginDb(component: Component): number | null {
        const name = this.modcodOf(component);
        return name ? quality(this.received(), component, "X").cnTotalDb - modcod(name).esn0Db : null;
    }

    /** station figures of merit at a downlink frequency */
    figures(freqHz = (this.band.downlinkHz[0] + this.band.downlinkHz[1]) / 2) {
        const r = this.received(), refl = this.reflector;
        const gainDbi = db(reflectorResponse(refl, freqHz, 0, 0, jones("linear", 0)).coherentGain);
        return { gainDbi, beamwidthDeg: reflectorBeamwidthDeg(refl, freqHz), systemTempK: r.systemTempK,
            gOverTDbK: gainDbi - db(r.systemTempK), noiseDbmPerHz: db(r.noise) + 30, chainGainDb: chainGainDb(this.pkg) };
    }

    /** simulator truth, for the instructor view and tests: never used by the controller */
    truth() {
        const p = this.pedestal.truth(), rx = this.acu.rxPol;
        return {
            pointing: p,
            errors: this.pedestal.errors,
            satellites: this.sky.map(orbiter => {
                const look = lookAt(this.site, orbiter, this.timeS, true);
                const o = pointingOffset(p.az, p.el, look.azimuthDeg, look.elevationDeg);
                const s = this.satellites.find(s => s.id === orbiter.id);
                // a polarization angle error only means something for a linear satellite and feed
                const polErrorDeg = s?.polarization === "linear" && !isCircular(rx)
                    ? wrapPol(p.pol - (look.skewDeg + polTilt(rx) + s.polOffsetDeg)) : NaN;
                return { id: orbiter.id, name: orbiter.name, azimuthDeg: look.azimuthDeg, elevationDeg: look.elevationDeg, offAxisDeg: o.offAxisDeg,
                    rightDeg: o.offAxisDeg * Math.cos(o.directionDeg * RAD), upDeg: o.offAxisDeg * Math.sin(o.directionDeg * RAD), polErrorDeg };
            }),
        };
    }
}
