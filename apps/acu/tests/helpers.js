// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import "./content.js";
import * as Acu from "../dist/acu.esm.js";

export { Acu };
export const close = (assert, actual, expected, tol, what = "") =>
    assert.ok(Math.abs(actual - expected) <= tol, `${what} ${actual} is not within ${tol} of ${expected}`);

/** put the mount's driven load exactly somewhere (tests only) */
export function place(sim, position) {
    for (const [axis, value] of Object.entries(position)) { sim.pedestal[axis].load = value; sim.pedestal[axis].motor = value; }
    sim.touch();
}

/** an error-free station aimed exactly at a satellite with the feed aligned */
export function aimed(options = {}, index = 0) {
    const sim = new Acu.Simulator({ seed: 2, errors: false, ...options });
    const sat = sim.satellites[index];
    sim.acu.selected = sat.id;
    const look = Acu.lookAt(sim.site, sat, 0, true);
    const aim = { az: look.azimuthDeg, el: look.elevationDeg, pol: Acu.wrapPol(look.skewDeg + (sim.acu.rxPol === "V" ? 90 : 0) + sat.polOffsetDeg) };
    place(sim, aim);
    return { sim, sat, look, aim };
}

export const offAxis = (sim, id) => sim.truth().satellites.find((s) => s.id === id);
