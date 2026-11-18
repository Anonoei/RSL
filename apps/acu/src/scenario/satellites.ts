// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Random geostationary satellites. The same seed gives the same sky, whichever band the station is looking at. */
import { RNG } from "@rsl/dsp";
import { geoLook } from "@rsl/satellite";
import { Band, BandName, BANDS, KU, Pol } from "./band";
import { Beam } from "./footprint";
import { Transponder, makeTransponders } from "./transponders";
import { Site } from "./station";
import { wrap180 } from "../util";

export interface Beacon { freqHz: number; pol: Pol; /** below the beam, dBW */ eirpDbw: number }

/** a spacecraft in the belt */
export interface Orbiter {
    id: string;
    name: string;
    /** filed orbital slot, deg east */
    lonDeg: number;
    inclinationDeg: number;
    /** argument of latitude at t = 0 */
    phaseDeg: number;
    /** actual station-keeping offset from the slot (unknown to the operator) */
    keepingDeg: number;
    bands: BandName[];
}

/** a spacecraft with its payload in one band */
export interface Satellite extends Orbiter {
    band: BandName;
    polarization: "linear" | "circular";
    /** polarization rotation of the spacecraft (linear angle, or ellipse orientation), deg (published) */
    polOffsetDeg: number;
    /** axial ratio of its circular antennas, dB */
    axialRatioDb: number;
    beam: Beam;
    beacons: Beacon[];
    transponders: Transponder[];
}

const NAMES = ["ALDER", "BOREAL", "CIRRUS", "DELPHI", "EMBER", "FJORD", "GALE", "HARRIER", "IBIS", "JUNO", "KESTREL", "LUMEN",
    "MERIDIAN", "NIMBUS", "ORIOLE", "PETREL", "QUASAR", "RAVEN", "SOLACE", "TERN", "UMBRA", "VESPER", "WREN", "XENON",
    "YARROW", "ZEPHYR", "AURORA", "BASALT", "CORAL", "DUNLIN", "ECLIPSE", "FALCON", "GARNET", "HALCYON", "INDIGO", "JASPER",
    "KITE", "LARK", "MISTRAL", "NOVA"];

/** lowest elevation a slot is given at, deg */
export const MIN_ELEVATION_DEG = 5;

const range = (r: RNG, [lo, hi]: [number, number]) => lo + r.uniform() * (hi - lo);

/**
 * Orbital slots on the visible arc, at least 2 deg apart. The first two returned by `pair` are exactly 2 deg apart.
 */
function slots(r: RNG, site: Site, count: number): { lons: number[]; pair: number[] } {
    const visible: number[] = [];
    for (let d = -75; d <= 75; d++) {
        const lon = Math.round(site.lonDeg) + d;
        if (geoLook(site.latDeg, site.lonDeg, lon).elevationDeg > MIN_ELEVATION_DEG) visible.push(wrap180(lon));
    }
    if (visible.length < 40) throw new Error("the geostationary arc is too low at this site; use a latitude below about 65 degrees");
    const free = (lon: number, taken: number[]) => taken.every(t => Math.abs(wrap180(lon - t)) >= 2);
    const out = [visible[r.int(Math.floor(visible.length * 0.35), Math.floor(visible.length * 0.65))]!];
    out.push(wrap180(out[0]! + 2));
    for (let tries = 0; tries < 3000 && out.length < count; tries++) {
        const lon = visible[r.int(0, visible.length)]!;
        if (free(lon, out)) out.push(lon);
    }
    const pair = out.slice(0, 2);
    return { lons: out.sort((a, b) => wrap180(a - site.lonDeg) - wrap180(b - site.lonDeg)), pair };
}

/** every spacecraft visible from the site */
export function makeSky(seed: number, site: Site): Orbiter[] {
    const r = new RNG(seed);
    const { lons, pair } = slots(r, site, r.int(28, 37)), names = [...NAMES];
    // near the equator an inclined satellite could cross north of the zenith, behind the mount's azimuth travel, so
    // its inclination is kept below the station's latitude
    const maxInclination = Math.min(2.5, Math.max(0.4, 0.8 * Math.abs(site.latDeg)));
    // bands are dealt from a repeating hand so that each band always has plenty of satellites
    const deal: BandName[][] = [];
    while (deal.length < lons.length) {
        const hand: BandName[][] = [["C", "Ku"], ["Ku"], ["C"], ["C", "Ku"], ["Ku"], ["C", "Ku"]];
        while (hand.length) deal.push(hand.splice(r.int(0, hand.length), 1)[0]!);
    }
    return lons.map((lonDeg, i) => {
        const inclined = r.uniform() < 0.15;
        return {
            id: `S${i + 1}`, name: `${names.splice(r.int(0, names.length), 1)[0]}-${r.int(1, 10)}`, lonDeg,
            inclinationDeg: inclined ? range(r, [0.4, maxInclination]) : range(r, [0, 0.04]), phaseDeg: range(r, [0, 360]),
            // the close pair carries both bands, so each band has neighbors at 2 deg
            keepingDeg: range(r, [-0.04, 0.04]), bands: pair.includes(lonDeg) ? ["C", "Ku"] : deal[i]!,
        };
    });
}

/** beacons per band edge, and their spacing */
const BEACON_SLOTS = 40, BEACON_STEP_HZ = 0.125e6;

/** the satellites carrying a payload in `band`, with that payload */
export function makeSatellites(seed: number, site: Site, band: Band = KU): Satellite[] {
    const taken: number[] = [];
    const out: Satellite[] = [];
    for (const [i, orbiter] of makeSky(seed, site).entries()) {
        if (!orbiter.bands.includes(band.name)) continue;
        // each payload has its own generator, so it does not depend on which other satellites carry this band
        const r = new RNG((seed * 1009 + i * 31 + (band.name === "C" ? 7 : 0)) >>> 0);
        const circular = r.uniform() < BANDS[band.name].circularShare;
        const pols: [Pol, Pol] = circular ? ["R", "L"] : ["H", "V"];
        const beam: Beam = {
            name: "Regional",
            centerLatDeg: site.latDeg + range(r, [-8, 8]), centerLonDeg: site.lonDeg + range(r, [-12, 12]),
            widthDeg: range(r, [3.5, 7]), heightDeg: range(r, [2, 3.5]), rotationDeg: range(r, [-35, 35]),
            peakEirpDbw: range(r, band.eirpDbw), peakGtDbK: range(r, band.gtDbK),
        };
        // beacons sit just inside the band edges; every one in a band has its own frequency, which identifies the satellite
        let step = r.int(0, 2 * BEACON_SLOTS);
        while (taken.includes(step)) step = (step + 1) % (2 * BEACON_SLOTS);
        taken.push(step);
        const edge = step < BEACON_SLOTS ? band.downlinkHz[0] + 0.5e6 + step * BEACON_STEP_HZ
            : band.downlinkHz[1] - 0.5e6 - (step - BEACON_SLOTS) * BEACON_STEP_HZ;
        out.push({
            ...orbiter, band: band.name, polarization: circular ? "circular" : "linear",
            polOffsetDeg: range(r, [-8, 8]), axialRatioDb: circular ? range(r, [0.2, 0.45]) : 0, beam,
            beacons: [{ freqHz: edge, pol: pols[r.int(0, 2)]!, eirpDbw: range(r, band.beaconDbw) }],
            transponders: makeTransponders(r, orbiter.id, band, pols),
        });
    }
    return out;
}
