// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import rsl from "../../../packages/rsl/dist/rsl.esm.js";

import * as Modem from "../dist/modem.esm.js";
const content = new URL("../content/lessons.js", import.meta.url);
Modem.addContent?.(rsl.content.parse(readFileSync(content, "utf8"), "lessons.js"), "lessons.js");

const run = (settings, steps = 45) => { const m = Modem.create(settings); m.run(steps); return m; };
const ber = (m) => m.blocks.ber.stats.bits ? m.blocks.ber.stats.errors / m.blocks.ber.stats.bits : NaN;
const both = (id, steps) => { const l = Modem.lesson(id); return { live: run(l.live, steps), a: run(l.a, steps), l }; };
const view = (m, stage, id) => m.views(stage).find(v => v.id === id);
/** an instructor's view: everything */
const all = () => true;
/** a student's view under the choices `hide` and `show` */
const student = (hide = [], show = []) => ({ sees: (item) => rsl.block.sees({ hide, show }, item) });

describe("modem demo model", () => {
    it('should take the receiver\'s input spectrum after the channel\'s noise', () => {
        const l = Modem.lesson("scrambler"), m = run({ ...l.base, ...l.live });
        // idle data is one line at the carrier; 2 MHz away there is only noise
        const beside = (id) => { const s = m.overview().find(v => v.id === id).segments[0]; return s.dbmPerHz[s.freq.findIndex(f => f >= s.fc + 2e6)]; };
        assert.ok(beside("channel spectrum") > -100, `${beside("channel spectrum")}`);
        assert.ok(beside("rx spectrum") < beside("channel spectrum") + 3);
    });
    it('should list the stages in the order the signal takes them', () => {
        const m = run({}, 1), nodes = m.graph.ids();
        const order = m.stages.filter(s => !["reference", "txpath", "ber"].includes(s.id)).map(s => nodes.indexOf(s.node));
        assert.deepEqual(order, [...order].sort((a, b) => a - b));
    });
    it('should show the receive filter\'s own taps at one instant, and none while it is off', () => {
        const taps = (settings) => view(run(settings), "mf", "mf steps")?.series[1].y;
        assert.notDeepEqual(taps({ "mf.match": false, "mf.shape": "gaussian" }), taps({}));
        assert.equal(taps({ "mf.enabled": false }), undefined);
    });
    it('should be error free by default, with views at every stage', () => {
        const m = run({});
        assert.equal(m.blocks.ber.stats.errors, 0);
        assert.ok(m.blocks.ber.stats.bits > 20000, `${m.blocks.ber.stats.bits}`);
        // no errors counted bounds the ratio, it does not show it to be zero
        const [, ber] = m.stats().find(([label]) => label === "BER");
        assert.match(ber, /^< \de-\d+$/);
        for (const s of m.stages) {
            const views = m.views(s.id);
            assert.ok(views.length > 0, s.id);
            for (const v of views) assert.ok(v.id && v.type && v.title, `${s.id} ${v.id}`);
            assert.ok(m.describe(s.id)?.summary, s.id);
        }
        assert.ok(m.stats().length > 8);
    });
    for (const path of ["70 MHz IF", "140 MHz IF", "L-band (70 MHz IF, up-converted)"]) {
        it(`should work through the ${path} output`, () => {
            const m = run({ "tx.path": path, "shp.sps": 4 });
            assert.equal(m.blocks.ber.stats.errors, 0, `${ber(m)}`);
            assert.ok(m.blocks.ber.stats.bits > 20000);
            for (const s of m.stages) assert.ok(m.views(s.id).length > 0, s.id);
            const out = m.probes[m.stages.find(s => s.id === "txpath").node].meta.fc;
            assert.equal(out, path.startsWith("L-band") ? 1200e6 : parseInt(path) * 1e6);
        });
    }
    it('should keep the sampled-IF modulation error ratio at high sample rates [slow]', () => {
        for (const path of ["70 MHz IF", "L-band (70 MHz IF, up-converted)"]) {
            const mer = run({ "tx.path": path, "shp.sps": 16, "chan.noise": false }).blocks.dem.merDb;
            assert.ok(mer > 30, `${path}: ${mer}`);
        }
    });
    it('should pay for amplifier backoff with signal-to-noise ratio', () => {
        const at = (ibo) => run({ "pa.model": "saleh", "pa.linearizer": true, "pa.ibo": ibo, "chan.esn0Db": 18 }, 80);
        const hard = ber(at(4)), backed = ber(at(20));
        assert.ok(backed > 10 * hard && backed > 1e-4, `${backed} ${hard}`);
        const ebn0 = (m) => parseFloat(m.stats().find(([label]) => label === "Eb/N0")[1]);
        const fall = ebn0(at(4)) - ebn0(at(20));
        assert.ok(fall > 11 && fall < 17, `Eb/N0 fell ${fall} dB for 16 dB more backoff`);
    });
    it('should apply live controls without rebuilding and others with', () => {
        const m = run({}, 5), g = m.graph;
        assert.equal(m.set("chan.esn0Db", 12), false);
        assert.equal(m.graph, g);
        assert.equal(m.set("link.code", "hamming"), true);
        assert.notEqual(m.graph, g);
        m.set("pa.model", "saleh"); m.set("pa.linearizer", true); m.set("pa.ibo", 12);
        assert.equal(m.blocks.pa.params.satInDbm, 42);
        assert.equal(m.blocks.pa.params.linearizer, true);
    });
    it('every control should accept its default and its extremes [slow]', () => {
        const m = Modem.create();
        for (const c of m.controls.values()) {
            const values = c.type === "enum" ? c.options : c.type === "bool" ? [true, false] : [c.min ?? c.default, c.max ?? c.default];
            for (const v of values) { const n = Modem.create({ [c.id]: v }); n.run(2); }
        }
    });
    /** for each exercise: when it counts as solved, and the settings its hints lead to */
    const clean = (m) => m.blocks.ber.stats.errors === 0;
    /** frames are arriving, and without errors (with none arriving there are no errors either) */
    const flowing = (m) => m.blocks.ber.stats.bits > 0 && clean(m);
    const EXERCISES = {
        lostref: { solved: flowing, by: [{ "lnb.reference": "external" }], not: [{ "mod.reference": "unconnected" }, { "ref.gpsAntenna": false }] },
        mutedbuc: { solved: flowing, by: [{ "buc.reference": "external" }], not: [{ "ref.holdoverHours": 100 }] },
        scrambler: { solved: clean, by: ["additive dvb", "additive ccsds", "self-sync v35", "self-sync g3ruh"].map(t => ({ "scr.type": t })) },
        additive: { solved: clean, by: [{ "dsc.offset": 0 }, { "scr.type": "self-sync v35" }] },
        selfsync: { solved: (m) => ber(m) < 6e-3, by: [{ "scr.type": "additive dvb" }, { "scr.type": "additive ccsds" }], not: [{ "scr.type": "self-sync g3ruh" }] },
        pulse: { solved: (m) => m.values["shp.shape"] === "rrc" && m.blocks.dem.merDb > 20, by: [{ "shp.shape": "rrc" }, { "shp.shape": "rrc", "shp.beta": 0.1 }] },
        ambiguity: { solved: clean, by: [{ "fs.phase": "ambiguity" }, { "fs.phase": "exact" }, { "map.differential": true }] },
        fec: { solved: clean, by: [{ "link.code": "conv 1/2" }], not: [{ "link.code": "rs 204,188" }] },
        interleaver: { solved: clean, by: [{ "link.interleaveDepth": 8 }, { "link.interleaveDepth": 64 }] },
        linearizer: { solved: (m) => m.blocks.dem.merDb > 30, by: [{ "pa.linearizer": true }] },
        equalizer: { solved: (m) => clean(m) && m.blocks.dem.merDb > 20, by: [{ "eq.enabled": true }] },
        ifpath: { solved: (m) => view(m, "if_filter", "spectrum").segments.length === 1 && m.blocks.dem.merDb > 18.9, by: [{ "if.filterMHz": 20 }] },
    };
    it('should give the overview of transmitter, channel and receiver', () => {
        const spread = (v) => {      // rms distance to the nearest constellation point
            let s = 0;
            for (let k = 0; k < v.x.length; k++) {
                let best = Infinity;
                for (let p = 0; p < v.ideal.length; p += 2) best = Math.min(best, (v.x[k] - v.ideal[p]) ** 2 + (v.y[k] - v.ideal[p + 1]) ** 2);
                s += best;
            }
            return Math.sqrt(s / v.x.length);
        };
        const get = (settings) => Object.fromEntries(run(settings, 20).overview().map(v => [v.id, v]));
        const o = get({});
        assert.deepEqual(Object.keys(o), ["tx spectrum", "tx constellation", "channel spectrum", "rx spectrum", "rx constellation"]);
        assert.ok(spread(o["tx constellation"]) < 0.03, `${spread(o["tx constellation"])}`);
        assert.ok(spread(o["rx constellation"]) < 0.15, `${spread(o["rx constellation"])}`);
        for (const shape of ["rect", "rrc"]) assert.ok(spread(get({ "shp.shape": shape })["tx constellation"]) < 0.03, shape);
        for (const path of ["70 MHz IF", "L-band (70 MHz IF, up-converted)"]) assert.ok(spread(get({ "tx.path": path, "shp.sps": 4 })["tx constellation"]) < 0.1, path);
        // the amplifier's distortion shows at the transmitter
        assert.ok(spread(get({ "link.modulation": "16qam", "pa.model": "saleh", "pa.ibo": 6 })["tx constellation"]) > 0.05);
    });
    it('lessons should lock and highlight stages that exist', () => {
        for (const { id } of Modem.LESSONS) {
            const l = Modem.lesson(id), stages = new Set(Modem.create(l.live).stages.map(s => s.id));
            const controls = Modem.create(l.live).controls;
            for (const s of l.lock) assert.ok(stages.has(s) || controls.has(s), `${id}: ${s}`);
            for (const s of l.highlight) assert.ok(stages.has(s), `${id}: ${s}`);
        }
    });
    it('equipment on its reference leaves the link as it was; without it, the offsets show', () => {
        const m = run({}, 30);
        assert.deepEqual(m.reference().map(([, v]) => v), ["locked to GPS", "locked", "locked", "locked", "locked"]);
        assert.equal(m.estimates().hz !== null, true);
        assert.equal(ber(m), 0);
        // the demodulator's own oscillator, 2 ppm of 1.2 GHz: small enough for the receiver to follow
        m.set("demod.reference", "unconnected"); m.run(60);
        assert.ok(Math.abs(m.estimates().hz + 2400) < 400, `estimate ${m.estimates().hz}`);
        assert.equal(ber(m), 0);
        m.set("ref.source", "off");
        assert.deepEqual(m.reference().map(([, v]) => v), ["off", "NO REFERENCE", "MUTED: no reference", "NO REFERENCE", "NO REFERENCE"]);
        m.run(30);
        assert.ok(!m.blocks.fs.locked, "a muted up-converter leaves nothing to receive");
        for (const s of m.stages) for (const v of m.views(s.id)) assert.ok(v.title, s.id);
        m.set("ref.source", "gpsdo"); m.set("demod.reference", "external"); m.run(80);
        assert.ok(m.blocks.fs.locked && ber(m) === 0, `BER ${ber(m)} after the reference came back`);
    });
    it('the L-band up-converter takes the reference too, and mutes or drifts without it [slow]', () => {
        const path = "L-band (70 MHz IF, up-converted)";
        const m = Modem.create({ "tx.path": path, "if.reference": "external" });
        assert.ok(!m.stages.some(s => s.id === "buc"), "the L-band converter is the up-converter");
        m.run(40);
        assert.ok(m.blocks.fs.locked && ber(m) === 0);
        m.set("if.reference", "unconnected"); m.run(20);
        assert.equal(m.reference().find(([l]) => l === "Up-converter")[1], "MUTED: no reference");
        assert.ok(!m.blocks.fs.locked);
        m.set("if.onLoss", "free-run"); m.run(80);
        assert.ok(Math.abs(m.estimates().hz - 2 * 1130) < 400, `estimate ${m.estimates().hz}`);
    });
    it('should offer every unit its oscillator settings, and the modems their I/Q flaws', () => {
        const m = Modem.create(), own = ["ppm", "driftPpmPerS", "phaseNoise", "loType", "spurHz", "spurDbc"];
        const want = { mod: [...own, "iqGainDb", "iqPhaseDeg", "loLeakDbm"], buc: own, lnb: own, demod: [...own, "iqGainDb", "iqPhaseDeg", "dcDbm"] };
        for (const [stage, names] of Object.entries(want)) for (const name of names) {
            assert.equal(m.controls.get(`${stage}.${name}`)?.stage, stage, `${stage}.${name}`);
        }
        assert.equal(m.values["lnb.phaseNoise"], false);
    });
    it('should lose modulation error ratio to a free-running DRO in the LNB [slow]', () => {
        const base = { "chan.esn0Db": 45, "lnb.reference": "unconnected", "lnb.freeRunPpm": 0 };
        const mer = (extra) => run({ ...base, ...extra }, 120).blocks.dem.merDb;
        const clean = mer({}), noisy = mer({ "lnb.phaseNoise": true, "lnb.loType": "dro" });
        assert.ok(clean - noisy > 3, `${clean} dB against ${noisy} dB`);
    });
    it('should change a unit\'s oscillator while running', () => {
        const m = run({}, 20), g = m.graph;
        m.set("demod.ppm", 1); m.set("mod.iqPhaseDeg", 5); m.run(20);
        assert.equal(m.graph, g);
        assert.equal(m.blocks.demod.status().offsetHz, -1200);
    });
    it('should show the true offsets to instructors only', () => {
        const m = run({ "chan.freqOffset": 0.006, "chan.clockPpm": 100 });
        const text = (o) => JSON.stringify([m.stats(o), ...["timing", "carrier", "freq"].flatMap((s) => m.views(s, o)
            .map((v) => [v.title, (v.series ?? []).map((q) => q.name)]))]);
        assert.ok(!/actual|set \/ receiver/i.test(text()), text());
        assert.ok(/actual/.test(text({ sees: all })) && /set \/ receiver/.test(text({ sees: all })));
    });
    it('should show no modulation error ratio without frame sync', () => {
        const m = run({}, 30), mer = () => m.stats().find(([label]) => label === "MER")[1];
        assert.match(mer(), /dB/);
        m.set("ref.source", "off"); m.run(40);
        assert.ok(!m.blocks.fs.locked, "a muted up-converter leaves nothing to receive");
        assert.equal(mer(), "-");
    });
    it('should refuse to change a locked stage', () => {
        const m = Modem.create({ "chan.esn0Db": 12 }, { lock: ["channel"] });
        assert.equal(m.values["chan.esn0Db"], 12);
        assert.ok(m.locked("channel") && !m.locked("encoder"));
        assert.throws(() => m.set("chan.esn0Db", 30), /locked/);
        assert.equal(m.values["chan.esn0Db"], 12);
        m.set("link.code", "hamming");
        assert.ok(m.locked("channel"), "still locked after a rebuild");
    });
    it('should lock a single control and leave the rest of its stage', () => {
        const m = Modem.create({ "pa.model": "saleh" }, { lock: ["pa.ibo"] });
        assert.ok(m.locked("pa.ibo") && !m.locked("pa") && !m.locked("pa.linearizer"));
        assert.throws(() => m.set("pa.ibo", 3), /locked/);
        m.set("pa.linearizer", true);
        assert.equal(m.blocks.pa.params.linearizer, true);
        assert.equal(m.values["pa.ibo"], 6);
    });
    it('should write changed settings as text and read them back', () => {
        const base = { ...Modem.create().values };
        assert.equal(Modem.formatSettings(base, base), "");
        const changes = { "tx.path": "L-band (70 MHz IF, up-converted)", "link.code": "rs 204,188", "chan.esn0Db": 7.5, "eq.enabled": true };
        const m = Modem.create({ ...base, ...changes });
        const text = Modem.formatSettings(m.values, base);
        assert.deepEqual(Object.fromEntries(Modem.parseSettings(text)), changes);
        for (const c of m.controls.values()) {
            for (const v of c.type === "enum" ? c.options : c.type === "bool" ? [true, false] : [c.default]) {
                assert.deepEqual(Modem.parseSettings(Modem.formatSettings({ [c.id]: v }, {})), [[c.id, v]], c.id);
            }
        }
    });
    it('should leave out settings that a control would not accept', () => {
        const bad = ["", "nonsense", "no.such:1", "link.code:magic", "chan.esn0Db:loud", "chan.esn0Db:", "chan.esn0Db:999", "eq.enabled:yes"];
        for (const text of bad) assert.deepEqual(Modem.parseSettings(text), [], text);
        assert.deepEqual(Modem.parseSettings("link.code:magic,chan.esn0Db:8"), [["chan.esn0Db", 8]]);
    });
    it('should only record the locks when overridden, and change them while running', () => {
        const m = Modem.create({}, { lock: ["channel"], override: true }), g = m.graph;
        m.set("chan.esn0Db", 9);
        assert.equal(m.values["chan.esn0Db"], 9);
        m.setLock("channel", false); m.setLock("pa.ibo", true);
        assert.deepEqual(m.locks, ["pa.ibo"]);
        assert.ok(!m.locked("chan.esn0Db") && m.locked("pa.ibo"));
        assert.equal(m.graph, g);
    });
    it('should read lists of stage and control ids', () => {
        assert.deepEqual(Modem.parseIds("channel,if_dac,pa.ibo,nope,channel", true), ["channel", "if_dac", "pa.ibo"]);
        assert.deepEqual(Modem.parseIds("channel,pa.ibo"), ["channel"]);
        assert.deepEqual(Modem.parseIds("", true), []);
    });
    it('should fit a typed value to its control, and build with it', () => {
        const c = (id) => Modem.create().controls.get(id);
        assert.equal(Modem.fitValue(c("if.filterMHz"), "21.5"), 21.5);
        assert.equal(Modem.fitValue(c("if.filterMHz"), "9999"), 400);
        assert.equal(Modem.fitValue(c("chan.esn0Db"), "-3"), 0);
        assert.equal(Modem.fitValue(c("eq.taps"), "8"), 9);
        assert.equal(Modem.fitValue(c("link.infoBits"), "1001"), 1000);
        for (const text of ["", " ", "abc"]) assert.equal(Modem.fitValue(c("chan.esn0Db"), text), null, text);
        // any number inside a slider's range must make a working link, not only the slider's steps
        for (const control of Modem.create().controls.values()) {
            if (control.min === undefined || control.max === undefined) continue;
            for (const share of [0.013, 0.377, 0.991]) {
                const v = Modem.fitValue(control, control.min + share * (control.max - control.min));
                Modem.create({ [control.id]: v, "eq.enabled": true, "fa.enabled": true }).run(2);
            }
        }
    });
    it('every lesson should be an exercise with hidden hints', () => {
        for (const l of Modem.LESSONS) {
            assert.ok(l.background && l.task && l.hints.length > 1, l.id);
            assert.ok(l.id === "free" || l.id === "sync" || EXERCISES[l.id], `${l.id} has no solution test`);
        }
    });
    for (const [id, x] of Object.entries(EXERCISES)) {
        it(`exercise ${id}: unsolved at the start, solved by what the hints say [slow]`, () => {
            const l = Modem.lesson(id);
            /** as the page does it: change a setting on the running link, warming up again if that rebuilt it */
            const attempt = (changes) => {
                const m = Modem.create(l.live, { lock: l.lock });
                m.run(32);
                for (const [k, v] of Object.entries(changes)) if (m.set(k, v)) m.run(32);
                m.run(10); m.blocks.ber.clearStats(); m.run(15);
                return m;
            };
            assert.ok(!x.solved(attempt({})), "solved before any change");
            const goal = run(l.a, 57);
            goal.blocks.ber.clearStats(); goal.run(15);
            assert.ok(x.solved(goal), "the pinned run meets the goal");
            for (const changes of x.by) assert.ok(x.solved(attempt(changes)), JSON.stringify(changes));
            for (const changes of x.not ?? []) assert.ok(!x.solved(attempt(changes)), JSON.stringify(changes));
        });
    }
    /** runs on until the goal is met, or for `seconds` of modem time; returns whether it was met */
    const reaches = (m, goal, seconds = 0.08) => {
        const t = m.tracker(goal), end = m.time + seconds;
        while (m.time < end) { m.run(2); if (t.update().state === "solved") return true; }
        return false;
    };
    const BY = { ...Object.fromEntries(Object.entries(EXERCISES).map(([id, x]) => [id, x])),
        sync: { by: [{ "tim.gain": 0.001, "car.bandwidth": 0.006 }, { "tim.gain": 0.01, "car.bandwidth": 0.01 }, { "tim.gain": 0.01, "fa.enabled": true }],
            not: [{ "tim.gain": 0.01 }, { "car.bandwidth": 0.01 }] } };
    it('every exercise should have a goal, and free exploration none', () => {
        for (const l of Modem.LESSONS) assert.equal(!!l.goal, l.id !== "free", l.id);
    });
    for (const [id, x] of Object.entries(BY)) {
        it(`goal of ${id}: reported as solved only once the task is done [slow]`, () => {
            const l = Modem.lesson(id);
            /** as the page does it */
            const attempt = (changes) => {
                const m = Modem.create(l.live, { lock: l.lock });
                m.run(32);
                for (const [k, v] of Object.entries(changes)) if (m.set(k, v)) m.run(32);
                return m;
            };
            for (const changes of [{}, ...(x.not ?? [])]) assert.ok(!reaches(attempt(changes), l.goal, 0.1), `solved by ${JSON.stringify(changes)}`);
            for (const changes of x.by) assert.ok(reaches(attempt(changes), l.goal), `not solved by ${JSON.stringify(changes)}`);
        });
    }
    it('should check again after a change, and drop a solution that is undone', () => {
        const l = Modem.lesson("sync"), m = Modem.create(l.live, { lock: l.lock }), t = m.tracker(l.goal);
        assert.equal(t.update().state, "checking");
        m.run(32); m.set("tim.gain", 0.01); m.set("car.bandwidth", 0.01);
        assert.notEqual(t.update().state, "solved", "right after the change");
        assert.ok(reaches(m, l.goal));
        m.set("car.bandwidth", 0.001); m.set("tim.gain", 0);
        assert.notEqual(t.update().state, "solved");
        assert.ok(!reaches(m, l.goal, 0.03));
    });
    const BYPASS = {
        selfsync: [{ "link.code": "conv 1/2" }, { "link.modulation": "bpsk" }],
        mutedbuc: [{ "tx.path": "L-band (70 MHz IF, up-converted)" }],
        equalizer: [{ "rate.hold": "data rate" }],
        linearizer: [{ "link.modulation": "qpsk" }],
        lostref: [{ "demod.reference": "unconnected", "demod.oscillatorHz": 10.75e9, "demod.freeRunPpm": -50 }],
        fec: [{ "link.code": "conv 3/4" }, { "link.code": "hamming" }, { "link.code": "repetition" }],
        interleaver: [{ "link.interleaveDepth": 1 }],
        pulse: [{ "shp.shape": "rrc", "shp.beta": 1 }],
    };
    for (const [id, list] of Object.entries(BYPASS)) it(`should not let "${id}" be solved around the lesson [slow]`, () => {
        const l = Modem.lesson(id);
        // as if the locks had been got past: the goal itself has to refuse; long enough for an intended solution twice over
        for (const change of list) assert.ok(!reaches(Modem.create({ ...l.live, ...change }), l.goal, 0.15), JSON.stringify(change));
    });
    it("every goal's bits are in within a minute at the time the page starts it with", () => {
        for (const { id } of Modem.LESSONS) {
            const l = Modem.lesson(id);
            if (!l.goal?.minBits) continue;
            const m = Modem.create(l.live), pace = Math.max(1e-4, m.paceFor(l.goal));
            // the page offers times in steps of at most 2.5, and takes the nearest
            assert.ok(l.goal.minBits / m.blocks.src.params.bitRate / pace * 1.6 < 60, id);
        }
    });
    it('exercise free: noise brings errors, a code removes them', () => {
        const m = run({ "chan.esn0Db": 10 }, 32);
        assert.ok(m.blocks.ber.stats.errors > 0);
        m.set("link.code", "conv 1/2"); m.run(40);
        assert.equal(m.blocks.ber.stats.errors, 0);
    });
    it('lesson scrambler: idle data makes spectral lines and errors', () => {
        const { live, a } = both("scrambler", 120);
        const flatness = (m) => { const s = view(m, "shaper", "spectrum").segments[0].dbmPerHz, top = Math.max(...s); return s.filter(v => v > top - 10).length; };
        assert.ok(flatness(a) > 4 * flatness(live), `${flatness(live)} vs ${flatness(a)}`);
        assert.equal(a.blocks.ber.stats.errors, 0);
        const s = live.blocks.ber.stats;
        assert.ok(s.badBlocks > s.blocks / 2, `live: ${s.badBlocks} of ${s.blocks} frames damaged`);
        assert.ok(live.blocks.fs.stats.losses > 0, "sync is lost");
    });
    it('lesson additive: one bit of misalignment ruins everything', () => {
        const { live, a } = both("additive");
        assert.ok(ber(live) > 0.4, `${ber(live)}`);
        assert.equal(ber(a), 0);
    });
    it('lesson selfsync: three errors for one [slow]', () => {
        const { live, a } = both("selfsync", 120);
        const r = ber(live) / ber(a);
        assert.ok(r > 2.4 && r < 3.6, `${ber(live)} / ${ber(a)} = ${r}`);
    });
    it('lesson pulse: rectangular pulses spread the spectrum', () => {
        const { live, a } = both("pulse", 20);
        const out = (m) => { const s = view(m, "shaper", "spectrum").segments[0], Rs = m.probes.shp.meta.symbolRate, fc = s.fc;
            let p = 0, t = 0; s.dbmPerHz.forEach((v, k) => { const w = 10 ** (v / 10); t += w; if (Math.abs(s.freq[k] - fc) > Rs) p += w; }); return 10 * Math.log10(p / t); };
        assert.ok(out(live) > out(a) + 20, `${out(live)} ${out(a)}`);
    });
    it('lesson sync and ambiguity: broken without the stage, clean with it', () => {
        for (const id of ["sync", "ambiguity"]) {
            const { live, a } = both(id);
            assert.equal(ber(a), 0, id);
            assert.ok(live.blocks.ber.stats.bits === 0 || ber(live) > 0.2, `${id} ${ber(live)}`);
        }
    });
    /** the sync exercise's channel, with every loop off */
    const loopsOff = { ...Modem.lesson("sync").live, "chan.freqOffset": 0.002, "tim.enabled": false, "car.enabled": false,
        "tim.gain": 0.01, "car.bandwidth": 0.004 };
    it('lesson sync: solved by setting both loops, not by either alone [slow]', () => {
        const l = Modem.lesson("sync");
        assert.ok(l.background && l.task && l.hints.length > 1);
        const solve = (changes) => {
            const m = Modem.create(l.live, { lock: l.lock }), g = (m.run(32), m.graph);
            for (const [id, v] of Object.entries(changes)) assert.equal(m.set(id, v), false, `${id} applies while running`);
            assert.equal(m.graph, g);
            m.run(30); m.blocks.ber.clearStats(); m.run(20);
            return { error: m.estimates().errorDeg, errors: m.blocks.ber.stats.errors, m };
        };
        for (const changes of [{}, { "tim.gain": 0.01 }, { "car.bandwidth": 0.01 }]) {
            const r = solve(changes);
            assert.ok(r.error > 8 && r.errors > 0, `${JSON.stringify(changes)}: ${r.error} deg, ${r.errors}`);
        }
        for (const changes of [{ "tim.gain": 0.001, "car.bandwidth": 0.006 }, { "tim.gain": 0.01, "car.bandwidth": 0.01 }, { "tim.gain": 0.01, "fa.enabled": true }]) {
            const r = solve(changes);
            assert.ok(r.error < 6 && r.errors === 0, `${JSON.stringify(changes)}: ${r.error} deg, ${r.errors}`);
        }
        const a = run(l.a, 60);
        assert.ok(a.estimates().errorDeg < 6);
    });
    it('should switch loops on while running, with histories that start then', () => {
        const m = run(loopsOff, 32), g = m.graph, Rs = 5e6;
        assert.deepEqual(m.estimates(), { hz: null, deg: null, errorDeg: null, ppm: null, samples: null });
        assert.equal(view(m, "timing", "timing offset"), undefined);
        for (const id of ["tim.enabled", "car.enabled"]) assert.equal(m.set(id, true), false, id);
        assert.equal(m.graph, g);
        // the history starts when the loop is switched on, so acquisition is in it
        m.advance(300 / Rs);
        const early = view(m, "carrier", "carrier frequency").series[0];
        assert.equal(early.x[0], 0);
        assert.ok(Math.abs(early.y[20] - 10) > 3, `not locked at once: ${early.y[20]}`);
        for (let i = 0; i < 200; i++) m.advance(50 / Rs);
        const e = m.estimates();
        assert.ok(Math.abs(e.hz - 10e3) < 500, `${e.hz}`);
        assert.ok(Math.abs(e.ppm - 100) < 20, `${e.ppm}`);
        assert.ok(view(m, "timing", "timing offset") && view(m, "timing", "timing ppm") && view(m, "carrier", "carrier phase"));
        m.run(30); m.blocks.ber.clearStats(); m.run(30);
        assert.equal(m.blocks.ber.stats.errors, 0);
        // off and on again starts over
        m.set("car.enabled", false); m.advance(100 / Rs);
        assert.equal(view(m, "carrier", "carrier phase"), undefined);
        m.set("car.enabled", true); m.advance(100 / Rs);
        assert.equal(view(m, "carrier", "carrier phase").series[0].x[0], 0);
        m.set("fa.enabled", true); m.run(5);
        assert.ok(Math.abs(view(m, "freq", "acquisition").dots.y[0] - 10) < 0.5);
    });
    it('a large offset needs acquisition, and a steady phase reads as set', () => {
        const m = run(loopsOff, 32);
        m.set("tim.enabled", true); m.set("car.enabled", true);
        m.set("chan.freqOffset", 0.012); m.run(20);
        assert.ok(Math.abs(m.estimates().hz - 60e3) > 5e3, `the loop alone: ${m.estimates().hz}`);
        m.set("fa.enabled", true); m.run(20);
        assert.ok(Math.abs(m.estimates().hz - 60e3) < 500, `with acquisition: ${m.estimates().hz}`);
        m.set("chan.freqOffset", 0); m.set("fa.enabled", false); m.run(20);
        assert.match(new Map(m.stats({ sees: all })).get("Phase offset"), /^30 \/ (29|30|31)° mod 90$/);
        m.blocks.ber.clearStats(); m.run(20);
        assert.equal(m.blocks.ber.stats.errors, 0);
    });
    it('should advance by modem time in small steps through every output [slow]', () => {
        for (const path of ["ideal I/Q", "70 MHz IF", "L-band (70 MHz IF, up-converted)"]) {
            const m = Modem.create({ "tx.path": path, "shp.sps": 4 });
            m.run(32);
            const start = m.time;
            for (let i = 0; i < 400; i++) m.advance(2e-6);
            for (let i = 0; i < 400; i++) m.advance(1e-8);
            assert.ok(Math.abs(m.time - start - 804e-6) < 1e-6, `${m.time - start}`);
            for (const s of m.stages) m.views(s.id);
            assert.ok(m.blocks.dem.merDb > 18 && m.blocks.ber.stats.errors === 0, `${path} ${m.blocks.dem.merDb}`);
        }
    });
    it('lesson fec and interleaver: fewer errors [slow]', () => {
        const f = both("fec");
        assert.ok(ber(f.a) < ber(f.live) / 20, `${ber(f.a)} ${ber(f.live)}`);
        const i = both("interleaver");
        assert.ok(ber(i.live) > 10 * Math.max(ber(i.a), 1e-5), `${ber(i.live)} ${ber(i.a)}`);
    });
    it('lesson linearizer: less regrowth and a better MER', () => {
        const { live, a } = both("linearizer");
        assert.ok(a.blocks.dem.merDb > live.blocks.dem.merDb + 6, `${live.blocks.dem.merDb} -> ${a.blocks.dem.merDb}`);
        assert.ok(view(a, "pa", "amam") && view(a, "pa", "ampm"));
    });
    it('lesson interleaver: dropouts do not upset the symbol scaling [slow]', () => {
        const { a } = both("interleaver", 150);
        assert.ok(a.blocks.dem.merDb > -1, `${a.blocks.dem.merDb}`);
    });
    it('lesson equalizer: undoes the group delay', () => {
        const { live, a } = both("equalizer", 80);
        assert.equal(a.blocks.ber.stats.errors, 0);
        assert.ok(ber(live) > 0.01 && a.blocks.dem.merDb > live.blocks.dem.merDb + 8, `${ber(live)} ${live.blocks.dem.merDb} ${a.blocks.dem.merDb}`);
    });
    it('lesson ifpath: images without the filter', () => {
        const { live, a } = both("ifpath", 20);
        assert.ok(view(live, "if_filter", "spectrum").segments.length > view(a, "if_filter", "spectrum").segments.length);
        assert.equal(ber(a), 0);
    });
});

describe("modem demo model: what students see", () => {
    const labels = (rows) => rows.map(([label]) => label);
    const ids = (views) => views.map((v) => v.id);

    it('should show a student every setting, reading and plot until it is hidden', () => {
        const m = run({}, 32);
        assert.deepEqual(m.controlsFor("channel", student()), m.controlsFor("channel"));
        assert.deepEqual(ids(m.views("channel", student())), ids(m.views("channel", { sees: all })));
        assert.deepEqual(ids(m.overview(student())), ids(m.overview()));
        assert.deepEqual(m.truths("lnb", student()), []);
    });
    it('should leave out hidden settings, plots, readings and whole-link items', () => {
        const m = run({}, 32);
        const s = student(["channel", "@link/reading/ber", "@link/plot/tx spectrum", "pa/plot/amam"], ["channel/setting/chan.noise"]);
        assert.deepEqual(m.controlsFor("channel", s).map((c) => c.id), ["chan.noise"]);
        assert.deepEqual(m.views("channel", s), []);
        assert.ok(!labels(m.stats(s)).includes("BER") && labels(m.stats(s)).includes("Bit errors"));
        assert.ok(!ids(m.overview(s)).includes("tx spectrum") && ids(m.overview(s)).includes("channel spectrum"));
        assert.ok(!ids(m.views("pa", s)).includes("amam") && ids(m.views("pa", s)).includes("ampm"));
        assert.deepEqual(m.stats(student(["@link"])), []);
        assert.deepEqual(m.overview(student(["@link"])), []);
    });
    it('should filter a pinned run like the live one', () => {
        const live = run({}, 32), a = run({ "chan.esn0Db": 12 }, 32), s = student(["shaper", "@link"]);
        for (const m of [live, a]) assert.deepEqual([m.views("shaper", s), m.stats(s), m.overview(s)], [[], [], []]);
    });
    it('should give the set offsets and the estimates as separate items', () => {
        const m = run({ "chan.freqOffset": 0.006 }, 32);
        const row = (o) => m.stats(o).filter(([label]) => label === "Frequency offset").map(([, value, group]) => [value, group]);
        assert.equal(row(student())[0][1], "Receiver estimates");
        assert.match(row(student([], ["@link/truth/frequency"]))[0][0], /^30\.0 \/ /);
        assert.deepEqual(row(student(["@link/reading/frequency"], ["@link/truth/frequency"])), [["30.0 kHz", "Set offsets"]]);
        assert.deepEqual(row(student(["@link/reading/frequency"])), []);
        const mixed = m.stats(student([], ["@link/truth/frequency"])).map(([label, , group]) => [label, group]);
        assert.deepEqual(new Map(mixed).get("Phase error left"), "Receiver estimates", "the receiver's own figures stay with its estimates");
    });
    it('should show the actual lines of a synchronizer as one true value of its stage', () => {
        const m = run({ "chan.freqOffset": 0.006 }, 32), s = student([], ["carrier/truth/actual"]);
        const titles = (stage, o) => JSON.stringify(m.views(stage, o).map((v) => [v.title, (v.series ?? []).map((q) => q.name)]));
        assert.match(titles("carrier", s), /actual/);
        assert.doesNotMatch(titles("timing", s), /actual/);
    });
    it('should give each oscillator\'s error now at its stage, hidden from students by default', () => {
        const m = run({ "lnb.reference": "unconnected" }, 20);
        const [[label, value, item]] = m.truths("lnb", { sees: all });
        assert.deepEqual([label, item], ["Frequency error", "lnb/truth/frequency"]);
        assert.match(value, /^50 ppm \(538 kHz\)$/);
        assert.equal(m.truths("lnb", student([], [item])).length, 1);
        assert.deepEqual(m.truths("txpath", { sees: all }), [], "shown at the up-converter");
        assert.deepEqual(m.truths("reference", { sees: all }).map((r) => r[2]), ["reference/truth/error"]);
        const sampled = run({ "tx.path": "L-band (70 MHz IF, up-converted)", "shp.sps": 4 }, 4);
        for (const stage of ["if_duc", "if_dac", "if_ddc", "if_buc"]) assert.equal(sampled.truths(stage, { sees: all }).length, 1, stage);
    });
    it('should give no error figure in the reference readings', () => {
        const m = run({ "lnb.reference": "unconnected" }, 20);
        assert.doesNotMatch(JSON.stringify(m.stats(student())), /ppm\)|50 ppm/);
    });
    it('should not mark a stage off when the setting behind that is hidden', () => {
        const m = run({ "eq.enabled": false }, 2);
        for (const [stage, control] of [["equalizer", "eq.enabled"], ["scrambler", "scr.type"], ["encoder", "link.code"], ["pa", "pa.model"]]) {
            if (stage === "scrambler") m.set("scr.type", "none");
            assert.equal(m.isOff(stage, student()), true, stage);
            assert.equal(m.isOff(stage, student([`${stage}/setting/${control}`])), false, stage);
        }
        assert.equal(m.isOff("mapper", student()), false);
    });
    it('should name every item of a stage and of the whole link', () => {
        const m = run({}, 32), of = (owner) => m.items(owner).map((i) => i.item);
        const carrier = of("carrier");
        for (const item of ["carrier/setting/car.bandwidth", "carrier/plot/carrier phase", "carrier/truth/actual"]) assert.ok(carrier.includes(item), item);
        assert.ok(of("lnb").includes("lnb/truth/frequency"));
        const whole = of("@link");
        for (const item of ["@link/plot/tx spectrum", "@link/reading/ber", "@link/reading/frequency", "@link/truth/clock", "@link/reading/ref.lnb"])
            assert.ok(whole.includes(item), item);
        for (const owner of ["@link", ...m.stages.map((s) => s.id)]) {
            const list = of(owner);
            assert.equal(new Set(list).size, list.length, owner);
            assert.ok(list.every((i) => i.startsWith(`${owner}/`)), owner);
        }
    });
    it('should read the choices from a lesson link, and leave out what is not an item', () => {
        const items = ["channel", "@link/plot/tx spectrum", "carrier/truth/actual"];
        assert.deepEqual(Modem.parseItems(items.join(",")), items);
        assert.deepEqual(Modem.parseItems("a/b,,<x>,lnb/truth/frequency"), ["lnb/truth/frequency"]);
        const q = new URLSearchParams(); q.set("hide", items.join(","));
        assert.deepEqual(Modem.parseItems(new URLSearchParams(q.toString()).get("hide")), items);
    });
});

describe("modem lesson content", () => {
    it('should add nothing from a file with a bad entry, and name it', () => {
        const before = Modem.LESSONS.length;
        assert.throws(() => Modem.addContent({ lessons: [{ id: "good", title: "G", task: "t", background: "b" }, { id: "bad" }] }, "x.js"), /x\.js: lessons\[bad\]\.title/);
        assert.equal(Modem.LESSONS.length, before);
    });
    it('should refuse a section of another page, and a setting that does not exist', () => {
        assert.throws(() => Modem.addContent({ links: [] }, "x.js"), /links.*lessons/);
        assert.throws(() => Modem.addContent({ lessons: [{ id: "n", title: "N", task: "t", live: { "no.such": 1 } }] }, "x.js"), /lessons\[n\]\.live/);
    });
});

describe("modem lesson content checks", () => {
    const lesson = (extra) => ({ lessons: [{ id: "n", title: "N", task: "t", ...extra }] });
    const goal = (c) => lesson({ goal: { holdS: 0.001, conditions: [c] } });
    it('should refuse a setting outside what the link can be made with', () => {
        for (const live of [{ "shp.sps": 0 }, { "link.infoBits": 3 }])
            assert.throws(() => Modem.addContent(lesson({ live }), "x.js"), /x\.js: lessons\[n\]/, JSON.stringify(live));
    });
    it('should refuse a goal condition that could not be judged', () => {
        for (const c of [{ kind: "setting", id: "scr.type", in: 5 }, { kind: "setting", id: "chan.esn0Db", min: "9" },
            { kind: "refLocked", unit: "LNB" }, { kind: "metric", metric: "mer", op: ">", value: 1 }])
            assert.throws(() => Modem.addContent(goal(c), "x.js"), /x\.js: lessons\[n\]\.goal/, JSON.stringify(c));
    });
});

describe("modem item levels", () => {
    const at = (item, o) => Modem.atLevel(item, o);
    it('should declare a level for every setting', () => {
        for (const [id, c] of Modem.create({}).controls) assert.ok(rsl.block.isLevel(c.level), id);
    });
    it('should hide higher items at basic', () => {
        assert.equal(at("scrambler/plot/acf", {}), false);
        assert.equal(at("scrambler/plot/acf", { level: "expert" }), true);
        assert.equal(at("demod/setting/demod.iqGainDb", {}), false);
        assert.equal(at("demod/setting/demod.iqGainDb", { level: "advanced" }), true);
    });
    it('should show a setting that a lesson or a link sets, locks or tests, or that was changed', () => {
        const item = "demod/setting/demod.iqGainDb", id = "demod.iqGainDb";
        for (const o of [{ lesson: { live: { [id]: 1 } } }, { lesson: { base: { [id]: 0 } } }, { locks: [id] },
            { values: { [id]: 1.5 } }, { show: [item] }, { lesson: { goal: { conditions: [{ kind: "setting", id }] } } },
            { lesson: { levels: { [item]: "basic" } } }]) assert.equal(at(item, o), true, JSON.stringify(o));
        assert.equal(at(item, { locks: ["demod"] }), false);
    });
    it('should give every shipped lesson a level, and refuse unknown items and levels', () => {
        for (const l of Modem.LESSONS) assert.ok(rsl.block.isLevel(l.level), l.id);
        const lesson = (more) => ({ lessons: [{ id: "x", title: "t", task: "t", ...more }] });
        assert.throws(() => Modem.addContent(lesson({ level: "novice" }), "f"), /level/);
        assert.throws(() => Modem.addContent(lesson({ levels: { "demod/setting/nope": "basic" } }), "f"), /levels/);
    });
});

describe("modem levels of a lesson", () => {
    const context = (id, level) => {
        const l = Modem.lesson(id), m = Modem.create(l.live);
        return { m, l, c: { level, lesson: l, values: m.values, locks: l.lock, highlight: l.highlight, selected: l.stage } };
    };
    it('should show, at the level a lesson starts at, every stage and setting it marks, locks or tests', () => {
        for (const { id } of Modem.LESSONS) {
            const { m, l, c } = context(id, Modem.lesson(id).level);
            const goals = (l.goal?.conditions ?? []).filter((x) => x.kind === "setting").map((x) => x.id);
            for (const x of [...l.highlight, ...l.lock, ...goals]) {
                const control = m.controls.get(x), stage = control ? control.stage : x;
                if (!m.stages.some((s) => s.id === stage)) continue;
                assert.ok(Modem.stageAtLevel(stage, c), `${id}: stage ${stage}`);
                if (control) assert.ok(Modem.atLevel(`${stage}/setting/${x}`, c), `${id}: setting ${x}`);
            }
        }
    });
    it('should only add stages at a higher level', () => {
        const stages = (level) => { const { m, c } = context("fec", level); return m.stages.filter((s) => Modem.stageAtLevel(s.id, c)).map((s) => s.id); };
        const basic = stages("basic"), advanced = stages("advanced");
        assert.ok(basic.length < advanced.length);
        assert.ok(basic.every((id) => advanced.includes(id)));
        assert.equal(advanced.length, context("fec", "basic").m.stages.length);
    });
    it('should show detail up to the level a lesson asks for, but not its settings', () => {
        const c = { level: "basic", lesson: { detail: "advanced" } };
        assert.ok(Modem.atLevel("@link/plot/tx spectrum", c));
        assert.ok(!Modem.atLevel("shaper/plot/acf", c));
        assert.ok(!Modem.atLevel("mf/setting/mf.match", c));
        assert.ok(Modem.stageAtLevel("lnb", c));
        assert.equal(Modem.mainViews([{ id: "a" }, { id: "b" }], "shaper", c).length, 2);
    });
    it('should show only the main plot of a stage at basic, and any the lesson asks for', () => {
        const views = [{ id: "spectrum" }, { id: "time" }, { id: "eye" }], ids = (o) => Modem.mainViews(views, "shaper", o).map((v) => v.id);
        assert.deepEqual(ids({}), ["spectrum"]);
        assert.deepEqual(ids({ lesson: { levels: { "shaper/plot/eye": "basic" } } }), ["spectrum", "eye"]);
        assert.deepEqual(ids({ level: "advanced" }), ["spectrum", "time", "eye"]);
    });
});
