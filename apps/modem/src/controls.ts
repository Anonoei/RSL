// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Every control of the link, and its values.
import type { ParamSpec } from "@rsl/block";
import type { Controls, Settings, Values } from "./types";
import * as modem from "@rsl/modem";
import { classes, DEFAULTS, EXPOSED, OWN } from "./tables";

/** every control: id -> {id, stage, target, name, label, type, ... default} */
export function controlList(): Controls {
    const out: Controls = new Map();
    for (const [id, stage, spec] of OWN) out.set(id, { ...spec, id, stage, target: null, name: id });
    for (const [stage, target, names] of EXPOSED) {
        const specs = target === "link" ? modem.LinkFormat.params : classes[target as keyof typeof classes].params;
        for (const name of names) {
            const spec = specs.find((s: ParamSpec) => s.name === name), id = `${target}.${name}`;
            if (!spec) throw new Error(`no parameter ${id}`);
            out.set(id, { ...spec, default: DEFAULTS[id] ?? spec.default, id, stage, target, name });
        }
    }
    // sensible slider ranges
    const range = (id: string, min: number, max: number, step: number) => Object.assign(out.get(id)!, { min, max, step });
    range("chan.esn0Db", 0, 60, 0.25); out.get("chan.esn0Db")!.label = "Es/N0 at saturation"; range("chan.freqOffset", -0.05, 0.05, 0.001); range("chan.clockPpm", -500, 500, 5);
    range("chan.echoDb", -60, 0, 1); range("chan.echoSymbols", 0, 8, 0.125); range("chan.burstSymbols", 0, 500, 5);
    range("chan.burstPeriod", 500, 20000, 100); range("shp.sps", 4, 16, 1); range("tim.offset", 0, 15, 1);
    range("link.infoBits", 200, 8000, 8); range("link.interleaveDepth", 1, 128, 1); range("link.syncSymbols", 16, 128, 4);
    range("dsc.offset", 0, 64, 1); range("pa.linGainErrorDb", -3, 3, 0.1); range("pa.linPhaseErrorDeg", -45, 45, 1);
    range("filt.bandwidthHz", 4e6, 60e6, 0.5e6); range("filt.edgeDelayNs", 0, 400, 5); range("filt.rippleNs", 0, 100, 2);
    range("filt.order", 1, 10, 1); range("filt.rippleCycles", 0.5, 10, 0.5); range("eq.taps", 3, 31, 2); range("eq.mu", 0, 0.005, 0.0001);
    range("fa.window", 256, 8192, 256); range("car.bandwidth", 0.001, 0.1, 0.001); range("tim.gain", 0, 0.05, 0.001);
    for (const unit of ["mod", "buc", "lnb", "demod"]) {
        range(`${unit}.ppm`, -100, 100, 0.01); range(`${unit}.driftPpmPerS`, -10, 10, 0.01);
        range(`${unit}.spurHz`, 0, 500e3, 1e3); range(`${unit}.spurDbc`, -80, 0, 1);
    }
    for (const unit of ["mod", "demod"]) { range(`${unit}.iqGainDb`, -3, 3, 0.1); range(`${unit}.iqPhaseDeg`, -30, 30, 0.5); }
    range("mod.loLeakDbm", -200, 30, 1); range("demod.dcDbm", -200, 30, 1);
    // an impulse train cannot be received: the timing loop has nothing to interpolate between
    for (const id of ["shp.shape", "mf.shape"]) { const c = out.get(id)!; c.options = c.options!.filter(o => o !== "impulse"); }
    return out;
}

/** every control at its default, with `settings` on top */
export function valuesFor(settings: Settings = {}, controls: Controls = controlList()): Values {
    const values: Values = {};
    for (const [id, c] of controls) values[id] = c.default;
    for (const [id, v] of Object.entries(settings)) {
        if (!controls.has(id)) throw new Error(`unknown setting '${id}'`);
        values[id] = v;
    }
    return values;
}
