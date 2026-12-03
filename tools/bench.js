// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Times the sandbox scenarios and the modem pipeline in Node: simulation steps, the data behind each plot, and warm-up.
// Run `npm run build` first. Usage: npm run bench [-- <name filter>]
import { readFileSync } from "node:fs";
import rsl from "../packages/rsl/dist/rsl.esm.js";

globalThis.rsl = rsl;
await import("../apps/modem/web/teaching.js");
await import("../apps/modem/web/model.js");
const { Modem } = globalThis;
Modem.addContent(globalThis.rsl.content.parse(readFileSync(new URL("../apps/modem/content/lessons.js", import.meta.url), "utf8"), "lessons.js"));
const sandbox = await import("../apps/sandbox/dist/sandbox.esm.js");
await import("../apps/sandbox/tests/content.js");
const { Simulator } = await import("../apps/acu/dist/acu.esm.js");
await import("../apps/acu/tests/content.js").catch(() => {});
const only = process.argv[2];

/** median time of one call (ms), after a few unmeasured calls */
function time(fn, runs = 15, skip = 3) {
    for (let i = 0; i < skip; i++) fn();
    const t = [];
    for (let i = 0; i < runs; i++) { const t0 = performance.now(); fn(); t.push(performance.now() - t0); }
    return t.sort((a, b) => a - b)[runs >> 1];
}
const row = (name, ms) => console.log(`${name.padEnd(44)} ${ms.toFixed(2).padStart(9)} ms`);
/** how much simulated time one second of computing covers */
const rate = (name, simS, ms) => console.log(`${name.padEnd(44)} ${(1e6 * simS / ms).toPrecision(3).padStart(9)} ms simulated / s`);
const wanted = (name) => !only || name.includes(only);

for (const { id } of sandbox.builtinList()) {
    const name = `sandbox ${id}`;
    if (!wanted(name) || id === "free") continue;
    const built = sandbox.build(sandbox.builtin(id).doc), chunk = built.run.chunk;
    const last = built.doc.nodes.at(-1).id, p = built.probes.get(last);
    for (let i = 0; i < built.run.warm; i++) built.step(chunk);
    const stepMs = time(() => built.step(chunk), 8, 2);
    row(`${name}: step`, stepMs);
    if (built.chunkSeconds()) rate(`${name}: throughput`, built.chunkSeconds(), stepMs);
    row(`${name}: views of ${last}`, time(() => sandbox.nodeViews(built, last)));
    if (p?.count) row(`${name}: readings`, time(() => sandbox.readings(built, last)));
}

const MODEMS = [["ideal", {}], ["70 MHz IF", { "tx.path": "70 MHz IF" }], ["140 MHz IF", { "tx.path": "140 MHz IF" }],
    ["L-band", { "tx.path": "L-band (70 MHz IF, up-converted)" }], ["equalizer 64QAM", { "eq.enabled": true, "link.modulation": "64qam" }]];
for (const [label, settings] of MODEMS) {
    const name = `modem ${label}`;
    if (!wanted(name)) continue;
    const m = Modem.create(settings);
    const t0 = performance.now();
    m.run(32);
    row(`${name}: warm-up (32 steps)`, performance.now() - t0);
    const stepMs = time(() => m.run(1));
    row(`${name}: step`, stepMs);
    rate(`${name}: throughput`, m.stepSeconds, stepMs);
    row(`${name}: overview`, time(() => m.overview()));
    for (const stage of ["source", "filter", "mf", "carrier"]) row(`${name}: views ${stage}`, time(() => m.views(stage)));
}

if (wanted("acu")) {
    const sim = new Simulator({ seed: 1 });
    const stepMs = time(() => sim.step(0.05));
    row("acu: step (0.05 s)", stepMs);
    rate("acu: throughput", 0.05, stepMs);
    row("acu: analyzer (801 points)", time(() => { sim.step(0.05); sim.analyzer({ port: "X", centerHz: 11.95e9, spanHz: 500e6, points: 801, rbwHz: 1e6, averages: 1 }); }));
}
