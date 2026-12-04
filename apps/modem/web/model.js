// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/*
 * RSL modem demo model: one digital link, every stage of it probed, and the data for each view. Pure logic (no DOM), so
 * it runs in the browser (global `rsl` from rsl.iife.js) and in Node tests.
 */
(function (root) {
    const { block, modem, rf, dsp } = root.rsl;

    const SYMBOL_RATE = 5e6, DATA_RATE = 5e6, IF_HZ = 70e6, CAPACITY = 1 << 15;
    /** modem outputs: sampled IF frequency, interpolation to the DAC rate (at 4 to 16 samples/symbol) and the block up-converter */
    const OUTPUTS = {
        "ideal I/Q": null,
        "70 MHz IF": { ifHz: 70e6, factor: 12 },
        "140 MHz IF": { ifHz: 140e6, factor: 24 },
        "L-band (70 MHz IF, up-converted)": { ifHz: 70e6, factor: 12, outHz: 1200e6 },
    };
    const PA_REF_DBM = 30;          // level of the pulse shaper output; the amplifier's saturation is set against it

    const stationSpec = (name) => block.ReferenceStation.params.find(s => s.name === name);
    /** who sees what: a student under no choices of an instructor's, and the instructor */
    const NOTHING_CHOSEN = { hide: [], show: [] };
    const STUDENT = (item) => block.sees(NOTHING_CHOSEN, item), EVERYTHING = () => true;
    /** the offsets the channel and the equipment apply: whole-link items "reading" (the receiver's) and "truth" (as set) */
    const OFFSETS = ["frequency", "phase", "clock"];
    /** the stages whose plots carry the actual values */
    const SYNC_STAGES = ["timing", "freq", "carrier"];
    const short = (v) => Number(v.toPrecision(3));
    const hertz = (v) => Math.abs(v) >= 1e6 ? `${short(v / 1e6)} MHz` : Math.abs(v) >= 1e3 ? `${short(v / 1e3)} kHz` : `${short(v)} Hz`;

    /** equipment that takes the station's 10 MHz: [node and stage, name] */
    const UNITS = [["mod", "Modulator"], ["buc", "Up-converter"], ["lnb", "LNB"], ["demod", "Demodulator"]];

    /** settings that are not (only) one block parameter: [id, stage, spec] */
    const OWN = [
        ...["source", "gpsAntenna", "holdoverHours"].map(name => [`ref.${name}`, "reference", stationSpec(name)]),
        ["rate.hold", "source", { level: "expert", label: "Held constant", type: "enum", default: "symbol rate", options: ["symbol rate", "data rate"] }],
        ["dsc.match", "descrambler", { level: "advanced", label: "Same as the scrambler", type: "bool", default: true }],
        ["mf.match", "mf", { level: "advanced", label: "Same shape as the transmitter", type: "bool", default: true }],
        ["tx.path", "txpath", { level: "advanced", label: "Modem output", type: "enum", default: "ideal I/Q", options: Object.keys(OUTPUTS) }],
        ["if.bits", "if_dac", { level: "advanced", label: "DAC resolution", type: "int", default: 12, min: 2, max: 16, unit: "bits" }],
        ["if.reference", "if_buc", { level: "basic", label: "10 MHz reference", type: "enum", default: "internal", options: ["internal", "external", "unconnected"] }],
        ["if.onLoss", "if_buc", { level: "advanced", label: "Without a reference", type: "enum", default: "mute", options: ["free-run", "mute"] }],
        ["if.filterMHz", "if_filter", { level: "basic", label: "IF filter bandwidth", type: "number", default: 20, min: 2, max: 400, step: 1, unit: "MHz" }],
        ["pa.model", "pa", { level: "basic", label: "Power amplifier", type: "enum", default: "none", options: ["none", "rapp", "saleh"] }],
        ["pa.ibo", "pa", { level: "basic", label: "Input backoff", type: "number", default: 6, min: -3, max: 20, step: 0.5, unit: "dB" }],
    ];
    /** the levels of the plots and readings, by name (settings declare their own); anything not listed is basic */
    const advanced = (names) => Object.fromEntries(names.map((n) => [n, "advanced"]));
    const expert = (names) => Object.fromEntries(names.map((n) => [n, "expert"]));
    const PLOT_LEVELS = {
        ...advanced(["eye", "waterfall", "eq taps", "eq feedback", "eq response", "pulse build", "transitions", "decisions", "noise histogram", "efficiency", "frame", "eye q", "ccdf", "persistence", "mer history", "sync peak", "error timeline", "bursts", "two tone", "frequency plan", "phase noise", "scrambling", "bitspec", "runs", "llr", "ampm", "blocks", "timing offset", "timing ppm", "carrier frequency", "carrier error",
            "delay", "ldpc iterations", "evm symbols", "transmitted spectrum", "tx constellation", "rx spectrum", "tx spectrum", "channel spectrum"]),
        ...expert(["acf", "carrier phase", "eq delay", "timing s-curve", "phase s-curve", "ldpc convergence", "survivors", "crc steps", "link phase noise", "mf steps"]),
    };
    const READING_LEVELS = {
        ...advanced(["badFrames", "lost", "syncLosses", "repairs", "knownBad", "frequency", "phase", "clock", "phaseError", "timing",
            "symbolRate", "overhead", "lost", "ebn0", "dataRate", "bandwidth", "ref.source", "ref.mod", "ref.buc", "ref.if_buc", "ref.lnb", "ref.demod"]),
        ...expert(["rotation", "time", "power"]),
    };
    /** the level an item ("owner/kind/name") is declared with */
    function levelOf(item, controls = controlList()) {
        const [, kind, name] = item.split("/");
        if (kind === "setting") return controls.get(name)?.level ?? "basic";
        const table = kind === "plot" ? (name.startsWith("trace ") ? expert([name]) : PLOT_LEVELS) : READING_LEVELS;
        return table[name] ?? "basic";
    }
    /**
     * Whether a page at `level` shows an item. Whatever its level, an item in `show` is shown, and so is a setting the
     * lesson sets, locks or has in its goal, or one that no longer has its starting value.
     */
    let declared;
    function atLevel(item, { level = "basic", lesson = {}, values = {}, locks = [], show = [] } = {}) {
        declared ??= controlList();
        const [, kind, id] = item.split("/"), control = kind === "setting" ? declared.get(id) : undefined;
        if (control && (id in (lesson.base ?? {}) || id in (lesson.live ?? {}) || locks.includes(id)
            || (lesson.goal?.conditions ?? []).some((c) => c.kind === "setting" && c.id === id)
            || (id in values && values[id] !== control.default))) return true;
        // a lesson's `detail` brings its plots and readings down from that level; settings stay with the level
        const viewer = kind === "setting" ? level : detailed(level, lesson);
        return root.rsl.block.inLevel(item, viewer, levelOf(item, declared), lesson.levels, { hide: [], show });
    }
    /** the level that stages, plots and readings are shown at: the viewer's, or the lesson's `detail` if that is higher */
    function detailed(level, lesson = {}) {
        const { LEVELS } = root.rsl.block;
        return LEVELS.indexOf(lesson.detail) > LEVELS.indexOf(level) ? lesson.detail : level;
    }

    /** the stages every lesson shows at basic: the way from the data to the errors */
    const KEY_STAGES = ["source", "mapper", "shaper", "channel", "ber"];
    /**
     * Whether a page at `level` shows a stage in its chain. Whatever the level, it shows the selected stage and every one
     * the lesson starts at, marks, locks, tests or changes something of; `lesson.levels` can name a stage too.
     */
    function stageAtLevel(id, { level = "basic", lesson = {}, values = {}, locks = [], highlight = [], show = [], selected } = {}) {
        if (KEY_STAGES.includes(id) || id === selected || id === lesson.stage || highlight.includes(id) || locks.includes(id)
            || show.some((x) => x.startsWith(`${id}/`))
            || (lesson.goal?.conditions ?? []).some((c) => c.unit === id || c.node === id)) return true;
        declared ??= controlList();
        const settings = (lesson.goal?.conditions ?? []).filter((c) => c.kind === "setting").map((c) => c.id);
        for (const c of declared.values()) {
            if (c.stage === id && (c.id in (lesson.base ?? {}) || c.id in (lesson.live ?? {}) || settings.includes(c.id) || locks.includes(c.id)
                || highlight.includes(c.id) || (c.id in values && values[c.id] !== c.default))) return true;
        }
        return root.rsl.block.inLevel(id, detailed(level, lesson), "advanced", lesson.levels);
    }
    /** of a stage's plots, those shown at `level`: at basic only the main (first) one and any the lesson or link asks for */
    function mainViews(views, stage, { level = "basic", lesson = {}, show = [] } = {}) {
        if (detailed(level, lesson) !== "basic") return views;
        return views.filter((v, i) => i === 0 || lesson.levels?.[`${stage}/plot/${v.id}`] === "basic" || show.includes(`${stage}/plot/${v.id}`));
    }

    /** the settings of a unit's oscillator */
    const OSCILLATOR = ["ppm", "driftPpmPerS", "phaseNoise", "loType", "spurHz", "spurDbc"];
    /** block parameters shown in the page: stage -> [node or "link", parameter names] */
    const EXPOSED = [
        ["source", "src", ["pattern"]],
        ["scrambler", "scr", ["type", "perFrame"]],
        ["encoder", "link", ["code", "crc"]],
        ["interleaver", "il", ["enabled"]],
        ["interleaver", "link", ["interleaveDepth"]],
        ["framer", "link", ["infoBits", "syncSymbols"]],
        ["mapper", "link", ["modulation"]],
        ["mapper", "map", ["differential"]],
        ["shaper", "shp", ["shape", "beta", "bt", "sps"]],
        ["mod", "mod", ["reference", "freeRunPpm", "onLoss", "oscillatorHz", "clock", ...OSCILLATOR, "iqGainDb", "iqPhaseDeg", "loLeakDbm"]],
        ["buc", "buc", ["reference", "freeRunPpm", "onLoss", "oscillatorHz", ...OSCILLATOR]],
        ["lnb", "lnb", ["reference", "freeRunPpm", "onLoss", "oscillatorHz", ...OSCILLATOR]],
        ["demod", "demod", ["reference", "freeRunPpm", "onLoss", "oscillatorHz", "clock", ...OSCILLATOR, "iqGainDb", "iqPhaseDeg", "dcDbm"]],
        ["pa", "pa", ["linearizer", "linGainErrorDb", "linPhaseErrorDeg"]],
        ["filter", "filt", ["bandwidthHz", "order", "edgeDelayNs", "rippleNs", "rippleCycles"]],
        ["channel", "chan", ["noise", "esn0Db", "freqOffset", "phaseDeg", "clockPpm", "echoDb", "echoSymbols", "burstSymbols", "burstPeriod"]],
        ["mf", "mf", ["enabled", "shape", "beta"]],
        ["equalizer", "eq", ["enabled", "mode", "taps", "mu"]],
        ["timing", "tim", ["enabled", "detector", "gain", "offset"]],
        ["freq", "fa", ["enabled", "window", "track"]],
        ["carrier", "car", ["enabled", "bandwidth"]],
        ["framesync", "fs", ["enabled", "threshold", "phase", "scale"]],
        ["demapper", "dem", ["hard"]],
        ["deinterleaver", "dil", ["enabled"]],
        ["decoder", "dec", ["soft"]],
        ["descrambler", "dsc", ["type", "perFrame", "offset"]],
    ];
    /** these take effect while running; anything else rebuilds the link */
    const LIVE = new Set(["pa.ibo", "pa.linearizer", "pa.linGainErrorDb", "pa.linPhaseErrorDeg", "chan.noise", "chan.esn0Db",
        "chan.freqOffset", "chan.phaseDeg", "chan.clockPpm", "chan.echoDb", "chan.echoSymbols", "chan.burstSymbols", "chan.burstPeriod",
        "car.bandwidth", "fs.threshold", "tim.enabled", "tim.gain", "fa.enabled", "car.enabled",
        "ref.source", "ref.gpsAntenna", "ref.holdoverHours", "if.reference", "if.onLoss"]);
    const isReference = (id) => /^(ref|mod|buc|lnb|demod)\.|^if\.(reference|onLoss)$/.test(id);
    /** every setting of the reference and of the units that take it changes while running */
    const live = (id) => LIVE.has(id) || isReference(id);
    /** full steps after frame sync returns that are left out of the error counts: the error meter has to line up again */
    const RELOCK_STEPS = 10;
    /** full steps after a live change whose bits may still show the old setting */
    const SETTLE_STEPS = 3;
    /** steps before the link has settled enough for a goal to say anything */
    const WARM_STEPS = 12;
    // random data: a PRBS source can line up with a scrambler sequence of the same family and hide its errors
    const DEFAULTS = { "chan.esn0Db": 20, "shp.sps": 8, "scr.type": "additive dvb", "src.pattern": "random",
        "eq.enabled": false, "filt.bandwidthHz": 60e6 };

    /** [stage id, side, name, node whose output it shows] */
    const STAGES = [
        ["reference", "tx", "10 MHz reference", "demod"],
        ["source", "tx", "Data", "src"], ["scrambler", "tx", "Scrambler", "scr"], ["encoder", "tx", "FEC encoder", "enc"],
        ["interleaver", "tx", "Interleaver", "il"], ["framer", "tx", "Framer", "frm"], ["mapper", "tx", "Symbol mapper", "map"],
        ["shaper", "tx", "Pulse shaping", "shp"], ["mod", "tx", "Modulator", "mod"], ["txpath", "tx", "Modem output", null],
        ["buc", "tx", "Up-converter", "buc"], ["pa", "tx", "Power amplifier", "pa"],
        ["channel", "channel", "Channel", "chan"], ["filter", "channel", "Channel filter", "filt"],
        ["lnb", "rx", "LNB", "lnb"], ["demod", "rx", "Demodulator", "demod"], ["agc", "rx", "AGC", "agc"], ["mf", "rx", "Matched filter", "mf"], ["timing", "rx", "Timing recovery", "tim"], ["equalizer", "rx", "Equalizer", "eq"],
        ["freq", "rx", "Frequency acquisition", "fa"], ["carrier", "rx", "Carrier recovery", "car"], ["framesync", "rx", "Frame sync", "fs"],
        ["demapper", "rx", "Demapper", "dem"], ["deinterleaver", "rx", "De-interleaver", "dil"], ["decoder", "rx", "FEC decoder", "dec"],
        ["descrambler", "rx", "Descrambler", "dsc"], ["ber", "rx", "Bit errors", "ber"],
    ];
    const IF_STAGES = [   // the last one only for the L-band output
        ["if_up", "tx", "Interpolator", "if_up"], ["if_duc", "tx", "Digital up-converter", "if_duc"], ["if_dac", "tx", "DAC", "if_dac"],
        ["if_filter", "tx", "IF filter", "if_filter"], ["if_ddc", "tx", "IF to envelope", "if_dec"], ["if_buc", "tx", "Block up-converter", "if_buc"],
    ];

    const classes = {
        mod: block.ModulatorReference, buc: block.BucReference, lnb: block.LnbReference, demod: block.DemodulatorReference,
        src: modem.BitSource, scr: modem.Scrambler, il: modem.Interleaver, map: modem.SymbolMapper, shp: modem.PulseShaper,
        pa: rf.Amplifier, filt: block.BandFilter, chan: modem.Impairments, eq: modem.Equalizer, mf: modem.MatchedFilter, tim: modem.TimingRecovery, fa: modem.FrequencyAcquisition,
        car: modem.CarrierRecovery, fs: modem.FrameSync, dem: modem.Demapper, dil: modem.Deinterleaver, dec: modem.Decoder, dsc: modem.Descrambler,
    };

    /** every control: id -> {id, stage, target, name, label, type, ... default} */
    function controlList() {
        const out = new Map();
        for (const [id, stage, spec] of OWN) out.set(id, { ...spec, id, stage, target: null, name: id });
        for (const [stage, target, names] of EXPOSED) {
            const specs = target === "link" ? modem.LinkFormat.params : classes[target].params;
            for (const name of names) {
                const spec = specs.find(s => s.name === name), id = `${target}.${name}`;
                if (!spec) throw new Error(`no parameter ${id}`);
                out.set(id, { ...spec, default: DEFAULTS[id] ?? spec.default, id, stage, target, name });
            }
        }
        // sensible slider ranges
        const range = (id, min, max, step) => Object.assign(out.get(id), { min, max, step });
        range("chan.esn0Db", 0, 60, 0.25); out.get("chan.esn0Db").label = "Es/N0 at saturation"; range("chan.freqOffset", -0.05, 0.05, 0.001); range("chan.clockPpm", -500, 500, 5);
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
        for (const id of ["shp.shape", "mf.shape"]) { const c = out.get(id); c.options = c.options.filter(o => o !== "impulse"); }
        return out;
    }

    /** every control at its default, with `settings` on top */
    function valuesFor(settings = {}, controls = controlList()) {
        const values = {};
        for (const [id, c] of controls) values[id] = c.default;
        for (const [id, v] of Object.entries(settings)) {
            if (!controls.has(id)) throw new Error(`unknown setting '${id}'`);
            values[id] = v;
        }
        return values;
    }

    /**
     * `lock` lists what cannot be changed once the link is set up: stage ids (all their controls) and control ids.
     * With `override` the locks are only recorded, and everything can still be changed.
     */
    function create(settings = {}, { lock = [], override = false } = {}) {
        const locked = new Set(lock);
        const controls = controlList();
        const values = valuesFor(settings, controls);
        let g, link, blocks, probes, stages, steps, sent, owed;
        // synced: frame sync at the last step; relock: bits to send until the error counts restart; changes: settings changed
        let station, synced, relock, changes = 0;

        const paParams = () => ({
            model: values["pa.model"] === "none" ? "linear" : values["pa.model"], gainDb: 0, nfDb: 0, smoothness: 2,
            satInDbm: PA_REF_DBM + values["pa.ibo"], psatDbm: PA_REF_DBM + values["pa.ibo"],
            linearizer: values["pa.model"] !== "none" && values["pa.linearizer"],
        });
        const own = (target) => Object.fromEntries([...controls.values()].filter(c => c.target === target).map(c => [c.name, values[c.id]]));
        /** the noise is set against the amplifier's saturated output, so that backing off costs signal-to-noise ratio */
        const noiseRefDbm = () => PA_REF_DBM + (values["pa.model"] === "none" ? 0 : values["pa.ibo"]);
        const output = () => OUTPUTS[values["tx.path"]];
        const realIf = () => !!output();
        /** the node whose waveform feeds the power amplifier: the up-converter, whichever kind the output has */
        const txNode = () => output()?.outHz ? "if_buc" : "buc";
        /** the units in the path: the L-band output's up-converter takes the place of the plain one */
        const units = () => UNITS.map(([id, label]) => [id === "buc" && output()?.outHz ? "if_buc" : id, label]);

        function build() {
            link = new modem.LinkFormat(own("link"));
            const sps = values["shp.sps"];
            const holdSymbols = realIf() || values["rate.hold"] === "symbol rate";
            const bitRate = holdSymbols ? SYMBOL_RATE * link.bitsPerSymbol * link.efficiency : DATA_RATE;
            const scr = own("scr"), dsc = own("dsc"), mf = own("mf"), shp = own("shp");
            if (values["dsc.match"]) Object.assign(dsc, scr);
            if (values["mf.match"]) Object.assign(mf, { shape: shp.shape, beta: shp.beta, bt: shp.bt });
            blocks = {
                src: new modem.BitSource({ ...own("src"), bitRate }),
                scr: new modem.Scrambler(link, scr), enc: new modem.Encoder(link), il: new modem.Interleaver(link, own("il")),
                frm: new modem.Framer(link), pace: new modem.Pacer(link), map: new modem.SymbolMapper(link, own("map")),
                shp: new modem.PulseShaper({ ...shp, powerDbm: PA_REF_DBM, fc: realIf() ? 0 : IF_HZ }),
                mod: new block.ModulatorReference(own("mod")),
            };
            if (realIf()) {
                const bw = values["if.filterMHz"] * 1e6, { ifHz, factor, outHz } = output();
                // filter lengths grow with the sample rate, so that their resolution in Hz does not (the base: 240 MS/s)
                const taps = (n) => Math.round(n * SYMBOL_RATE * sps * factor / 240e6) | 1;
                Object.assign(blocks, {
                    if_up: new rf.Interpolator({ factor }), if_duc: new rf.Duc({ ifHz }),
                    if_dac: new rf.Dac({ bits: values["if.bits"], fullScaleDbm: PA_REF_DBM + 10, images: 1 }),
                    if_filter: new rf.IfFilter({ centerHz: ifHz, bandwidthHz: bw, taps: taps(127) }),
                    if_ddc: new rf.Ddc({ ifHz, bandwidthHz: Math.min(40e6, SYMBOL_RATE * 4), taps: taps(127) }),
                    if_dec: new rf.Decimator({ factor }),
                });
                if (outHz) blocks.if_buc = new rf.Converter({ direction: "up", loHz: outHz - ifHz, nfDb: 0, reference: values["if.reference"],
                    onLoss: values["if.onLoss"] });
            }
            if (!output()?.outHz) blocks.buc = new block.BucReference(own("buc"));
            Object.assign(blocks, {
                pa: new rf.Amplifier({ ...paParams(), linGainErrorDb: values["pa.linGainErrorDb"], linPhaseErrorDeg: values["pa.linPhaseErrorDeg"] }),
                filt: new block.BandFilter({ ...own("filt"), centerHz: !realIf() ? IF_HZ : output().outHz ?? output().ifHz, insertionLossDb: 0, taps: 127 }),
                chan: new modem.Impairments({ ...own("chan"), noiseRef: "level", refDbm: noiseRefDbm() }),
                lnb: new block.LnbReference(own("lnb")), demod: new block.DemodulatorReference(own("demod")),
                agc: new modem.RxAgc(), mf: new modem.MatchedFilter(mf), tim: new modem.TimingRecovery(own("tim")), eq: new modem.Equalizer(link, own("eq")),
                fa: new modem.FrequencyAcquisition(link, own("fa")), car: new modem.CarrierRecovery(link, own("car")),
                fs: new modem.FrameSync(link, own("fs")), dem: new modem.Demapper(link, own("dem"), values["map.differential"]),
                dil: new modem.Deinterleaver(link, own("dil")), dec: new modem.Decoder(link, own("dec")), dsc: new modem.Descrambler(link, dsc),
            });
            station = new block.ReferenceStation(Object.fromEntries(["source", "gpsAntenna", "holdoverHours"].map(n => [n, values[`ref.${n}`]])));
            for (const [id] of units()) blocks[id].station = station;
            g = new block.Graph();
            let prev = null;
            for (const [id, b] of Object.entries(blocks)) { g.add(id, b, id === "pace" ? ["src", prev] : prev ? [prev] : []); prev = id; }
            blocks.ber = new modem.BerMeter({ blockBits: link.infoBits });
            g.add("ber", blocks.ber, ["src", "dsc"]);
            probes = Object.fromEntries(g.ids().map(id => [id, g.probe(id, CAPACITY)]));
            stages = STAGES.flatMap(([id, side, label, node]) => {
                if (id === "buc" && output()?.outHz) return [];
                const s = { id, side, label, node: id === "txpath" ? txNode() : node };
                const extra = IF_STAGES.filter(([i]) => i !== "if_buc" || output()?.outHz).map(([i, sd, l, n]) => ({ id: i, side: sd, label: l, node: n }));
                return id === "txpath" && realIf() ? [s, ...extra] : [s];
            });
            steps = 0; sent = 0; owed = 0; synced = false; relock = null; changes++;
        }

        /** source bits per processing step: about 1500 symbols (fewer through the sampled IF, which is 12 times the work) */
        const chunk = () => Math.max(256, Math.round((realIf() ? 800 : 1500) * link.bitsPerSymbol * link.efficiency));
        const send = (bits) => {
            g.step(bits); sent += bits;
            // a change, or a receiver that finds the frames again, starts the error counts afresh once it has settled
            if (relock !== null && (relock -= bits) <= 0) { relock = null; blocks.ber.clearStats(); }
            // counted in bits, since advancing by time sends many small steps
            if (blocks.fs.locked && !synced) relock = RELOCK_STEPS * chunk();
            synced = !!blocks.fs.locked;
        };
        const run = (n = 1) => {
            for (let i = 0; i < n; i++) {
                send(chunk()); steps++;
                if (steps === WARM_STEPS) blocks.ber.clearStats();
            }
        };
        const bitRate = () => blocks.src.params.bitRate;
        /** run `seconds` of modem time; a part of a bit is carried over to the next call */
        function advance(seconds) {
            owed += seconds * bitRate();
            while (owed >= 1) { const n = Math.min(Math.floor(owed), chunk()); send(n); owed -= n; }
        }

        /** whether a stage as a whole, or a single control, is locked */
        const isLocked = (id) => locked.has(id) || locked.has(controls.get(id)?.stage);

        function set(id, v) {
            const c = controls.get(id);
            if (!c) throw new Error(`unknown setting '${id}'`);
            if (!override && isLocked(id)) throw new Error(`setting '${id}' is locked`);
            values[id] = v;
            if (!live(id)) { build(); return true; }
            // the carrier history adds the coarse estimate to the loop's: start it again when that changes
            if (id === "fa.enabled") blocks.car.trace.clear();
            if (isReference(id)) {
                const [group, name] = id.split(".");
                if (group === "ref") station.set(name, v);
                else if (group === "if") blocks.if_buc?.set(name, v);
                else blocks[group]?.set(name, v);
            } else if (c.stage === "pa") {
                for (const [k, x] of Object.entries(paParams())) blocks.pa.set(k, x);
                if (c.target === "pa") blocks.pa.set(c.name, id === "pa.linearizer" ? paParams().linearizer : v);
                blocks.chan.set("refDbm", noiseRefDbm());
            } else blocks[c.target].set(c.name, v);
            blocks.ber.clearStats(); changes++;
            relock = Math.max(relock ?? 0, SETTLE_STEPS * chunk());
            return false;
        }

        // ------------------------------------------------------------ view data
        const has = (node) => probes[node] && probes[node].count > 0;
        const db = (v) => 10 * Math.log10(Math.max(v, 1e-30));

        function bitViews(node, label) {
            const p = probes[node], n = p.count, x = p.latest(Math.min(n, 16384)), bits = new Uint8Array(x.size);
            for (let i = 0; i < x.size; i++) bits[i] = x.data[2 * i] > 0.5 ? 1 : 0;
            const st = dsp.metrics.bitStats(bits, 64, 16), cols = 64, rows = 40;
            const out = [{ id: "raster", type: "raster", title: `${label}: the newest ${Math.min(bits.length, cols * rows)} bits`, cols, rows, values: bits.slice(-cols * rows) }];
            if (bits.length >= 512) {
                const signal = new root.rsl.ndarray.ndarray(bits.length, { dtype: "cf64" });
                for (let i = 0; i < bits.length; i++) signal.data[2 * i] = bits[i] ? -1 : 1;
                const w = dsp.welch(signal, { fs: 1, nperseg: Math.min(512, bits.length) });
                out.push({ id: "bitspec", type: "line", title: "Spectrum of the bit stream (as +1 / -1)", xlabel: "cycles per bit", ylabel: "dB",
                    series: [{ x: w.freq, y: Float64Array.from(w.psd, db) }], yRange: [-30, 30] });
            }
            const total = st.runs.reduce((a, v) => a + v, 0) || 1, k = Array.from({ length: 16 }, (_, i) => i + 1);
            out.push({ id: "runs", type: "bars", title: "Run lengths (outline: random data)", xlabel: "identical bits in a row (16 = 16 or more)", ylabel: "share of runs",
                x: k, y: Array.from(st.runs, v => v / total), reference: k.map(i => 0.5 ** (i === 16 ? 15 : i)) });
            out.push({ id: "acf", type: "line", title: "Autocorrelation (random data: 1 at lag 0, otherwise 0)", xlabel: "lag (bits)", ylabel: "correlation",
                series: [{ x: Float64Array.from(st.autocorrelation, (_, i) => i), y: st.autocorrelation }], yRange: [-1.1, 1.1] });
            return out;
        }

        function softViews(node, label) {
            const p = probes[node], x = p.latest(Math.min(p.count, 8192)), v = new Float64Array(x.size);
            let big = 0;
            for (let i = 0; i < x.size; i++) { v[i] = x.data[2 * i]; big += Math.abs(v[i]); }
            const lim = 3 * big / (x.size || 1) || 1, nb = 61, hist = new Float64Array(nb);
            for (const a of v) hist[Math.max(0, Math.min(nb - 1, Math.floor((a + lim) / (2 * lim) * nb)))] += 1 / v.length;
            const cols = 64, rows = 40;
            return [
                { id: "raster", type: "raster", title: `${label}: soft values (shade: confidence)`, cols, rows,
                  values: Float64Array.from(v.slice(-cols * rows), a => Math.max(0, Math.min(1, 0.5 - a / lim))) },
                { id: "llr", type: "bars", title: "Distribution of the soft values (positive: 0, negative: 1)", xlabel: "log-likelihood ratio", ylabel: "share",
                  x: Array.from({ length: nb }, (_, i) => -lim + (i + 0.5) * 2 * lim / nb), y: Array.from(hist) },
            ];
        }

        const ideal = () => Array.from(link.constellation.points);
        function scatterOf(i, q, title) { return { id: "constellation", type: "scatter", title, x: i, y: q, ideal: ideal() }; }

        function spectrumView(node) {
            const segs = probes[node].spectrum({ nfft: 512, segments: 8 });
            return { id: "spectrum", type: "spectrum", title: "Spectrum", segments: segs };
        }
        function timeView(node, passband) {
            const p = probes[node], m = p.meta, n = Math.min(p.count, 240);
            if (passband && m.domain === "baseband") {
                const w = p.passband(n);
                return { id: "time", type: "line", title: "Passband waveform (scaled-down carrier)", xlabel: "us", ylabel: "amplitude",
                    series: [{ name: "y", x: w.t.map(t => (t - w.t[0]) * 1e6), y: w.y }] };
            }
            const t = p.time(n), x = t.t.map(v => (v - t.t[0]) * 1e6), real = m.domain === "real-if";
            return { id: "time", type: "line", title: m.domain === "symbols" ? "Symbols in time" : "Waveform", xlabel: "us", ylabel: "amplitude",
                series: real ? [{ name: "signal", x, y: t.i }] : [{ name: "I", x, y: t.i }, { name: "Q", x, y: t.q }] };
        }

        /** the spectrum of the newest samples in short pieces, so that what changes in time can be seen */
        function waterfallView(node) {
            const p = probes[node], cols = 256, rows = Math.min(128, Math.floor(p.count / cols));
            const s = p.spectrogram({ nfft: cols, hop: cols, frames: rows }), values = new Float32Array(s.dbmPerHz.length * cols);
            s.dbmPerHz.forEach((row, i) => values.set(row, i * cols));
            return { id: "waterfall", type: "waterfall", title: "Waterfall: spectrum against time", freq: s.freq, cols, rows: s.dbmPerHz.length, values,
                spanS: s.dbmPerHz.length * cols / p.meta.Fs };
        }

        function symbolViews(node, label) {
            const p = probes[node], x = p.latest(Math.min(p.count, 600)), i = new Float64Array(x.size), q = new Float64Array(x.size);
            for (let k = 0; k < x.size; k++) { i[k] = x.data[2 * k]; q[k] = x.data[2 * k + 1]; }
            const out = [scatterOf(i, q, `${label}: constellation`), timeView(node)];
            if (p.count >= 512) out.push(spectrumView(node));
            return out;
        }

        function waveViews(node, label, opts) {
            const p = probes[node], m = p.meta, out = [spectrumView(node), timeView(node, opts.passband)];
            const sps = m.sps;
            if (m.domain === "baseband" && sps && Number.isInteger(sps) && p.count > 40 * sps) {
                // symbol instants: the sampling phase with the largest mean power
                const x = p.latest(Math.min(p.count, 1500 * sps)), e = new Float64Array(sps);
                for (let k = 0; k < x.size; k++) e[k % sps] += x.data[2 * k] ** 2 + x.data[2 * k + 1] ** 2;
                const phase = e.indexOf(Math.max(...e)), i = [], q = [];
                for (let k = phase; k < x.size; k += sps) { i.push(x.data[2 * k]); q.push(x.data[2 * k + 1]); }
                const scale = Math.sqrt(i.reduce((a, v, k) => a + v * v + q[k] * q[k], 0) / i.length) || 1;
                out.push(scatterOf(i.map(v => v / scale), q.map(v => v / scale), `${label}: one sample per symbol`));
                const traces = [];
                for (let s = phase; s + 2 * sps < x.size && traces.length < 150; s += sps) {
                    const row = new Float64Array(2 * sps + 1);
                    for (let k = 0; k <= 2 * sps; k++) row[k] = x.data[2 * (s + k)];
                    traces.push({ i: row });
                }
                out.push({ id: "eye", type: "eye", title: `Eye diagram (I), two symbols${openingText(traces, sps)}`, traces, length: 2 * sps + 1 });
                const quadrature = [];
                for (let s = phase; s + 2 * sps < x.size && quadrature.length < 150; s += sps) {
                    const row = new Float64Array(2 * sps + 1);
                    for (let k = 0; k <= 2 * sps; k++) row[k] = x.data[2 * (s + k) + 1];
                    quadrature.push({ i: row });
                }
                if (m.domain === "baseband" && link.constellation.points.some((v, k) => k % 2 && Math.abs(v) > 1e-6))
                    out.push({ id: "eye q", type: "eye", title: "Eye diagram (Q), two symbols", traces: quadrature, length: 2 * sps + 1 });
            }
            if (p.count >= 4096) out.push(waterfallView(node));
            return out;
        }

        /** names the I/Q flaws of the modulator or demodulator on its spectrum */
        function markIq(view, unit) {
            if (!showTruth || view?.type !== "spectrum") return;
            const fc = probes[unit].meta.fc ?? 0, lines = [], leak = values[unit === "mod" ? "mod.loLeakDbm" : "demod.dcDbm"];
            const gain = values[`${unit}.iqGainDb`], phase = values[`${unit}.iqPhaseDeg`];
            if (leak > -200) lines.push({ hz: fc, label: `${unit === "mod" ? "carrier leak" : "DC offset, on the carrier"}: ${leak} dBm` });
            if (gain || phase) {
                const { mu, nu } = block.iqCoefficients(gain, phase);
                const image = 10 * Math.log10((nu[0] ** 2 + nu[1] ** 2) / (mu[0] ** 2 + mu[1] ** 2));
                lines.push({ hz: fc, label: `I/Q image: mirrored about the carrier, ${image.toFixed(1)} dB` });
            }
            if (lines.length) view.lines = lines;
        }

        /** the delay the signal has gathered after each stage */
        function delayView() {
            // in the order the signal takes, which is not always the order the page lists the stages in
            const named = new Map(stages.filter(s => !["reference", "txpath"].includes(s.id)).map(s => [s.node, s.label]));
            const rows = Object.keys(blocks).filter(id => named.has(id) && has(id) && ["baseband", "real-if"].includes(probes[id].meta?.domain))
                .map(id => ({ label: named.get(id), value: probes[id].meta.delay * 1e6 }));
            return { id: "delay", type: "levels", title: "Delay through the chain: filters and propagation", unit: "us", rows };
        }

        /** the matched filter at one sampling instant: each input sample times its tap, and the sum */
        function filterStep(sps) {
            const taps = Array.from(blocks.shp.taps()), n = taps.length, x = newest("agc", 40 * sps + n), count = x.length / 2 - n;
            const at = (k) => taps.reduce((a, t, j) => a + t * x[2 * (k + j)], 0);
            // of the instants one symbol apart, the phase where the output is strongest
            let phase = 0, best = -1;
            for (let p = 0; p < sps; p++) {
                let e = 0;
                for (let k = p; k < count; k += sps) e += at(k) ** 2;
                if (e > best) { best = e; phase = p; }
            }
            const k = phase + sps * Math.floor((count - 1 - phase) / sps), t = taps.map((_, j) => (j - (n - 1) / 2) / sps), peak = Math.max(...taps);
            const input = taps.map((_, j) => x[2 * (k + j)]);
            return { id: "mf steps", type: "line", title: `Matched filter at one instant: input times taps, summed = ${at(k).toFixed(2)}`, xlabel: "symbols from the instant", ylabel: "I",
                series: [{ name: "input", x: t, y: input }, { name: "taps (scaled)", x: t, y: taps.map(v => v / peak) },
                    { name: "product", x: t, y: input.map((v, j) => v * taps[j] / peak) }] };
        }

        /** how far each symbol fell from the nearest point of the constellation */
        function evmSymbols(symbols, points) {
            const n = Math.min(600, symbols.length / 2), from = symbols.length / 2 - n, x = [], y = [];
            let power = 0;
            for (const v of symbols) power += v * v;
            const r = Math.sqrt(2 * power / symbols.length) || 1;
            for (let k = 0; k < n; k++) {
                let d = Infinity;
                for (let c = 0; c < points.length; c += 2) d = Math.min(d, (symbols[2 * (from + k)] / r - points[c]) ** 2 + (symbols[2 * (from + k) + 1] / r - points[c + 1]) ** 2);
                x.push(k); y.push(100 * Math.sqrt(d));
            }
            return { id: "evm symbols", type: "line", title: "EVM of each symbol (distance to the nearest point)", xlabel: "symbol", ylabel: "%", series: [{ x, y }] };
        }

        /** what the equalizer has adapted to: its taps, and what the feed-forward ones do across the band */
        function equalizerViews() {
            const eq = blocks.eq, h = eq.response();
            if (!h) return [];
            const w = Array.from(eq.coefficients), b = Array.from(eq.feedbackCoefficients), center = (w.length / 2) >> 1;
            const part = (v, k) => v.filter((_, i) => i % 2 === k), at = (v, from) => v.map((_, i) => from + i);
            const taps = (v, from, name) => [0, 1].map((k) => ({ name: `${name}${k ? "imaginary" : "real"}`, x: at(part(v, k), from), y: part(v, k) }));
            const line = (id, title, xlabel, ylabel, series, more = {}) => ({ id, type: "line", title, xlabel, ylabel, series, ...more });
            const out = [
                line("eq taps", "Equalizer taps (0: the center tap)", "tap", "weight", taps(w, -center, "")),
                line("eq response", "Equalizer gain across the band", "frequency / symbol rate", "dB", [{ name: "gain", x: h.frequency, y: h.gainDb }]),
                line("eq delay", "Equalizer group delay", "frequency / symbol rate", "symbols", [{ name: "delay", x: h.frequency, y: h.delaySymbols }]),
            ];
            if (b.length) out.splice(1, 0, line("eq feedback", "Decision-feedback taps", "symbols back", "weight", taps(b, 1, "")));
            return out;
        }

        /** the newest `n` samples a node put out, as [i, q, ...] */
        const newest = (node, n) => probes[node].latest(Math.min(probes[node].count, n)).data;

        /** views that show how this stage does its work */
        function teachingViews(stageId) {
            const T = root.ModemTeach, points = link.constellation.points, sps = values["shp.sps"], out = [];
            const symbols = (node) => has(node) && probes[node].count >= 100 ? newest(node, 2000) : null;
            const wave = (node) => has(node) && probes[node].meta.sps === sps && probes[node].count >= 100 * sps ? newest(node, 800 * sps) : null;
            if (stageId === "shaper" && has("map") && has("shp")) {
                if (probes.map.count >= 8) out.push(T.pulseBuild(newest("map", 8), blocks.shp.taps(), sps));
                const w = wave("shp");
                if (w) out.push(T.transitions(w, sps, points));
            }
            if (stageId === "mf" && wave("mf")) out.push(T.transitions(wave("mf"), sps, points));
            if (stageId === "mf" && has("agc") && has("shp") && probes.agc.count >= 100 * sps) out.push(filterStep(sps), delayView());
            if (stageId === "timing" && wave("mf")) out.push(T.timingCurve(wave("mf"), sps));
            const s = ["carrier", "demapper"].includes(stageId) && symbols("car");
            if (s) out.push(T.decisions(s, points), T.noiseHistogram(s, points));
            if (s && stageId === "carrier") out.push(T.phaseCurve(s, points), evmSymbols(s, points));
            if (stageId === "pa" && has("pa")) {
                const curve = blocks.pa.curve();
                out.push(T.twoTone(curve, PA_REF_DBM - 25, PA_REF_DBM + 9, PA_REF_DBM - values["pa.ibo"]));
            }
            if (["pa", "channel", "lnb", "buc", "if_buc"].includes(stageId)) {
                const chain = stages.filter(s => s.node && has(s.node) && !["reference", "txpath"].includes(s.id) && ["baseband", "real-if"].includes(probes[s.node].meta.domain));
                const at = chain.map(s => ({ label: s.label, fc: probes[s.node].meta.domain === "real-if" ? output().ifHz : probes[s.node].meta.fc ?? 0 }));
                const width = symbolRate() * (1 + values["shp.beta"]);
                if (new Set(at.map(s => Math.round(s.fc / 1e6))).size > 1) out.push(T.frequencyPlan(at.map(s => ({ ...s, width }))));
            }
            if (["buc", "lnb", "mod", "demod"].includes(stageId))
                out.push(T.phaseNoise({ "DRO (low-cost LNB)": block.DRO_PHASE_NOISE, "synthesizer": block.PLL_PHASE_NOISE, "10 MHz OCXO": block.OCXO_10MHZ }));
            if (stageId === "scrambler" && has("src") && has("scr") && values["scr.type"] !== "none" && probes.scr.count >= 48) {
                const bits = (node) => Array.from(newest(node, 48).filter((_, k) => k % 2 === 0), v => v > 0.5 ? 1 : 0);
                out.push(T.scrambling(bits("src"), bits("scr")));
            }
            if (["shaper", "pa"].includes(stageId)) {
                const node = stageId === "pa" ? "pa" : "shp";
                if (has(node) && probes[node].count >= 4096 && probes[node].meta.domain === "baseband") out.push(T.ccdf(probes[node].ccdf()));
            }
            if (s && stageId === "carrier") out.push(T.persistence(symbols("car"), points), T.merHistory(newest("car", 8000), points));
            if (stageId === "framesync" && has("car") && probes.car.count >= 2 * link.frameSymbols)
                out.push(T.syncPeak(newest("car", Math.min(3 * link.frameSymbols, 6000)), link.syncReference().data, values["fs.threshold"] ?? 0.65));
            if (stageId === "ber" && has("ber") && probes.ber.count >= 2048)
                out.push(...T.errors(newest("ber", 32768).filter((_, k) => k % 2 === 0)));
            if (stageId === "framer") out.push(T.frame({ info: link.infoBits, message: link.messageBits, code: link.codeBits,
                channel: link.channelBits, sync: link.frameBits - link.channelBits }));
            if (stageId === "ber") {
                const uncoded = [["BPSK", "bpsk", 1], ["QPSK", "qpsk", 2], ["8PSK", "8psk", 3], ["16QAM", "16qam", 4], ["64QAM", "64qam", 6]]
                    .map(([name, id, bits]) => ({ name, bits, ber: (e) => dsp.metrics.theoryBer(id, e) }));
                if (values["chan.noise"]) out.push(T.efficiency(uncoded, { ebn0Db: ebn0Db(), bits: link.bitsPerSymbol * link.efficiency }));
            }
            return out;
        }

        /** how far the eye of a two-level I is open at the sampling instants, as a share of the spacing of the levels */
        function openingText(traces, sps) {
            const points = Array.from(link.constellation.points).filter((_, k) => k % 2 === 0);
            if (new Set(points.map((v) => Math.abs(v).toFixed(6))).size !== 1) return "";
            const v = traces.flatMap((t) => [t.i[0], t.i[sps]]), up = v.filter((a) => a > 0), down = v.filter((a) => a < 0);
            if (!up.length || !down.length) return "";
            const mean = v.reduce((a, b) => a + Math.abs(b), 0) / v.length, height = (Math.min(...up) - Math.max(...down)) / (2 * mean);
            // the width: how far either side of the middle instant the traces keep to their side
            const keeps = (k) => traces.every((t) => (t.i[sps + k] > 0) === (t.i[sps] > 0));
            let early = 0, late = 0;
            while (early < sps / 2 && keeps(-early - 1)) early++;
            while (late < sps / 2 && keeps(late + 1)) late++;
            return `, ${Math.round(100 * height)} % open` + (height > 0 ? `, ${Math.min(100, Math.round(100 * (early + late) / sps))} % of a symbol wide` : "");
        }

        function traceViews(node) {
            const t = blocks[node].trace;
            if (!t) return [];
            if (SYNC_VIEWS[node]) return SYNC_VIEWS[node]();
            // what has a name of its own: [title, x axis, y axis]
            const known = { "corrected": ["Errors the decoder corrected in each frame", "frame", "corrections"],
                "iterations": ["LDPC iterations in each frame", "frame", "iterations"] };
            return t.names.map(name => {
                const y = t.get(name), [title, xlabel, ylabel] = known[name] ?? [`Loop history: ${name}`, "update", name];
                return { id: `trace ${name}`, type: "line", title, xlabel, ylabel, series: [{ x: axis(t, name, y.length), y }] };
            });
        }

        // ------------------------------------------------------------ synchronizers: estimates against the truth
        /** the offsets the channel applies */
        const applied = () => {
            let hz = values["chan.freqOffset"] * symbolRate(), ppm = values["chan.clockPpm"];
            for (const [id] of units()) {
                const s = blocks[id].status();
                if (id !== "if_buc") { hz += s.offsetHz; ppm += s.clockPpm; }
                else if (Math.abs(s.ppm) >= block.NEGLIGIBLE_PPM) hz += blocks[id].params.loHz * s.ppm * 1e-6;
            }
            return { hz, deg: values["chan.phaseDeg"], ppm };
        };
        const symbolRate = () => bitRate() / link.infoBits * link.frameSymbols;
        const mean = (y) => y.reduce((a, v) => a + v, 0) / (y.length || 1);
        /** change of the timing loop's sampling instant, in samples per symbol (least-squares slope of the newest part) */
        function timingSlope() {
            const y = blocks.tim.trace.get("sampling offset (samples)").slice(-2000), n = y.length;
            if (n < 200) return null;
            const mx = (n - 1) / 2, my = mean(y);
            let num = 0, den = 0;
            for (let i = 0; i < n; i++) { num += (i - mx) * (y[i] - my); den += (i - mx) ** 2; }
            return num / den;
        }
        /** what the receiver currently takes the offsets to be (null while the loop concerned is off or has no data) */
        function estimates() {
            const coarse = blocks.fa.estimateHz, fine = blocks.car.trace.get("frequency (Hz)").slice(-500);
            const phase = blocks.car.trace.get("phase (deg)"), error = blocks.car.trace.get("phase error (deg)").slice(-200), offset = blocks.tim.trace.get("sampling offset (samples)"), d = timingSlope();
            const sps = values["shp.sps"];
            return {
                hz: coarse === null && !fine.length ? null : (coarse ?? 0) + (fine.length ? mean(fine) : 0),
                deg: phase.length ? phase[phase.length - 1] : null,
                errorDeg: error.length ? Math.sqrt(mean(error.map(v => v * v))) : null,
                ppm: d === null ? null : (sps / (sps + d) - 1) * 1e6,
                samples: offset.length ? offset[offset.length - 1] : null,
            };
        }
        const axis = (t, name, length) => Float64Array.from({ length }, (_, i) => t.start(name) + i);
        /** a straight line of the given slope, placed through the newest quarter of the data (where the loop has settled) */
        function truthLine(x, y, slope) {
            const from = Math.floor(0.75 * y.length);
            let c = 0;
            for (let i = from; i < y.length; i++) c += y[i] - slope * x[i];
            c /= y.length - from;
            return { name: "actual slope", reference: true, x: [x[0], x[x.length - 1]], y: [c + slope * x[0], c + slope * x[x.length - 1]] };
        }
        const level = (x, v) => ({ name: "actual", reference: true, x: [x[0], x[x.length - 1]], y: [v, v] });
        /** running mean over the last `n` values */
        function smooth(y, n) {
            let s = 0;
            return Float64Array.from(y, (v, i) => { s += v - (i >= n ? y[i - n] : 0); return s / Math.min(i + 1, n); });
        }
        // each run's loop history starts when its own loop did, so the pinned run is not laid over these
        const lineView = (id, title, ylabel, series, more = {}) => ({ id, type: "line", title, xlabel: "symbols since the loop was switched on", ylabel,
            series: series.filter(s => showTruth || !s.reference), noPin: true, ...more });
        /** whether the views being made may show what the channel really does (an instructor's), not only the receiver's view */
        let showTruth = false;
        /** a title's note of the true value, for those who may see it */
        const actual = (text) => showTruth ? text : "";

        function timingViews() {
            const t = blocks.tim.trace, name = "sampling offset (samples)", y = t.get(name);
            if (y.length < 2) return [];
            const sps = values["shp.sps"], ppm = applied().ppm, x = axis(t, name, y.length);
            const omega = smooth(t.get("samples per symbol"), 500), est = Float64Array.from(omega, w => (sps / w - 1) * 1e6);
            const span = Math.max(150, 2 * Math.abs(ppm));
            return [
                lineView("timing offset", "Timing offset: where the loop samples", "samples", [{ name: "loop", x, y }, truthLine(x, y, sps / (1 + ppm * 1e-6) - sps)]),
                lineView("timing ppm", `Clock offset estimate${actual(` (actual ${ppm} ppm)`)}`, "ppm", [{ name: "loop, averaged", x, y: est }, level(x, ppm)], { yRange: [ppm - span, ppm + span] }),
            ];
        }
        function carrierViews() {
            const t = blocks.car.trace, y = t.get("phase (deg)");
            if (y.length < 2) return [];
            const x = axis(t, "phase (deg)", y.length), coarse = blocks.fa.estimateHz ?? 0, Rs = symbolRate(), hz = applied().hz;
            let turns = 0;
            const unwrapped = Float64Array.from(y, (v, i) => { if (i) turns -= Math.round((v - y[i - 1]) / 360); return v + 360 * turns; });
            const total = Float64Array.from(t.get("frequency (Hz)"), v => (v + coarse) / 1e3), error = t.get("phase error (deg)");
            return [
                lineView("carrier frequency", `Frequency offset estimate${actual(` (actual ${(hz / 1e3).toFixed(2)} kHz)`)}`, "kHz",
                    [{ name: coarse ? "acquisition + loop" : "loop", x, y: total }, level(x, hz / 1e3)]),
                lineView("carrier phase", "Phase correction, unwrapped (its slope is the frequency)", "degrees",
                    [{ name: "loop", x, y: unwrapped }, truthLine(x, unwrapped, 360 * (hz - coarse) / Rs)]),
                lineView("carrier error", "Phase error left at each decision", "degrees",
                    [{ name: "averaged", x, y: smooth(error, 100) }, { name: "each decision", x, y: error }], { yRange: [-50, 50] }),
            ];
        }
        function acquisitionViews() {
            const t = blocks.fa.trace, name = "estimate (Hz)", y = t.get(name);
            if (!y.length) return [];
            const hz = applied().hz / 1e3, x = axis(t, name, y.length), k = Float64Array.from(y, v => v / 1e3);
            const ends = [x[0], x[x.length - 1] + 1];
            return [{ id: "acquisition", type: "line", noPin: true, title: `Coarse frequency estimate (dot${actual(`; actual ${hz.toFixed(2)} kHz`)})`, xlabel: "estimate", ylabel: "kHz",
                series: showTruth ? [level(ends, hz)] : [], dots: { x, y: k }, dotSize: 5 }];
        }
        const SYNC_VIEWS = { tim: timingViews, car: carrierViews, fa: acquisitionViews };

        function paViews() {
            if (!has("pa")) return [];
            const input = txNode(), lag = blocks.pa.latencySamples, n = 2000;
            const a = block.Probe.amam(probes[input], probes.pa, n, lag), curve = blocks.pa.curve();
            const x = [], y = [];
            for (let dbm = PA_REF_DBM - 25; dbm <= PA_REF_DBM + 12; dbm += 0.5) {
                x.push(dbm); y.push(20 * Math.log10(curve(Math.sqrt(10 ** ((dbm - 30) / 10)))[0]) + 30);
            }
            return [
                { id: "amam", type: "line", title: "AM/AM: output against input power (dots: samples)", xlabel: "input (dBm)", ylabel: "output (dBm)",
                  series: [{ name: "curve", x, y }], dots: { x: a.pinDbm, y: a.poutDbm }, xRange: [PA_REF_DBM - 25, PA_REF_DBM + 12], yRange: [PA_REF_DBM - 25, PA_REF_DBM + 15] },
                { id: "ampm", type: "line", title: "AM/PM: added phase against input power", xlabel: "input (dBm)", ylabel: "degrees", series: [],
                  dots: { x: a.pinDbm, y: a.phaseDeg }, xRange: [PA_REF_DBM - 25, PA_REF_DBM + 12], yRange: [-60, 60] },
            ];
        }

        /** how far what reaches the channel is below the level the noise is set against, dB */
        const belowReference = () => has("pa") ? noiseRefDbm() - probes.pa.power().dbm : 0;
        const ebn0Db = () => values["chan.esn0Db"] - belowReference() - db(link.bitsPerSymbol * link.efficiency);

        function berViews() {
            const out = has("ber") ? bitViews("ber", "Errors (marked bits)").slice(0, 1) : [];
            const t = blocks.ber.trace.get("block error ratio");
            out.push({ id: "blocks", type: "line", title: "Error ratio of each frame", xlabel: "frame", ylabel: "BER", series: [{ x: Float64Array.from(t, (_, i) => i), y: t }] });
            const x = [], y = [];
            for (let e = 0; e <= 20; e += 0.25) { x.push(e); y.push(Math.log10(Math.max(dsp.metrics.theoryBer(String(values["link.modulation"]), e), 1e-12))); }
            const s = blocks.ber.stats, measured = s.errors && values["chan.noise"] ? { x: [ebn0Db()], y: [Math.log10(s.errors / s.bits)] } : undefined;
            out.push({ id: "theory", type: "line", title: "BER against Eb/N0 (line: uncoded theory, dot: this link)", xlabel: "Eb/N0 (dB)", ylabel: "log10 BER",
                series: [{ name: "uncoded theory", x, y }], dots: measured, dotSize: 5, xRange: [0, 20], yRange: [-7, 0] });
            return out;
        }

        // ------------------------------------------------------------ the whole link at a glance
        /**
         * The constellation of a waveform as a signal analyzer shows it: matched filter, the best sampling instant, then
         * the common gain and phase removed.
         */
        function analyzed(node, title) {
            const p = probes[node], sps = p.meta.sps, h = blocks.shp.taps();
            const x = p.latest(Math.min(p.count, 600 * sps + h.length)), n = x.size - h.length + 1;
            if (n < 20 * sps) return null;
            const y = new Float64Array(2 * n), energy = new Float64Array(sps);
            for (let k = 0; k < n; k++) {
                let re = 0, im = 0;
                for (let j = 0; j < h.length; j++) { re += h[j] * x.data[2 * (k + j)]; im += h[j] * x.data[2 * (k + j) + 1]; }
                y[2 * k] = re; y[2 * k + 1] = im;
                energy[k % sps] += re * re + im * im;
            }
            // the sampling phase where the points sit closest to the constellation (energy alone is flat for some shapes)
            const points = link.constellation.points;
            function fit(phase) {
                let i = [], q = [];
                for (let k = phase; k < n; k += sps) { i.push(y[2 * k]); q.push(y[2 * k + 1]); }
                const rms = Math.sqrt(i.reduce((a, v, k) => a + v * v + q[k] * q[k], 0) / i.length) || 1;
                i = i.map(v => v / rms); q = q.map(v => v / rms);
                let error = 0;
                // twice: decide, then take out the complex gain that best maps the decisions onto the samples
                for (let pass = 0; pass < 2; pass++) {
                    let gr = 0, gi = 0, d2 = 0;
                    error = 0;
                    for (let k = 0; k < i.length; k++) {
                        let best = Infinity, dr = 0, di = 0;
                        for (let c = 0; c < points.length; c += 2) {
                            const d = (i[k] - points[c]) ** 2 + (q[k] - points[c + 1]) ** 2;
                            if (d < best) { best = d; dr = points[c]; di = points[c + 1]; }
                        }
                        error += best; gr += i[k] * dr + q[k] * di; gi += q[k] * dr - i[k] * di; d2 += dr * dr + di * di;
                    }
                    gr /= d2; gi /= d2;
                    const g = gr * gr + gi * gi || 1;
                    for (let k = 0; k < i.length; k++) { const a = i[k], b = q[k]; i[k] = (a * gr + b * gi) / g; q[k] = (b * gr - a * gi) / g; }
                }
                return { i, q, error: error / i.length };
            }
            let best = null;
            for (let phase = 0; phase < sps; phase++) { const f = fit(phase); if (!best || f.error < best.error) best = f; }
            return scatterOf(best.i, best.q, title);
        }
        /** spectrum and constellation where the transmitter ends, the spectrum on the channel, and both at the receiver */
        function overview({ sees = STUDENT } = {}) {
            const out = [];
            const add = (id, column, view) => { if (view) out.push({ ...view, id, column }); };
            const spectrum = (node, title) => has(node) ? { ...spectrumView(node), title } : null;
            add("tx spectrum", "tx", spectrum("pa", "Output spectrum"));
            add("tx constellation", "tx", has("pa") ? analyzed("pa", "Output constellation (analyzer)") : null);
            add("channel spectrum", "channel", spectrum("filt", "Spectrum into the receiver"));
            add("rx spectrum", "rx", spectrum("mf", "Spectrum after the matched filter"));
            if (has("car")) {
                const x = probes.car.latest(Math.min(probes.car.count, 600)), i = new Float64Array(x.size), q = new Float64Array(x.size);
                for (let k = 0; k < x.size; k++) { i[k] = x.data[2 * k]; q[k] = x.data[2 * k + 1]; }
                add("rx constellation", "rx", scatterOf(i, q, "Constellation after carrier recovery"));
            }
            return out.filter(v => sees(`@link/plot/${v.id}`));
        }

        /** the plots for one stage that the viewer sees; each has an id, so a pinned run can be laid over the live one */
        function views(stageId, { sees = STUDENT, passband } = {}) {
            showTruth = sees(`${stageId}/truth/actual`);
            return stageViews(stageId, { passband }).filter(v => sees(`${stageId}/plot/${v.id}`));
        }
        function stageViews(stageId, opts) {
            const stage = stages.find(s => s.id === stageId);
            if (!stage) throw new Error(`no stage '${stageId}'`);
            const node = stage.node;
            if (stageId === "ber") return berViews().concat(teachingViews(stageId));
            // the reference shows what it does: where the signal leaves the transmitter, and where the receiver finds it
            if (stageId === "reference") {
                return [["pa", "transmitted spectrum", "Transmitted spectrum"], ["demod", "spectrum", "Spectrum at the receiver"]]
                    .filter(([n]) => has(n)).map(([n, id, title]) => ({ ...spectrumView(n), id, title }));
            }
            if (!has(node)) return [];
            const m = probes[node].meta;
            const out = m.domain === "bits" ? bitViews(node, stage.label)
                : m.domain === "soft" ? softViews(node, stage.label)
                : m.domain === "symbols" ? symbolViews(node, stage.label)
                : waveViews(node, stage.label, opts);
            if (stageId === "pa") out.splice(1, 0, ...paViews());
            if (node === "eq") out.push(...equalizerViews());
            if (node === "mod" || node === "demod") markIq(out[0], node);
            if (node === "dec") out.push(...modem.decoderViews(blocks.dec));
            if (stageId === "carrier") {
                const noise = modem.phaseSpectrum(blocks.car, symbolRate());
                if (noise) out.push(noise);
            }
            return out.concat(teachingViews(stageId), traceViews(node));
        }

        /** a steady phase can be compared with the setting (to within the constellation's symmetry); a turning one cannot */
        function phaseText(real, est) {
            const set = `${real.deg.toFixed(0)} /`;
            if (est.deg === null) return `${set} - deg`;
            if (real.hz) return `${set} turning`;
            const step = 360 / dsp.symmetry(link.constellation), near = est.deg + step * Math.round((real.deg - est.deg) / step);
            return `${set} ${near.toFixed(0)}° mod ${step}`;
        }

        const STATION_TEXT = { "gps-locked": "locked to GPS", holdover: "holdover (no GPS)", "free-running": "free-running", none: "off" };
        const UNIT_TEXT = { internal: "own oscillator", locked: "locked", holdover: "holdover", "free-running": "locked, source free-running",
            "no-reference": "NO REFERENCE", muted: "MUTED: no reference" };
        /** the state of the station source and of every unit that takes it, as [label, value, key] */
        function reference() {
            return [["10 MHz source", STATION_TEXT[station.status().state], "ref.source"],
                ...units().map(([id, label]) => [label, UNIT_TEXT[blocks[id].status().state], `ref.${id}`])];
        }

        /** the whole link's readings and set offsets that the viewer sees, as [label, value, group, item] */
        function stats({ sees = STUDENT } = {}) {
            const b = blocks.ber.stats, f = blocks.fs.stats, rate = blocks.src.params.bitRate;
            const Rs = symbolRate(), beta = values["shp.beta"], real = applied(), est = estimates();
            const against = (truth, got, unit, digits) => `${truth.toFixed(digits)} / ${got === null ? "-" : got.toFixed(digits)} ${unit}`;
            // large counts are shortened so that they fit beside the pinned run's
            const count = (n) => n < 1e4 ? String(n) : n < 1e6 ? `${(n / 1e3).toFixed(n < 1e5 ? 1 : 0)}k` : `${(n / 1e6).toFixed(2)}M`;
            const errors = [
                ["Bit errors", b.bits ? `${count(b.errors)} / ${count(b.bits)}` : "waiting", "bitErrors"],
                // no errors yet is not an error ratio of zero: 3 / bits is the 95 % upper bound
                ["BER", !b.bits ? "-" : b.errors ? (b.errors / b.bits).toExponential(2) : `< ${(3 / b.bits).toExponential(0)}`, "ber"],
                ["Bad frames", `${b.badBlocks} / ${b.blocks}`, "badFrames"],
                // without frame sync the demapper still holds its last value, which says nothing about now
                ["MER", blocks.fs.locked || !blocks.fs.params.enabled ? Number.isFinite(blocks.dem.merDb) ? `${blocks.dem.merDb.toFixed(1)} dB` : "-" : "-", "mer"],
                ["Frame sync", blocks.fs.params.enabled ? (blocks.fs.locked ? "locked" : "searching") : "off", "sync"],
                ["Lost bits", count(b.lost), "lost"],
                ["Sync losses", String(f.losses), "syncLosses"],
            ];
            if (values["link.code"] !== "none") errors.push(["Repairs", count(blocks.dec.stats.corrected), "repairs"]);
            if (values["link.crc"] || String(values["link.code"]).startsWith("rs")) errors.push(["Known bad", String(blocks.dec.stats.failed), "knownBad"]);
            const got = (v, unit, digits) => v === null ? "-" : `${v.toFixed(digits)} ${unit}`;
            const hz = est.hz === null ? null : est.hz / 1e3;
            // an offset the viewer may know both of reads "set / receiver"; otherwise whichever of the two is theirs
            const offset = (key, label, set, estimate, both) => {
                const reading = `@link/reading/${key}`, truth = `@link/truth/${key}`;
                if (sees(reading) && sees(truth)) return [label, both(), "Offsets: set / receiver", reading];
                if (sees(reading)) return [label, estimate, "Receiver estimates", reading];
                return sees(truth) ? [label, set, "Set offsets", truth] : null;
            };
            const estimated = [
                offset("frequency", "Frequency offset", got(real.hz / 1e3, "kHz", 1), got(hz, "kHz", 1), () => against(real.hz / 1e3, hz, "kHz", 1)),
                offset("phase", "Phase offset", got(real.deg, "deg", 0), got(est.deg, "deg", 0), () => phaseText(real, est)),
                offset("clock", "Clock offset", got(real.ppm, "ppm", 0), got(est.ppm, "ppm", 0), () => against(real.ppm, est.ppm, "ppm", 0)),
            ].filter(Boolean);
            const left = [
                ["Phase error left", est.errorDeg === null ? "-" : `${est.errorDeg.toFixed(1)} deg rms`, "phaseError"],
                ["Timing offset", est.samples === null ? "-" : `${est.samples.toFixed(1)} samples`, "timing"],
                ["Rotation fixed", `${f.rotationDeg.toFixed(0)} deg`, "rotation"],
            ];
            // the receiver's other rows share the offsets' heading only while every offset shown reads "set / receiver"
            const heading = estimated.length && estimated.every(r => r[2] === "Offsets: set / receiver") ? "Offsets: set / receiver" : "Receiver estimates";
            const facts = [
                ["Modem time", `${(1e3 * sent / rate).toFixed(3)} ms`, "time"],
                ["Eb/N0", values["chan.noise"] ? `${ebn0Db().toFixed(1)} dB` : "no noise", "ebn0"],
                ["Data rate", `${(rate / 1e6).toFixed(3)} Mbit/s`, "dataRate"],
                ["Symbol rate", `${(Rs / 1e6).toFixed(3)} Msym/s`, "symbolRate"],
                ["Bandwidth", ["rrc", "rc"].includes(values["shp.shape"]) ? `${(Rs * (1 + beta) / 1e6).toFixed(2)} MHz` : "not band limited", "bandwidth"],
                ["Overhead", `${(100 * (1 - link.efficiency)).toFixed(0)} %`, "overhead"],
            ];
            const rows = (group, list) => list.map(([label, value, key]) => [label, value, group, `@link/reading/${key}`]).filter(r => sees(r[3]));
            return [...rows("Errors", errors), ...estimated, ...rows(heading, left), ...rows("Link", facts), ...rows("Reference", reference())];
        }

        /** the level and rate of the signal that leaves each stage carrying one, as [label, value, item] */
        function stageReadings({ sees = STUDENT } = {}) {
            const seen = new Set(), out = [];
            for (const s of stages) {
                if (!has(s.node) || seen.has(s.node) || !probes[s.node].count) continue;
                seen.add(s.node);
                const m = probes[s.node].meta;
                if (m.domain !== "baseband" && m.domain !== "real-if") continue;
                const dbm = probes[s.node].power().dbm;
                out.push([s.label, `${Number.isFinite(dbm) ? dbm.toFixed(1) : "-"} dBm, ${short(m.Fs / 1e6)} MS/s`, `${s.id}/reading/power`]);
            }
            return out.filter((r) => sees(r[2]));
        }

        // ------------------------------------------------------------ what students see
        /** the true values of a stage that the viewer sees, as [label, value, item]; a stage's plots carry their own */
        function truths(stageId, { sees = STUDENT } = {}) {
            const stage = stages.find(s => s.id === stageId), out = [];
            if (stageId === "reference") out.push(["10 MHz error", `${short(station.status().ppm)} ppm`, "reference/truth/error"]);
            // "Modem output" shows the up-converter's signal: its error belongs to the up-converter's own stage
            else if (stage && stageId !== "txpath") {
                const b = [blocks[stage.node], blocks[stage.id]].find(x => x?.oscillatorError);
                if (b) {
                    const e = b.oscillatorError();
                    out.push(["Frequency error", e ? `${short(e.ppm)} ppm (${hertz(e.hz)})` : "-", `${stageId}/truth/frequency`]);
                }
            }
            return out.filter(r => sees(r[2]));
        }
        /** controls that matter for a stage in the current settings, and that the viewer sees */
        const controlsFor = (stageId, { sees = STUDENT } = {}) => [...controls.values()].filter(c => c.stage === stageId
            && sees(`${stageId}/setting/${c.id}`)
            && !(c.stage === "descrambler" && values["dsc.match"] && (c.id === "dsc.type" || c.id === "dsc.perFrame"))
            && !(c.stage === "mf" && values["mf.match"] && (c.id === "mf.shape" || c.id === "mf.beta"))
            && !(c.id.startsWith("if.") && !realIf()));
        /** the settings that switch a stage off, other than its own "enabled" */
        const SWITCHES = { scrambler: ["scr.type", "none"], encoder: ["link.code", "none"], pa: ["pa.model", "none"], interleaver: ["link.interleaveDepth", 1] };
        /** whether a stage is switched off, as far as the viewer may know: not if the setting that does it is hidden */
        function isOff(stageId, { sees = STUDENT } = {}) {
            const stage = stages.find(s => s.id === stageId), b = blocks[stage?.node];
            const known = (id) => sees(`${controls.get(id)?.stage ?? stageId}/setting/${id}`);
            if (b && b.params.enabled === false && known(`${stage.node}.enabled`)) return true;
            const [id, off] = SWITCHES[stageId] ?? [];
            return !!id && values[id] === off && known(id);
        }
        /** every item of a stage, or of the whole link ("@link"), for the instructor to choose from */
        function items(owner) {
            const out = new Map();
            const add = (item, label) => { if (!out.has(item)) out.set(item, { item, kind: item.split("/")[1], label }); };
            if (owner === "@link") {
                for (const v of overview({ sees: EVERYTHING })) add(`@link/plot/${v.id}`, v.title);
                for (const [label, , , item] of stats({ sees: EVERYTHING })) add(item, label);
                for (const key of OFFSETS) add(`@link/truth/${key}`, `Set ${key} offset`);
            } else {
                for (const c of controls.values()) if (c.stage === owner) add(`${owner}/setting/${c.id}`, c.label);
                for (const v of views(owner, { sees: EVERYTHING })) add(`${owner}/plot/${v.id}`, v.title);
                for (const [label, , item] of truths(owner, { sees: EVERYTHING })) add(item, label);
                if (SYNC_STAGES.includes(owner)) add(`${owner}/truth/actual`, "Actual values on the plots");
            }
            return [...out.values()];
        }

        /** whether one of a goal's conditions is met now; null if it cannot be told yet */
        function meets(c, goal, errorWindow) {
            if (steps < WARM_STEPS) return null;
            const searching = !blocks.fs.params.enabled || !blocks.fs.locked;
            if (c.kind === "errorRate") {
                if (relock !== null) return null;
                const met = errorWindow.judge(blocks.ber.stats, c.max, goal.minBits ?? 1);
                return met && !blocks.ber.inSync ? null : met;
            }
            if (c.kind === "sync") return !searching;
            if (c.kind === "metric") {
                const v = searching ? null : c.metric === "merDb" ? blocks.dem.merDb : estimates().errorDeg;
                return v === null || !Number.isFinite(v) ? null : c.op === ">" ? v > c.value : v < c.value;
            }
            if (c.kind === "setting") {
                const v = values[c.id];
                return (!c.in || c.in.includes(v)) && !(v < c.min) && !(v > c.max);
            }
            if (c.kind === "refLocked") return blocks[c.unit]?.status().state === "locked";
            if (c.kind === "segments") return has(c.node) ? spectrumView(c.node).segments.length === c.count : null;
            return false;
        }
        /** follows a goal as the link runs: {update(): {state, heldS}, reset()}; any change of a setting starts it again */
        function tracker(goal) {
            let seen, t;
            const fresh = () => {
                const errorWindow = new block.ErrorWindow();
                seen = changes; t = new block.GoalTracker(goal, (c, g) => meets(c, g, errorWindow));
            };
            fresh();
            return {
                reset: fresh,
                update: () => { if (seen !== changes) fresh(); return t.update(sent / bitRate()); },
            };
        }
        /** the modem time per second at which a goal's bits are in within about half a minute */
        const paceFor = (goal) => (goal?.minBits ?? 0) / bitRate() / 30;

        build();
        return {
            values, controls, set, run, advance, estimates, views, overview, stats, tracker, paceFor, reference,
            get ebn0Db() { return ebn0Db(); },
            locked: isLocked,
            /** locks or unlocks a stage or a control */
            setLock: (id, on) => { if (on) locked.add(id); else locked.delete(id); },
            get locks() { return [...locked]; },
            /** modem time simulated so far, and that of one full processing step, in seconds */
            get time() { return sent / bitRate(); }, get stepSeconds() { return chunk() / bitRate(); },
            get stages() { return stages; }, get graph() { return g; }, get link() { return link; },
            get blocks() { return blocks; }, get probes() { return probes; }, get steps() { return steps; },
            describe: (stageId) => {
                if (stageId === "reference") return { summary: "The station's 10 MHz source, normally disciplined by GPS. The modulator, up-converter, LNB and demodulator make their frequencies from it. A unit without it runs on its own oscillator or mutes." };
                const s = stages.find(x => x.id === stageId);
                return s && blocks[s.node] ? blocks[s.node].describe() : null;
            },
            controlsFor, truths, isOff, items, stageReadings,
        };
    }

    // ------------------------------------------------------------ lessons, from the content files
    const LESSONS = [];
    const isText = (v) => typeof v === "string" && v.length > 0;
    const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
    /** what a goal's condition needs besides its kind */
    const CONDITIONS = {
        errorRate: (c) => typeof c.max === "number", sync: () => true,
        metric: (c) => (c.metric === "merDb" || c.metric === "phaseErrorDeg") && (c.op === ">" || c.op === "<") && typeof c.value === "number",
        setting: (c) => controlList().has(c.id) && (c.in === undefined || Array.isArray(c.in))
            && [c.min, c.max].every((v) => v === undefined || typeof v === "number"),
        refLocked: (c) => ["mod", "buc", "lnb", "demod"].includes(c.unit), segments: (c) => isText(c.node) && typeof c.count === "number",
    };
    function lessonChecks(l) {
        const controls = controlList(), stages = new Set([...STAGES, ...IF_STAGES].map(([id]) => id));
        const known = (v) => v === undefined || (Array.isArray(v) && v.every((x) => stages.has(x) || controls.has(x)));
        const fits = ([id, v]) => {
            const c = controls.get(id);
            return !!c && typeof v === typeof c.default && (!c.options || c.options.includes(v));
        };
        const settings = (v) => v === undefined || v === null || (isObj(v) && Object.entries(v).every(fits));
        const goal = (g) => g === undefined || (isObj(g) && typeof g.holdS === "number" && Array.isArray(g.conditions) && g.conditions.length > 0
            && g.conditions.every((c) => isObj(c) && Object.keys(CONDITIONS).includes(c.kind) && CONDITIONS[c.kind](c)));
        const { isLevel } = root.rsl.block;
        /** an item a level can be given to */
        const item = (x) => {
            const [owner, kind, name, ...more] = x.split("/");
            // a stage in the chain, or the compare controls
            if (kind === undefined) return stages.has(x) || x === "compare";
            if (more.length || !name || !(stages.has(owner) || owner === "@link")) return false;
            if (kind === "setting") return controls.get(name)?.stage === owner;
            return kind === "plot" || kind === "reading";
        };
        return [
            ["level", l.level === undefined || isLevel(l.level), "has to be basic, advanced or expert"],
            ["detail", l.detail === undefined || isLevel(l.detail), "has to be basic, advanced or expert"],
            ["maxLevel", l.maxLevel === undefined || isLevel(l.maxLevel), "has to be basic, advanced or expert"],
            ["levels", l.levels === undefined || (isObj(l.levels) && Object.entries(l.levels).every(([k, v]) => item(k) && isLevel(v))), "takes items that exist, each with a level"],
            ["title", isText(l.title), "has to be text"], ["task", isText(l.task), "has to be text"],
            ["background", l.background === undefined || isText(l.background), "has to be text"],
            ["hints", l.hints === undefined || (Array.isArray(l.hints) && l.hints.every(isText)), "has to be a list of texts"],
            ["stage", l.stage === undefined || stages.has(l.stage), "has to be a stage"],
            ...["base", "live", "a"].map((f) => [f, settings(l[f]), "takes settings that exist, each with a value it allows"]),
            ["lock", known(l.lock), "takes stages and settings"], ["highlight", known(l.highlight), "takes stages and settings"],
            ["goal", goal(l.goal), `needs holdS and conditions of the kinds ${Object.keys(CONDITIONS).join(", ")}`],
        ];
    }
    /** adds the lessons of a content file; the whole file is checked before anything changes */
    function addContent(file, name = "content") {
        const fail = (what) => { throw new Error(`${name}: ${what}`); };
        if (!isObj(file)) fail("is not an object");
        for (const section of Object.keys(file)) if (section !== "lessons") fail(`${section} is not a section of this page (it takes lessons)`);
        const list = file.lessons ?? [];
        if (!Array.isArray(list)) fail("lessons has to be a list");
        const checked = list.map((l, i) => {
            if (!isObj(l) || !isText(l.id)) fail(`lessons[${i}].id has to be text`);
            const wrong = lessonChecks(l).find((c) => !c[1]);
            if (wrong) fail(`lessons[${l.id}].${wrong[0]} ${wrong[2]}`);
            // the ranges of the settings are the blocks' own: make the link as the lesson would
            for (const f of ["live", "a"]) {
                if (f === "a" && !l.a) continue;
                try { create({ ...l.base, ...l[f] }); }
                catch (e) { fail(`lessons[${l.id}].${f} ${e.message}`); }
            }
            return structuredClone(l);
        });
        for (const l of checked) {
            const i = LESSONS.findIndex((x) => x.id === l.id);
            if (i < 0) LESSONS.push(l); else LESSONS[i] = l;
        }
    }

    function lesson(id) {
        const l = LESSONS.find(x => x.id === id);
        if (!l) throw new Error(`no lesson '${id}'`);
        return { ...l, lock: l.lock ?? [], highlight: l.highlight ?? [], live: { ...l.base, ...l.live }, a: l.a ? { ...l.base, ...l.a } : null };
    }

    // ------------------------------------------------------------ the measured BER curve
    /**
     * Measures the bit error ratio of a set-up at a row of Eb/N0 values, one link at a time and a step at a time. A point
     * is finished after `errors` wrong bits or `bits` compared ones.
     */
    function sweep({ ebn0 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12], errors = 100, bits = 200000 } = {}) {
        let key = "", at = 0, points = [], run = null;
        /** `values`: the set-up; `offset`: its Es/N0 setting less the Eb/N0 that gives. A changed set-up starts again */
        const follow = (values, offset) => {
            // (the offset is partly measured, so it jitters)
            const now = JSON.stringify({ ...values, "chan.esn0Db": 0 });
            if (now === key && Math.abs(offset - at) < 0.3) return;
            key = now; at = offset; run = null;
            points = ebn0.map((e) => ({ ebn0: e, esn0: e + offset, errors: 0, bits: 0, done: false })).filter((p) => p.esn0 >= 0 && p.esn0 <= 60);
            points.values = { ...values };
        };
        /** takes one processing step of the point being measured; false once there is nothing left to do */
        const step = () => {
            const p = points.find((x) => !x.done);
            if (!p) return false;
            run ??= create({ ...points.values, "chan.esn0Db": p.esn0 });
            run.run(1);
            if (run.steps > 16) {
                ({ errors: p.errors, bits: p.bits } = run.blocks.ber.stats);
                // a point that never finds its frames is given up
                if (p.errors >= errors || p.bits >= bits || run.steps > 400) { p.done = true; run = null; }
            }
            return true;
        };
        return { follow, step, get points() { return points; } };
    }
    /** the points measured so far as dots on the view of BER against Eb/N0 */
    function withMeasured(views, points) {
        const found = points.filter((p) => p.errors > 0);
        return views.map((v) => v.id !== "theory" || !points.length ? v : {
            ...v, title: `BER against Eb/N0 (line: uncoded theory; dots: measured, ${points.filter((p) => p.done).length}/${points.length} done)`,
            dots: { x: [...found.map((p) => p.ebn0), ...(v.dots?.x ?? [])], y: [...found.map((p) => Math.log10(p.errors / p.bits)), ...(v.dots?.y ?? [])] },
            dotSize: 3.5, labels: v.dots ? [{ x: v.dots.x[0], y: v.dots.y[0], text: "this link" }] : [],
        });
    }

    // ------------------------------------------------------------ the engine: what the page runs, here or in a worker
    /**
     * The live run and the pinned one, behind methods that take and return only what can be posted to a worker. The page
     * keeps a model of its own, never run, for what depends on the settings alone.
     */
    function engine() {
        let model = null, pinned = null, held = null, tracker = null, goal = null, target = null;
        const curve = sweep();
        const WARM = 32;                                // steps run before the first picture, so the loops have settled
        const cold = () => [model, pinned].filter((m) => m && m.steps < WARM);

        /** everything the page shows of the running models */
        function frame(r) {
            const { see, privileged, context, stage, passband } = r;
            const allowed = (item) => root.rsl.block.sees(see, item, privileged);
            const viewer = { sees: (item) => allowed(item) && atLevel(item, context) }, all = { sees: () => true };
            const opts = { passband, sees: viewer.sees };
            const has = (m, id) => m?.stages.some((s) => s.id === id);
            const out = {
                overview: r.overview ? model.overview(viewer) : null, pinnedOverview: r.overview && pinned ? pinned.overview(viewer) : [],
                stats: model.stats(viewer), pinnedStats: pinned ? pinned.stats(viewer) : null,
                truths: model.truths(stage, viewer),
                views: mainViews(model.views(stage, opts), stage, context),
                pinnedViews: has(pinned, stage) ? pinned.views(stage, opts) : [],
                stages: {}, readings: null, items: null, goal: null,
            };
            // "nothing yet" is for a stage that has made no plots, not for one whose plots are hidden
            out.empty = !out.views.length && !model.views(stage, { passband, ...all }).length;
            for (const id of r.cards) {
                const view = model.views(id, opts)[0];
                out.stages[id] = [view, view && has(pinned, id) ? pinned.views(id, opts).find((v) => v.id === view.id) : undefined];
            }
            if (r.readings) {
                out.readings = {
                    stages: model.stageReadings(viewer),
                    truths: model.stages.flatMap((s) => model.truths(s.id, viewer).map(([label, value, item]) => [`${s.label}: ${label}`, value, item])),
                };
            }
            if (r.owners) out.items = Object.fromEntries(r.owners.map((owner) => [owner, model.items(owner)]));
            if (goal) out.goal = { ...tracker.update(), bits: model.blocks.ber.stats.bits };
            return out;
        }

        return {
            /** o: {live, lock, override, a: the second run's settings or null, goal} */
            load(o) {
                model = create(o.live, { lock: o.lock, override: o.override });
                target = o.a; pinned = o.a ? create(o.a) : null; held = null;
                goal = o.goal ?? null; tracker = goal ? model.tracker(goal) : null;
            },
            set: (id, v) => { model.set(id, v); },
            setLock: (id, on) => { model.setLock(id, on); },
            pin(values) { if (pinned && target) held = pinned; pinned = create(values); },
            unpin() { pinned = null; },
            /** a hidden target is held, so that showing it again needs no new settling */
            target(show) {
                if (show) { pinned = held ?? create(target); held = null; }
                else { held = pinned; pinned = null; }
            },
            /**
             * Runs both models for `seconds` of modem time, in slices, giving up after `budget` ms, and returns
             * {got: the modem time run, warming: [done, total] or null, frame: for `request`, once warm}.
             */
            tick(seconds, budget, request) {
                const t0 = performance.now(), spent = () => performance.now() - t0;
                while (cold().length && spent() < budget) cold()[0].run(1);
                if (cold().length) {
                    const both = [model, pinned].filter(Boolean);
                    return { got: 0, warming: [both.reduce((a, m) => a + Math.min(m.steps, WARM), 0), WARM * both.length], frame: null };
                }
                let got = 0;
                const slice = model.stepSeconds / 4;
                while (seconds - got > 1e-12 && spent() < budget) {
                    const t = Math.min(slice, seconds - got);
                    model.advance(t); pinned?.advance(t);
                    got += t;
                }
                const picture = request ? frame(request) : null;
                // at the bit errors, part of the budget goes to measuring the curve of this set-up
                if (picture && request.stage === "ber" && request.context.level !== "basic" && model.values["chan.noise"]) {
                    curve.follow(model.values, model.values["chan.esn0Db"] - model.ebn0Db);
                    const from = spent();
                    while (spent() - from < 0.3 * budget && curve.step()) if (!budget) break;
                    picture.views = withMeasured(picture.views, curve.points);
                }
                return { got, warming: null, frame: picture };
            },
        };
    }

    // ------------------------------------------------------------ settings as text, for a page address (rsl.ui reads and writes them)
    const ui = () => root.rsl.ui;
    const formatSettings = (values, base) => ui().formatSettings(values, base);
    const fitValue = (control, text) => ui().fitValue(control, text);
    /** reads "id:value,id:value" as [id, value] pairs, leaving out anything a control would not accept */
    const parseSettings = (text) => ui().parseSettings(text, controlList());
    /** reads "id,id": the ids of stages and, if `withControls`, of controls; unknown ones are left out */
    /** the items (and whole owners) in a lesson link's `hide` or `show`; anything else is left out */
    const parseItems = (text) => text.split(",").map(x => x.trim()).filter(x => /^(@?\w+)(\/(setting|reading|plot|truth)\/[\w@ .-]+)?$/.test(x));

    function parseIds(text, withControls = false) {
        const known = new Set([...STAGES, ...IF_STAGES].map(([id]) => id));
        if (withControls) for (const id of controlList().keys()) known.add(id);
        return ui().parseIds(text, known);
    }

    root.Modem = { engine, sweep, levelOf, atLevel, stageAtLevel, mainViews, create, lesson, addContent, LESSONS, valuesFor, formatSettings, parseSettings, parseIds, parseItems, fitValue };
})(typeof window !== "undefined" ? window : globalThis);
