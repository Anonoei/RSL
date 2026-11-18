// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Az/el/pol mount with installation errors and wind. Only the encoders are visible to the controller. */
import { RNG } from "@rsl/dsp";
import { AntennaPackage } from "../scenario/station";
import { Axis } from "./axis";
import { RAD } from "../util";

export interface InstallErrors {
    /** azimuth encoder zero relative to true north, deg */
    headingDeg: number;
    /** elevation encoder zero, deg */
    elevationDeg: number;
    /** level error of the base, as the tilt toward north and east, deg */
    tiltNorthDeg: number;
    tiltEastDeg: number;
    /** feed polarization zero, deg */
    polDeg: number;
}

export const NO_ERRORS: InstallErrors = { headingDeg: 0, elevationDeg: 0, tiltNorthDeg: 0, tiltEastDeg: 0, polDeg: 0 };

export function randomErrors(r: RNG): InstallErrors {
    const signed = (lo: number, hi: number) => (r.uniform() < 0.5 ? -1 : 1) * (lo + r.uniform() * (hi - lo));
    return { headingDeg: signed(0.4, 1.2), elevationDeg: signed(0.25, 0.6), tiltNorthDeg: signed(0, 0.15),
        tiltEastDeg: signed(0, 0.15), polDeg: signed(5, 25) };
}

export type AxisName = "az" | "el" | "pol";
export const AXES: AxisName[] = ["az", "el", "pol"];

/** wind-gust correlation time, s */
const GUST_S = 2;

export class Pedestal {
    readonly az: Axis;
    readonly el: Axis;
    readonly pol: Axis;
    /** wind setting, 0 = calm */
    wind = 0;
    private gust = [0, 0];
    private rng: RNG;

    constructor(readonly pkg: AntennaPackage, readonly errors: InstallErrors, seed: number, start = { az: 180, el: 20, pol: 0 }) {
        this.az = new Axis(pkg.az, start.az);
        this.el = new Axis(pkg.el, start.el);
        this.pol = new Axis(pkg.pol, start.pol);
        this.rng = new RNG(seed);
    }

    get moving() { return this.az.moving || this.el.moving || this.pol.moving; }
    encoders() { return { az: this.az.encoder, el: this.el.encoder, pol: this.pol.encoder }; }
    stop() { for (const a of AXES) this[a].stop(); }

    step(dt: number) {
        for (const a of AXES) this[a].step(dt);
        const k = Math.exp(-dt / GUST_S), rms = this.wind * this.pkg.windDeg;
        this.gust = this.gust.map(g => g * k + rms * Math.sqrt(1 - k * k) * this.rng.normal());
    }

    /** where the beam and the feed really are (simulator truth) */
    truth(): { az: number; el: number; pol: number } {
        const e = this.errors, a = this.az.load * RAD, el = this.el.load;
        const tiltAlong = e.tiltNorthDeg * Math.cos(a) + e.tiltEastDeg * Math.sin(a);
        const tiltAcross = e.tiltNorthDeg * Math.sin(a) - e.tiltEastDeg * Math.cos(a);
        const trueEl = el + e.elevationDeg + tiltAlong + this.gust[1]!;
        const cos = Math.max(Math.cos(trueEl * RAD), 0.05);
        return {
            az: this.az.load + e.headingDeg + tiltAcross * Math.tan(Math.min(el, 85) * RAD) + this.gust[0]! / cos,
            el: trueEl,
            pol: this.pol.load + e.polDeg,
        };
    }
}
