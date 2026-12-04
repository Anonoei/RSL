// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The console: wires controls to a `Acu.Simulator` and redraws it. All behavior lives in the package. */
(function () {
    const { $ } = rsl.ui, P = { ...AcuPlots, timed: rsl.ui.timed };
    rsl.ui.header({ title: "RSL ACU", pick: { id: "lesson", label: "Lesson" }, layout: true, time: "simulated", run: `<span id="clock"></span>` });
    // Time: simulated seconds per real second (an older address called it `rate`); about 12 updates a second
    const pace = rsl.ui.pace({ times: [1, 2, 5, 10, 30], time: 1, rate: 12, legacy: (q) => (q.has("rate") ? Number(q.get("rate")) : null) });
    /** instructor mode (?instructor=1): locks are shown but not enforced and can be set, and the truth panels are shown */
    const INSTRUCTOR = new URLSearchParams(location.search).get("instructor") === "1";
    /** an instructor who is showing the ticks that set what students get, or looking at the page as a student does */
    let editing = false, preview = false;
    const marking = () => INSTRUCTOR && editing, privileged = () => INSTRUCTOR && !preview;
    /** the level switch (see packages/ui), and the page that the address asked for */
    let levels, askedTab;
    const expert = () => levels.level === "expert";
    const marked = () => ({ ...lesson, highlight: [...highlight] });
    const shows = (item, level = levels.level) => Acu.shows(marked(), level, item);
    const pages = () => Acu.STEPS.filter((id) => id === askedTab || Acu.pagesFor(marked(), levels.level).includes(id));
    let sim, falls = { key: "", rows: [], times: [] }, margins = { key: "", points: [] }, beaconLevels = [], tick = 0, logShown = "", picks = [], signalKeys = null;
    let page, lay, values, locks = new Set(), highlight = new Set(), tracker = null, lesson, scenario, ready = false;

    const num = (id) => Number($(id).value);
    const options = (el, list) => { el.innerHTML = list.map(([v, t]) => `<option value="${v}">${t}</option>`).join(""); };
    const sat = () => sim.satellites.find((s) => s.id === sim.acu.selected);
    /** the pages of the console: what each is called, and the panels that a lesson's marks on it speak for */
    const PAGES = {
        setup: { label: "Setup", panels: ["satellites", "footprint"] },
        antenna: { label: "Antenna", panels: ["satellites", "sky", "controller", "analyzer", "beacon", "beam"] },
        receive: { label: "Receive", panels: ["analyzer", "receiver"] },
        transmit: { label: "Transmit", panels: ["uplink", "analyzer"] },
    };
    /** page names that an older address may still ask for */
    const OLD_PAGES = { select: "antenna", point: "antenna" };
    /** the layout's widgets: [id, title, element, zone]. A panel of the lesson's has its id */
    const WIDGETS = [
        ["satellites", "Satellites", "#sats-card", "aside"], ["operations", "Operations", "#ops-card", "aside"],
        ["task", "Task", "#task", "aside"], ["log", "Messages", "#log-card", "aside"],
        ["sky", "Sky", '[data-panel="sky"]'], ["analyzer", "Spectrum analyzer", '[data-panel="analyzer"]'],
        ["controller", "Antenna position", '[data-panel="controller"]'], ["beacon", "Beacon receiver", '[data-panel="beacon"]'],
        ["beam", "Beam close-up", '[data-panel="beam"]'], ["receiver", "Receiver", "#receiver-card"],
        ["uplink", "Uplink", '[data-panel="uplink"]'], ["noc", "Network operations (NOC)", "#noc-card"],
        ["station", "Station", "#station-card"], ["summary", "Antenna", "#summary-card"], ["footprint", "Footprint", '[data-panel="footprint"]'],
    ];
    const EVERY_PAGE = ["operations", "task", "log"];
    /** the widgets of each page; expert has them all */
    const ON_PAGE = {
        setup: ["satellites", ...EVERY_PAGE, "station", "summary", "footprint"],
        antenna: ["satellites", ...EVERY_PAGE, "sky", "controller", "analyzer", "beacon", "beam"],
        receive: [...EVERY_PAGE, "analyzer", "receiver"],
        transmit: [...EVERY_PAGE, "uplink", "noc", "analyzer"],
        expert: WIDGETS.map(([id]) => id),
    };
    const ROUTINE_HELP = {
        acquire: "Search around the target for the beacon, then peak on it",
        stepTrack: "Peak azimuth and elevation by small moves, and mark the peak",
        polOptimize: "Turn the feed until the cross-polarized port is nulled",
        autoPeak: "Step-track, then optimize the polarization",
        programTrack: "Keep following the satellite's predicted position",
    };
    const { setHtml, keyValues: kv } = rsl.ui;
    const db = (v, unit = "dB") => (Number.isFinite(v) ? `${v.toFixed(1)} ${unit}` : "—");
    const mhz = (hz) => hz / 1e6;
    /** whether an element is on screen: on the present page and not switched away */
    const visible = (id) => $(id).getClientRects().length > 0;
    const lband = () => $("lband").checked;
    /** between RF and the frequency shown on the analyzer axis (C band inverts at L-band) */
    const shown = (rf) => (lband() ? Acu.toIf(sim.band, rf) : rf);
    const asRf = (f) => (lband() ? Acu.fromIf(sim.band, f) : f);

    function build() {
        const site = Acu.SITES.find((s) => s.name === values.site) ?? Acu.SITES[0];
        try {
            sim = Acu.create(values, { ops: lesson.ops });
        } catch (e) { if (!sim) throw e; sim.acu.say(e.message); return; }
        window.sim = sim;
        sim.acu.speed = $("speed").value;
        beaconLevels = [];
        falls.key = margins.key = "";
        logShown = "";
        if (tracker) tracker.reset();
        signalKeys = null;
        $("override").checked = false;
        sim.acu.say(`${sim.pkg.diameterM} m ${sim.pkg.optics} antenna at ${site.name}, ${sim.band.name} band; ${sim.satellites.length} of ${sim.sky.length} visible satellites carry it. Select one.`);
        satelliteList();
        select(Acu.firstSatellite(sim, lesson));
        carrierRows();
        showAssignment();
        fullBand();
        // a starting reference level that leaves room for carriers above the noise floor
        $("ref").value = Math.round((sim.figures().noiseDbmPerHz + 10 * Math.log10(num("rbw")) + 40) / 5) * 5;
        redrawAll();
    }

    /** a lesson that assigns a carrier says which one, for the sky of the moment, after its task */
    function showAssignment() {
        const c = lesson.goal?.conditions.find((c) => c.kind === "carrier"), a = c && Acu.assignment(sim, c);
        if (!a) return;
        const name = sim.satellites.find((s) => s.id === a.satId).name;
        $("goal").textContent = `${lesson.task} Assigned: ${name}, transponder ${a.tpId}, uplink ${mhz(a.freqHz).toFixed(3)} MHz, ` +
            `${a.symbolRate / 1e6} Msym/s, ${a.powerW} W.`;
    }

    /** swap the dish, leaving the antenna, the satellite and the analyzer where they are, to compare sizes */
    function changeAntenna() {
        const transponderId = $("tp").value;
        sim = sim.withAntenna(Number(values.dish));
        window.sim = sim;
        beaconLevels = [];
        signalKeys = null;
        if (tracker) tracker.reset();
        $("tp").value = transponderId;
        sample();
        carrierRows();
        redrawAll();
    }

    function satelliteList() {
        $("sats").innerHTML = `<table><tr><th>Name</th><th>Pol</th><th>Slot</th><th>Az</th><th>El</th></tr>${sim.satellites.map((s) => {
            const l = Acu.lookAt(sim.site, s, sim.timeS), lon = Acu.wrap180(s.lonDeg);
            return `<tr data-id="${s.id}"><td>${s.name}${s.inclinationDeg > 0.1 ? ` <span class="warn">incl ${s.inclinationDeg.toFixed(1)}°</span>` : ""}</td><td>${s.polarization === "circular" ? "circ" : "lin"}</td>` +
                `<td>${Math.abs(lon).toFixed(0)}°${lon < 0 ? "W" : "E"}</td><td>${l.azimuthDeg.toFixed(1)}</td><td>${l.elevationDeg.toFixed(1)}</td></tr>`;
        }).join("")}</table>`;
        for (const tr of $("sats").querySelectorAll("tr[data-id]")) tr.onclick = () => { if (!frozen("satellites")) select(tr.dataset.id); };
    }

    function select(id) {
        sim.acu.selected = id;
        if (tracker) tracker.reset();
        sim.touch();
        beaconLevels = [];
        for (const tr of $("sats").querySelectorAll("tr[data-id]")) tr.classList.toggle("selected", tr.dataset.id === id);
        $("satname").textContent = sat().name;
        transponderList();
        // the default carrier follows the selected satellite
        carrierRows();
        sample();
        redrawAll();
        saveAddress();
    }

    function transponderList() {
        const s = sat();
        $("rxpol").value = sim.acu.rxPol;
        // with a mismatched feed both of the satellite's polarizations arrive, so list them all
        const matched = s.transponders.filter((t) => t.pol === sim.acu.rxPol);
        options($("tp"), (matched.length ? matched : s.transponders).map((t) =>
            [t.id, `${t.id}  ${mhz(t.downlinkHz).toFixed(0)} MHz / ${mhz(t.bandwidthHz).toFixed(0)}`]));
    }
    const transponder = () => sat().transponders.find((t) => t.id === $("tp").value);

    function drawMap() {
        if (!visible("map")) return;
        const s = sat();
        const contours = [1, 3, 6, 10].map((d) => ({ label: `${(s.beam.peakEirpDbw - d).toFixed(0)}`, points: Acu.beamContour(s.beam, s.lonDeg, d) }));
        P.map($("map"), contours, sim.site, `${s.name} EIRP dBW`);
    }

    function view(center, span, rbw) {
        $("center").value = mhz(shown(center)).toFixed(3);
        $("span").value = span; $("rbw").value = rbw;
    }
    function fullBand() { const [lo, hi] = sim.band.downlinkHz; view((lo + hi) / 2, 520e6, 1e6); }

    function autoLevel() {
        const t = trace();
        $("ref").value = Math.ceil((Math.max(...t.dbm) + num("perdiv")) / 5) * 5;
    }
    const trace = () => sim.analyzer({ port: $("port").value, centerHz: asRf(num("center") * 1e6), spanHz: num("span"), points: 801,
        rbwHz: num("rbw"), averages: num("avg") });

    /** one reading of the beacon receiver: taken as time passes, not each time the console is drawn */
    function sample() {
        const b = sim.acu.beacon(sim.acu.selected);
        beaconLevels.push(sim.noisy(sim.power(b.port, b.freqHz, 10e3), 10e3, 0.1));
        if (beaconLevels.length > 600) beaconLevels.shift();
    }

    const draw = P.timed("draw", drawNow);
    /** everything, after something changed other than time: a setting, the size of a plot or the page */
    function redrawAll() { draw(); drawMap(); drawLink(); drawUplink(); drawSummary(); }

    function drawNow() {
        const acu = sim.acu, enc = sim.pedestal.encoders(), s = sat();
        const target = acu.target(s.id);
        for (const [a, digits] of [["az", 3], ["el", 3], ["pol", 2]]) {
            const actual = a === "az" ? ((enc.az % 360) + 360) % 360 : enc[a];
            const preset = !(a === "pol" && Acu.isCircular(acu.rxPol));
            const aim = a === "az" ? ((target.az % 360) + 360) % 360 : target[a];
            const togo = target[a] - enc[a], limit = sim.pedestal[a].atLimit;
            $(a).textContent = `${actual.toFixed(digits)}°`;
            $(a).className = limit ? "bad" : "";
            $("t" + a).textContent = preset ? `${aim.toFixed(digits)}°` : "any";
            $("d" + a).textContent = preset ? `${togo >= 0 ? "+" : ""}${togo.toFixed(digits)}` : "—";
            $("d" + a).className = "delta " + (preset && Math.abs(togo) < 0.05 ? "good" : "");
            $("g" + a).placeholder = actual.toFixed(2);
        }
        $("mode").textContent = acu.mode;
        $("minipos").textContent = `Az ${$("az").textContent}  El ${$("el").textContent}  Pol ${$("pol").textContent}`;
        $("minimode").textContent = acu.mode;
        // the newest message beside the controls, where a refused command is noticed
        const last = acu.log.at(-1);
        $("lastmsg").textContent = $("lastmsg").title = last?.text ?? "";
        for (const b of $("routines").children) b.classList.toggle("on", Acu.ROUTINES[b.dataset.routine].label === acu.mode);
        $("clock").textContent = `t = ${Math.floor(sim.timeS / 60)}:${String(Math.floor(sim.timeS % 60)).padStart(2, "0")}`;
        if (tracker) { const g = tracker.update(sim.timeS); rsl.ui.showSolved(g.state, `held ${Math.floor(g.heldS)} of ${lesson.goal.holdS} s`); }
        drawTxState();
        drawOps();

        if (visible("strip")) P.strip($("strip"), beaconLevels, acu.expectedBeaconDbm(s.id));
        if (visible("spectrum")) drawSpectrum();
        if (visible("belt")) drawBelt();
        if (visible("sky")) drawCloseUp();

        const text = sim.acu.log.map((l) => `${l.timeS.toFixed(0).padStart(6)}  ${l.text}`).join("\n");
        // a log that was out of sight is brought to its end when it is seen again
        const shownLog = visible("log"), key = `${shownLog}${text}`;
        if (key !== logShown) { logShown = key; $("log").textContent = text; $("log").scrollTop = $("log").scrollHeight; }
    }

    function drawSpectrum() {
        const acu = sim.acu, s = sat();
        const t = trace();
        const marks = s.transponders.filter((x) => x.pol === ($("port").value === "X" ? acu.rxPol : Acu.otherPol(acu.rxPol))).map((x) => {
            const ends = [shown(x.downlinkHz - x.bandwidthHz / 2), shown(x.downlinkHz + x.bandwidthHz / 2)].sort((p, q) => p - q);
            return { lo: ends[0], hi: ends[1], label: x.id.split("-")[1] };
        });
        let freq = Array.from(t.freq, shown), dbm = Array.from(t.dbm);
        if (freq[0] > freq[freq.length - 1]) { freq.reverse(); dbm.reverse(); }
        const title = `Port ${$("port").value}   RBW ${num("rbw") >= 1e6 ? num("rbw") / 1e6 + " MHz" : num("rbw") / 1e3 + " kHz"}`;
        if ($("display").value === "waterfall") return drawWaterfall(freq, dbm, title);
        const ref = num("ref"), perDiv = num("perdiv");
        rsl.ui.showView($("spectrum"), { type: "spectrum", title, segments: [{ freq, dbmPerHz: dbm }], outlines: marks, ylabel: "dBm/RBW",
            yRange: [ref - 10 * perDiv, ref], ystep: perDiv, base: num("span") >= 5e6 ? 0 : Math.round(num("center")) * 1e6 });
    }

    /** the analyzer's sweeps stacked in time; a changed setting starts again */
    function drawWaterfall(freq, dbm, title) {
        const key = `${title}|${freq[0]}|${freq.at(-1)}`;
        if (key !== falls.key) falls = { key, rows: [], times: [] };
        // one row per moment: a redraw for another reason replaces the newest
        if (falls.times.at(-1) === sim.timeS) { falls.rows.pop(); falls.times.pop(); }
        falls.rows.push(dbm); falls.times.push(sim.timeS);
        if (falls.rows.length > 150) { falls.rows.shift(); falls.times.shift(); }
        rsl.ui.showView($("spectrum"), { type: "waterfall", title: `${title}   waterfall`, level: "dBm/RBW", freq, cols: freq.length,
            rows: falls.rows.length, values: falls.rows.flat(), spanS: Math.max(1, sim.timeS - falls.times[0]) });
    }

    /** the selected signal's margin, noted as time passes */
    function sampleMargin() {
        const t = transponder(), on = signalList(sim.signals(t.id)), margin = on ? sim.marginDb(on) : null;
        const key = `${sim.acu.selected}|${t.id}|${$("signal").value}`;
        if (key !== margins.key) margins = { key, points: [] };
        margins.points.push({ t: sim.timeS, db: margin });
        if (margins.points.length > 600) margins.points.shift();
    }

    function drawMargin() {
        const had = margins.points.filter((p) => p.db !== null);
        if (had.length < 2) return P.constellation($("constellation"), null, "no modulated carrier yet");
        // far below need is simply lost: the scale stays with the fades
        const x = had.map((p) => p.t - sim.timeS), y = had.map((p) => Math.max(-10, p.db)), first = Math.min(x[0], -10);
        const locked = Math.round(100 * y.filter((v) => v >= 0).length / y.length);
        rsl.ui.showView($("constellation"), { type: "line", title: `Margin: locked ${locked} % of the time`, xlabel: "seconds ago", ylabel: "dB above need",
            xRange: [first, 0], yRange: [Math.min(-3, ...y) - 1, Math.max(3, ...y) + 4],
            series: [{ x, y, name: "margin" }, { x: [first, 0], y: [0, 0], name: "needed", reference: true }] });
    }

    function drawCloseUp() {
        const acu = sim.acu, enc = sim.pedestal.encoders(), s = sat(), b = acu.beacon(s.id);
        // close-up: ephemeris positions against the encoders (operator's knowledge); truth only for the instructor
        const rel = (az, el, baz, bel) => ({ x: Acu.wrap180(az - baz) * Math.cos(el * Math.PI / 180), y: el - bel });
        const points = sim.satellites.map((x) => {
            const g = acu.target(x.id);
            return { ...rel(g.az, g.el, enc.az, enc.el), label: x.name, kind: x.id === s.id ? "selected" : "other" };
        });
        $("pattern").hidden = !privileged();
        if (privileged()) {
            const truth = sim.truth();
            for (const x of truth.satellites) points.push({ x: x.rightDeg, y: x.upDeg, kind: "truth" });
            const me = truth.satellites.find((x) => x.id === s.id), hp = acu.beamwidthDeg(s.id);
            drawPattern(me.offAxisDeg, hp, b.freqHz);
            const e = truth.errors;
            kv($("truth"), [["True off-axis angle", `${me.offAxisDeg.toFixed(3)}° (${(me.offAxisDeg / hp).toFixed(2)} beamwidths)`],
                ["Polarization error", Number.isFinite(me.polErrorDeg) ? `${me.polErrorDeg.toFixed(2)}°` : "n/a (circular)"],
                ["Heading / elevation error", `${e.headingDeg.toFixed(2)}° / ${e.elevationDeg.toFixed(2)}°`],
                ["Base tilt N / E", `${e.tiltNorthDeg.toFixed(2)}° / ${e.tiltEastDeg.toFixed(2)}°`],
                ["Pol zero error", `${e.polDeg.toFixed(1)}°`]]);
        } else kv($("truth"), [["Orange: selected target (ephemeris)", ""], ["Circle: half-power beam", `${acu.beamwidthDeg(s.id).toFixed(2)}°`]]);
        P.sky($("sky"), points, { half: num("zoom"), beamwidth: acu.beamwidthDeg(s.id) });
    }

    let patternKey = "", cut = null;
    function drawPattern(offAxis, hp, freq) {
        const key = `${sim.pkg.diameterM}|${sim.band.name}|${hp.toFixed(3)}`;
        if (key !== patternKey) {
            patternKey = key;
            const refl = Acu.reflectorOf(sim.pkg), u = (a) => Math.PI * refl.diameterM * freq / 299792458 * Math.sin(a * Math.PI / 180);
            const angles = Array.from({ length: 601 }, (_, i) => (i - 300) / 300 * 6 * hp);
            cut = [angles, angles.map((a) => 20 * Math.log10(Math.abs(Acu.aperturePattern(u(a), refl.edgeTaperDb, refl.blockageRatio || 0)) + 1e-4))];
        }
        P.pattern($("pattern"), cut[0], cut[1], Math.min(offAxis, 6 * hp));
    }

    /** the geostationary arc seen from a site; it never moves, so it is computed once per site */
    const belts = new WeakMap();
    function beltOf(site) {
        let b = belts.get(site);
        if (!b) {
            const view = Acu.visibleBelt(site), arc = [];
            for (let d = -100; d <= 100; d += 0.5) {
                const l = Acu.lookAt(site, { lonDeg: site.lonDeg + d, inclinationDeg: 0, phaseDeg: 0, keepingDeg: 0 }, 0);
                arc.push({ x: Acu.wrap180(l.azimuthDeg - view.meridianDeg), y: l.elevationDeg });
            }
            arc.sort((p, q) => p.x - q.x);
            belts.set(site, b = { view, arc });
        }
        return b;
    }

    function drawBelt() {
        const s = sat(), enc = sim.pedestal.encoders();
        const { view, arc } = beltOf(sim.site), travel = sim.pkg.az;
        const at = (az, el) => ({ x: Acu.wrap180(az - view.meridianDeg), y: el });
        const look = (o) => Acu.lookAt(sim.site, o, sim.timeS);
        const mine = new Set(sim.satellites.map((x) => x.id));
        const sats = sim.sky.map((o) => {
            const l = look(o);
            return { ...at(l.azimuthDeg, l.elevationDeg), id: o.id, label: o.name, kind: o.id === s.id ? "selected" : mine.has(o.id) ? "other" : "dim" };
        });
        // measured from the middle of the travel, so a reading at a limit stays on its own side
        const middle = (travel.minDeg + travel.maxDeg) / 2, limit = (travel.maxDeg - travel.minDeg) / 2;
        const antenna = { x: enc.az - middle, y: enc.el, pol: enc.pol, az: ((enc.az % 360) + 360) % 360, el: enc.el };
        const truth = privileged() ? sim.truth().pointing : null;
        picks = P.belt($("belt"), { half: limit + 4, meridian: view.meridianDeg, limit, belt: arc, sats, antenna, truth: truth && at(truth.az, truth.el) });
    }

    function signalList(signals) {
        const keys = signals.map((c) => (c.kind === "uplink" ? `tx${c.uplink}` : c.carrierId));
        const joined = [...keys].sort().join();
        if (joined !== signalKeys) {
            signalKeys = joined;
            const chosen = $("signal").value;
            const list = signals.map((c, i) => [keys[i], c.kind === "uplink" ? `your carrier ${c.uplink + 1}` : `${c.carrierId}  ${mhz(c.freqHz).toFixed(2)} MHz`])
                .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
            options($("signal"), [["", "strongest"], ...list]);
            if (keys.includes(chosen)) $("signal").value = chosen;
        }
        const i = keys.indexOf($("signal").value);
        return signals[i < 0 ? 0 : i];
    }

    function drawLink() {
        const t = transponder();
        $("tpinfo").textContent = `uplink ${mhz(t.uplinkHz).toFixed(1)} MHz ${t.uplinkPol}, ${t.carriers.length} carriers, gain step ${t.padDb} dB`;
        if (!visible("constellation") && !visible("readouts")) return;
        if ($("rxview").value === "margin") drawMargin();
        const f = sim.figures(t.downlinkHz);
        const on = signalList(sim.signals(t.id));
        const station = [["Station"], ["G/T", db(f.gOverTDbK, "dB/K")], ["System noise temperature", `${f.systemTempK.toFixed(0)} K`],
            ["Noise floor", db(f.noiseDbmPerHz, "dBm/Hz")]];
        const rows = [];
        if (on) {
            const q = sim.carrierQuality(on), d = sim.demodulate(on);
            const STATE = { locked: ["Locked, quasi error free", "good"], errors: ["Locked, decoder failing", "warn"], unlocked: ["No lock", "bad"] };
            if ($("rxview").value !== "margin") P.constellation($("constellation"), d, d ? `${d.modcod.name}: ${STATE[d.state][0]}` : "unmodulated carrier");
            if (d) rows.push(["Demodulator"], ["State", STATE[d.state][0], STATE[d.state][1]], [`Margin (needs ${d.modcod.esn0Db} dB)`, db(d.marginDb), STATE[d.state][1]],
                ["Error ratio before decoding", d.ber < 1e-12 ? "< 1e-12" : d.ber.toExponential(1)]);
            rows.push(["Carrier budget"], ["Carrier level", db(q.carrierDbm, "dBm")], ["C/N0", db(q.cn0DbHz, "dBHz")], ["C/(N+I), Es/(N0+I0)", db(q.cnTotalDb)],
                ["Downlink thermal C/N", db(q.cnDownDb)], ["Relayed uplink C/N", db(q.cnUpDb)], ["C/IM", db(q.cimDb)], ["C/XPI", db(q.cxpiDb)],
                ["C/ASI", db(q.casiDb)], ["C/I co-channel", db(q.cciDb)], ["Transponder pedestal rise", db(q.pedestalDb)]);
        } else {
            if ($("rxview").value !== "margin") P.constellation($("constellation"), null, "no carrier on air");
            const r = sim.received(), relay = r.components.find((c) => c.tpId === t.id && c.kind === "relay");
            rows.push(["No carrier on air"], ["Transponder pedestal rise", db(relay ? 10 * Math.log10(1 + relay.x / r.noise) : 0)]);
        }
        // basic keeps to the demodulator
        const budget = rows.findIndex((r) => r[0] === "Carrier budget");
        kv($("readouts"), levels.level === "basic" ? (budget < 0 ? rows : rows.slice(0, budget)) : [...rows, ...station]);
    }

    const downlinkMhz = (c) => mhz(c.freqHz - sim.band.translationHz).toFixed(2);
    function carrierRows() {
        const list = sim.uplink.carriers, refocus = rsl.ui.keepFocus($("carriers"));
        const attrs = (i, key, off) => `id="car-${i}-${key}" data-key="${key}"${off ? " disabled" : ""}`;
        const select_ = (i, key, values, value, off) => `<select ${attrs(i, key, off)}>${values.map(([v, t]) => `<option value="${v}"${v === value ? " selected" : ""}>${t}</option>`).join("")}</select>`;
        const number = (i, key, value, step, { cls = "", max, off } = {}) => `<input type="number" class="${cls}" ${attrs(i, key, off)} step="${step}" min="0"${max === undefined ? "" : ` max="${max}"`} value="${value}">`;
        $("carriers").innerHTML = `<tr><th></th><th>On</th><th>Uplink MHz</th><th>Downlink MHz</th><th>Mode</th><th>Modcod</th><th>Msym/s</th><th>Watts (≤ ${sim.pkg.bucMaxW})</th><th></th></tr>` + list.map((c, i) =>
            `<tr data-i="${i}"><td>${i + 1}</td><td><input type="checkbox" ${attrs(i, "on")}${c.on ? " checked" : ""}></td>` +
            `<td>${number(i, "freqHz", mhz(c.freqHz).toFixed(3), 0.001)}</td><td>${downlinkMhz(c)}</td><td>${select_(i, "mode", [["cw", "CW"], ["carrier", "Carrier"]], c.mode)}</td>` +
            `<td>${select_(i, "modcod", Acu.MODCODS.map((m) => [m.name, m.name]), c.modcod, c.mode === "cw")}</td>` +
            `<td>${number(i, "symbolRate", c.symbolRate / 1e6, 0.1, { cls: "short", off: c.mode === "cw" })}</td>` +
            `<td>${number(i, "powerW", c.powerW, 0.5, { cls: "short", max: sim.pkg.bucMaxW })}</td><td><button id="car-${i}-slot" data-act="slot" title="Move to the widest clear slot of the selected transponder">Clear slot</button> ` +
            `${list.length > 1 ? `<button id="car-${i}-remove" data-act="remove" title="Remove this carrier">×</button>` : ""}</td></tr>`).join("");
        $("addcarrier").disabled = list.length >= Acu.MAX_CARRIERS;
        if (ready) applyLocks();
        refocus();
        const changed = () => { sim.touch(); carrierRows(); redrawAll(); };
        for (const row of $("carriers").querySelectorAll("tr[data-i]")) {
            const i = Number(row.dataset.i), c = list[i];
            for (const el of row.querySelectorAll("[data-key]")) el.onchange = () => {
                const k = el.dataset.key, v = Number(el.value);
                sim.setCarrier(i, { [k]: k === "on" ? el.checked : k === "mode" || k === "modcod" ? el.value
                    : k === "freqHz" ? v * 1e6 : k === "symbolRate" ? Math.min(30e6, Math.max(1e4, v * 1e6))
                        : Math.min(sim.pkg.bucMaxW, Math.max(0, v)) });
                // once the focus has moved on (a change is reported before Tab leaves the field)
                setTimeout(changed);
            };
            for (const b of row.querySelectorAll("[data-act]")) b.onclick = () => {
                if (b.dataset.act === "remove") list.splice(i, 1);
                else placeInSlot(c);
                changed();
            };
        }
    }

    function placeInSlot(carrier) {
        const t = transponder(), slot = Acu.clearSlot(t, sim.uplink.carriers.filter((c) => c !== carrier && c.on));
        if (slot.widthHz < Acu.txBandwidthHz(carrier)) {
            sim.acu.say(`${t.id} has no clear slot wide enough; pick another transponder`);
            return;
        }
        sim.setCarrier(sim.uplink.carriers.indexOf(carrier), { freqHz: slot.freqHz });
        sim.acu.say(`uplink set to a ${(slot.widthHz / 1e6).toFixed(2)} MHz clear slot in ${t.id}`);
    }

    /** the operations card: who is logged in, the mode, the alarms and what can be done about them */
    function drawOps() {
        const o = sim.ops, who = o.accessRequired ? (o.level === "none" ? "logged out" : o.level) : "no login needed";
        setHtml($("opslevel"), `<span class="${o.level === "none" ? "bad" : ""}">${who}</span>`);
        $("login-row").hidden = !o.accessRequired;
        $("login").disabled = o.lockedOut;
        if ($("opsmode").options.length !== Acu.MODES.length) for (const m of Acu.MODES) $("opsmode").add(new Option(m, m));
        if (document.activeElement !== $("opsmode")) $("opsmode").value = o.mode;
        const alarms = o.alarms();
        setHtml($("alarms"), alarms.length ? alarms.map((a) => `<div class="${a.severity === "alarm" ? "bad" : "warn"}${a.acked ? " acked" : ""}">${a.severity === "alarm" ? "ALARM" : "warning"}: ${a.text}`
            + (a.acked ? " (acknowledged)" : ` <button data-ack="${a.id}">Ack</button>`) + "</div>").join("") : `<div class="good">No alarms</div>`);
        const buttons = [];
        for (const a of Acu.AXES) if (o.faulted(a + "-drive")) buttons.push(`<button data-remedy="drive:${a}">Reset ${a} drive</button>`);
        if (o.faulted("tx-interlock")) buttons.push(`<button data-remedy="interlock">Reset TX interlock</button>`);
        if (o.faulted("beacon-receiver") && !o.restarting) buttons.push(`<button data-remedy="beacon">Restart beacon receiver</button>`);
        setHtml($("remedies"), buttons.join(""));
        $("faultbar").hidden = !privileged();
    }
    function opsControls() {
        const o = () => sim.ops;
        $("login").onclick = () => { o().login($("code").value); $("code").value = ""; redrawAll(); };
        $("code").onkeydown = (e) => { if (e.key === "Enter") $("login").click(); };
        $("logout").onclick = () => { o().logout(); redrawAll(); };
        $("opsmode").onchange = () => { o().setMode($("opsmode").value); redrawAll(); };
        $("selftest").onclick = () => {
            const lines = o().selfTest();
            setHtml($("testout"), lines.map((l) => `<div class="${l.ok ? "good" : "bad"}">${l.name}: ${l.detail}</div>`).join(""));
            redrawAll();
        };
        $("alarms").onclick = (e) => { const id = e.target.dataset?.ack; if (id) { o().ack(id); redrawAll(); } };
        $("remedies").onclick = (e) => {
            const r = e.target.dataset?.remedy;
            if (!r) return;
            if (r.startsWith("drive:")) o().resetDrive(r.slice(6)); else if (r === "interlock") o().resetInterlock(); else if (r === "beacon") o().restartBeaconReceiver();
            redrawAll();
        };
        for (const k of Object.keys(Acu.FAULTS)) $("faultpick").add(new Option(Acu.FAULTS[k].label, k));
        $("faultadd").onclick = () => { o().inject($("faultpick").value); redrawAll(); };
        $("faultclear").onclick = () => { o().clearAll(); redrawAll(); };
    }

    /** the transmitter's state, in sight at every step */
    function drawTxState() {
        const u = sim.uplink;
        $("tx").classList.toggle("on", u.on);
        $("tx").textContent = u.on ? "Transmitting: stop" : "Transmit";
        $("tx").disabled = !!sim.alarm || frozen("uplink");
        $("txreset").hidden = !sim.alarm;
        $("txreset").disabled = frozen("uplink");
        const seen = u.carriers.filter((c) => c.on).map(downlinkMhz).join(", ") || "none";
        setHtml($("txstate"), sim.alarm ? `<span class="bad">TX INHIBITED: ${sim.alarm}</span>` : !u.on ? `<span>TX off (${sim.pkg.bucMaxW} W)</span>`
            : sim.muteReason ? `<span class="bad">TX MUTED: ${sim.muteReason}</span>` : `<span class="warn">TX RADIATING, downlink ${seen} MHz</span>`);
    }

    function drawUplink() {
        if (!visible("noc")) return;
        const noc = sim.noc();
        if (!noc) { setHtml($("noc"), `<span>Nothing to report while no carrier is radiated.</span>`); return; }
        const L = Acu.NOC_LIMITS, tx = noc.transmitter;
        const grade = (ok) => (ok ? "good" : "bad");
        const rows = [["Transmitter"], ["Output", `${tx.outputW.toFixed(2)} W (compressed ${tx.compressionDb.toFixed(2)} dB)`],
            [`Intermodulation (≤ ${L.spuriousDbc})`, db(tx.imDbc, "dBc"), grade(!(tx.imDbc > L.spuriousDbc))]];
        for (const c of noc.carriers) {
            rows.push([`Carrier ${c.index + 1}`], ["Transponder", c.transponder ? c.transponder.id : "none", c.transponder ? "" : "bad"],
                [`Cross-pol isolation (≥ ${noc.xpdLimitDb})`, db(c.xpdDb), grade(c.xpdDb >= noc.xpdLimitDb)],
                [`Input back-off (≥ ${L.minIboDb})`, db(c.iboDb), grade(c.iboDb >= L.minIboDb)], ["Output below saturation", db(-c.outDb)]);
        }
        if (noc.neighbors.length) rows.push(["Neighbors"]);
        for (const n of noc.neighbors.slice(0, 4)) rows.push([`Interference C/I at ${n.name}`, db(n.ciDb), grade(n.ciDb >= L.neighborCiDb)]);
        rows.push(["Verdict"], ["Result", noc.violations.length ? `${noc.violations.length} violation(s)` : "clean", grade(!noc.violations.length)]);
        kv($("noc"), rows);
    }

    /** the station as it stands, beside its settings */
    function drawSummary() {
        if (!visible("summary")) return;
        const f = sim.figures(), travel = sim.pkg.az;
        kv($("summary"), [["Dish", `${sim.pkg.diameterM} m ${sim.pkg.optics}`], [`Beamwidth to ${sat().name}`, `${sim.acu.beamwidthDeg(sim.acu.selected).toFixed(2)}°`],
            ["G/T", db(f.gOverTDbK, "dB/K")], ["System noise temperature", `${f.systemTempK.toFixed(0)} K`], ["Transmit amplifier", `${sim.pkg.bucMaxW} W`],
            ["Azimuth travel", `${(travel.maxDeg - travel.minDeg).toFixed(0)}°`], ["Satellites in this band", `${sim.satellites.length} of ${sim.sky.length} visible`]]);
    }

    const frozen = (id) => locks.has(id) && !privileged();
    const showKey = () => rsl.ui.showKey(highlight.size, locks.size, privileged(), "Panel");

    function stepBar() {
        const refocus = rsl.ui.keepFocus($("stepbar"));
        // expert shows every page at once, so there is nothing to switch
        $("stepbar").replaceChildren(...(expert() ? [] : pages()).map((id) => {
            const i = Acu.STEPS.indexOf(id), { label, panels } = PAGES[id], shut = panels.filter((p) => locks.has(p)).length;
            return rsl.ui.stageButton({ id: `step-${id}`, label: `${i} ${label}`, pressed: id === page, parts: "panels",
                highlighted: panels.some((p) => highlight.has(p)), locked: shut === panels.length, someLocked: shut > 0, onclick: () => showPage(id) });
        }));
        refocus();
    }

    function showPage(id) {
        if (id === page) return;
        page = id;
        placePages();
        stepBar();
        if (sim) redrawAll();
        saveAddress();
    }

    /** a page's first arrangement. Rows that hold plots are given heights that put them on a desktop window together */
    function defaults(name) {
        const group = (tabs, w) => ({ w, tabs: [].concat(tabs), active: [].concat(tabs)[0] });
        const row = (h, ...groups) => ({ h, groups }), one = (id, h = null) => row(h, group(id, 1));
        // the controller's height, which closes up on a short window (see the page's styles), and what that leaves
        const room = Math.max(640, window.innerHeight - 190), top = window.innerHeight > 950 ? 450 : 400, rest = Math.max(300, room - top);
        const pointing = row(top, group("sky", 2), group("controller", 1));
        const content = {
            setup: [row(null, group("station", 1), group("footprint", 2)), one("summary")],
            antenna: [pointing, row(rest, group("analyzer", 2), group(["beacon", "beam"], 1))],
            receive: [row(room, group("analyzer", 3), group("receiver", 2))],
            transmit: [row(null, group("uplink", 2), group("noc", 1)), one("analyzer", 380)],
            expert: [pointing, row(rest, group("analyzer", 2), group(["beacon", "beam"], 1)), row(null, group("uplink", 2), group("noc", 1)),
                one("receiver"), row(null, group("station", 1), group("summary", 1), group("footprint", 1))],
        };
        return { sidebar: { width: 340 }, zones: { aside: ["satellites", ...EVERY_PAGE].map((id) => one(id)), content: content[name] } };
    }

    /** the widgets of the page in force, as far as the level and the lesson offer them. Each set of them is arranged,
        and remembered, on its own */
    function placePages() {
        const name = expert() ? "expert" : page;
        document.querySelector("main").dataset.page = expert() ? "all" : page;
        const offered = (id) => (id === "log" ? shows("messages") : !Acu.PANELS.includes(id) || shows(id));
        const widgets = ON_PAGE[name].filter(offered);
        lay.setProfile({ name: `${name}:${widgets.join()}`, widgets, defaults: defaults(name) });
        showMini();
    }
    /** the position and STOP follow wherever the controller may be out of sight */
    const showMini = () => { $("mini").hidden = !expert() && visible("stop"); };

    /** puts on the page what the level and the lesson call for */
    function arrange() {
        for (const e of document.querySelectorAll("[data-item]")) e.classList.toggle("below", !shows(e.dataset.item));
        $("more-parts")?.remove();
        const next = rsl.block.LEVELS[rsl.block.LEVELS.indexOf(levels.level) + 1];
        const hidden = levels.level === "basic" ? [...Acu.PANELS, ...Acu.EXTRAS].filter((x) => !shows(x) && shows(x, next)).length : 0;
        const more = levels.more(hidden, "part");
        if (more) { more.id = "more-parts"; $("mini").before(more); }
        if (page && !pages().includes(page)) page = lesson.tab ?? "antenna";
        if (page) placePages();
        stepBar();
    }
    function relevel() {
        arrange(); applyMarks(); applyLocks(); showKey(); stationControls();
        $("overridebox").hidden = !privileged();
        if (!privileged() && sim.uplink.override) { sim.uplink.override = $("override").checked = false; sim.touch(); }
        redrawAll(); saveAddress();
    }

    /** the station's settings, as the same controls the modem page uses */
    function stationControls() {
        const box = $("station");
        box.innerHTML = "";
        rsl.ui.controls(box, Acu.CONTROLS, {
            value: (id) => values[id], locked: (id) => locks.has(id), wholeLocked: false, instructor: marking(), override: privileged(),
            change: (c, v) => {
                values[c.id] = c.options ? (c.options.find((o) => String(o) === String(v)) ?? v) : v;
                if (c.id === "rain") { sim.rainDb = Number(values.rain); sim.touch(); }
                else if (c.id === "wind") { sim.pedestal.wind = Number(values.wind); sim.touch(); }
                else if (c.id === "dish") changeAntenna();
                else build();
                redrawAll();
                saveAddress();
            },
            lockChange: (id, on) => { if (on) locks.add(id); else locks.delete(id); stationControls(); marksChanged(); },
        });
    }

    /** disables what a lesson locks (for students); the controls that are drawn later call this again */
    function applyLocks() {
        for (const panel of document.querySelectorAll(".panel[data-panel]")) {
            const off = frozen(panel.dataset.panel);
            for (const el of panel.querySelectorAll("button, input, select")) {
                if (el.closest("h2")) continue;
                if (off) { if (!el.disabled) { el.disabled = true; el.dataset.locked = "1"; } }
                else if (el.dataset.locked) { el.disabled = false; delete el.dataset.locked; }
            }
        }
        $("addcarrier").disabled = $("addcarrier").disabled || sim.uplink.carriers.length >= Acu.MAX_CARRIERS;
        // controls that belong to a panel's lock but stand elsewhere (and Mark peak, which either of two locks)
        $("rxpol").disabled = frozen("controller");
        $("tp").disabled = frozen("analyzer");
        $("mark").disabled = frozen("controller") || frozen("beacon");
    }

    /** the lesson's marks on the panel headings: a star for worth a look, a padlock for locked; ticks for the instructor */
    function applyMarks() {
        for (const panel of document.querySelectorAll(".panel[data-panel]")) {
            const id = panel.dataset.panel, h = panel.querySelector(":scope > h2");
            panel.classList.toggle("key", highlight.has(id));
            h.querySelectorAll(".mk").forEach((e) => e.remove());
            const add = (e) => { e.classList.add("mk"); h.appendChild(e); };
            if (locks.has(id)) add(rsl.ui.padlock());
            if (marking()) {
                const toggle = (set, on) => { if (on) set.add(id); else set.delete(id); marksChanged(); };
                add(rsl.ui.tick("locked for students", locks.has(id), (on) => toggle(locks, on), `lock-panel-${id}`));
                add(rsl.ui.tick("worth a look", highlight.has(id), (on) => toggle(highlight, on), `mark-panel-${id}`));
            }
        }
    }

    /** everything that shows what is locked or marked */
    function marksChanged() { arrange(); applyLocks(); applyMarks(); showKey(); saveAddress(); }

    /** writes what is on screen into the address, leaving out what the lesson starts with, so that it can be shared */
    function saveAddress() {
        if (!ready) return;
        const q = new URLSearchParams(location.search);
        for (const name of ["layout", "tab", "scenario", "set", "lock", "highlight", "sat", "band", "seed", "site", "dish"]) q.delete(name);
        $("link").hidden = true; $("copied").textContent = "";      // a link shown earlier is out of date
        q.set("scenario", scenario.id);
        if (page !== lesson.tab) q.set("tab", page);
        const set = rsl.ui.formatSettings(values, scenario.values);
        if (set) q.set("set", set);
        const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
        if (!same([...locks], scenario.lock)) q.set("lock", [...locks].join(","));
        if (!same([...highlight], scenario.highlight)) q.set("highlight", [...highlight].join(","));
        if (sim.acu.selected !== scenario.sat) q.set("sat", sim.acu.selected);
        levels.write(q);
        pace.write(q);
        rsl.ui.writeAddress(q);
    }

    /** opens a lesson; `changes` are settings on top of its own, `lock` and `marked` replace its lists */
    /** what the station on screen was made from, as text: a content file that changes it makes the lesson start again */
    const source = () => ({ lesson: JSON.stringify(Acu.lesson(scenario.id)),
        station: JSON.stringify([Acu.SITES.find((s) => s.name === values.site), Acu.ANTENNAS.find((a) => a.diameterM === Number(values.dish))]) });
    let loadedFrom = null;

    function listLessons() {
        $("lesson").replaceChildren(...Acu.LESSONS.map((l) => new Option(l.title, l.id)));
        if (scenario) $("lesson").value = scenario.id;
    }
    function contentLoaded() {
        listLessons();
        const now = source();
        stationControls();
        if (now.lesson !== loadedFrom.lesson) load(scenario.id, { keepLevel: true });
        // a replaced site or antenna: the same lesson and choices, with the station made again
        else if (now.station !== loadedFrom.station) { build(); redrawAll(); loadedFrom = now; }
    }

    function load(id, { changes = {}, lock, marked, tab, keepLevel = !ready } = {}) {
        lesson = Acu.lesson(id);
        askedTab = tab;
        values = Acu.valuesFor({ ...lesson.settings, ...changes });
        locks = new Set(lock ?? lesson.lock); highlight = new Set(marked ?? lesson.highlight);
        // the station is made again when a setting of it changes, so the evaluator asks for the one of the moment
        tracker = lesson.goal ? new Acu.GoalTracker(lesson.goal, (c, g) => Acu.evaluator(sim)(c, g)) : null;
        scenario = { id, values: Acu.valuesFor(lesson.settings), lock: lesson.lock, highlight: lesson.highlight, sat: null };
        $("lesson").value = id;
        rsl.ui.showTask(lesson, INSTRUCTOR);
        rsl.ui.showSolved(lesson.goal ? "unsolved" : null);
        levels.lesson(lesson, { keep: keepLevel });
        showPage(tab ?? lesson.tab ?? "antenna");
        arrange(); showKey(); stationControls(); build();
        // a lesson about the close-up opens with it in front of the beacon receiver
        if (highlight.has("beam") && !highlight.has("beacon")) lay.use(rsl.ui.layoutModel.activate(lay.get(), "beam"));
        scenario.sat = sim.acu.selected;
        applyMarks(); applyLocks(); saveAddress();
        loadedFrom = source();
    }

    function init() {
        const q = new URLSearchParams(location.search);
        const id = Acu.LESSONS.some((l) => l.id === (q.get("scenario") ?? q.get("lesson"))) ? q.get("scenario") ?? q.get("lesson") : "free";
        const asked = OLD_PAGES[q.get("tab")] ?? q.get("tab");
        const tab = Acu.STEPS.includes(asked) ? asked : undefined;
        $("task-slot").replaceWith(rsl.ui.taskCard());
        const main = document.querySelector("main");
        lay = rsl.ui.layout({
            page: "acu", main, aside: main.querySelector("aside"), content: $("content"), defaults: defaults("antenna"),
            widgets: WIDGETS.map(([id, title, selector, zone = "content"]) => ({ id, title, el: document.querySelector(selector), zone })),
            redraw: () => { if (sim) redrawAll(); },
        });
        lay.mountMenu($("layout-button"));
        // folding, hiding or switching a panel changes whether STOP is in sight
        document.addEventListener("rsl-layout", () => showMini());
        listLessons();
        const adder = rsl.ui.contentButton(Acu.addContent, contentLoaded);
        document.querySelector("header.appbar .tools").append(adder);
        rsl.ui.instructorBar(INSTRUCTOR, () => rsl.ui.studentLink(levels.link()), {
            solved: rsl.ui.isSolved, reset: () => load(lesson.id, { keepLevel: true }),
            edit: (on) => { editing = on; relevel(); },
            preview: (on) => { preview = on; levels.preview = on; relevel(); },
        });
        levels = rsl.ui.levelControl({ levels: rsl.block.LEVELS, instructor: INSTRUCTOR, change: relevel });
        if (!INSTRUCTOR) adder.dataset.min = "advanced";
        options($("span"), [520e6, 200e6, 100e6, 50e6, 20e6, 5e6, 1e6, 200e3, 50e3].map((v) => [v, v >= 1e6 ? `${v / 1e6} MHz` : `${v / 1e3} kHz`]));
        options($("rbw"), [3e6, 1e6, 300e3, 100e3, 30e3, 10e3, 3e3, 1e3, 300].map((v) => [v, v >= 1e6 ? `${v / 1e6} MHz` : v >= 1e3 ? `${v / 1e3} kHz` : `${v} Hz`]));
        options($("rxpol"), ["H", "V", "R", "L"].map((v) => [v, Acu.polName(v)]));
        $("routines").innerHTML = Object.entries(Acu.ROUTINES).map(([k, r]) => `<button data-routine="${k}" title="${ROUTINE_HELP[k]}">${r.label}</button>`).join("");

        // settings from the address, on top of the lesson's own (the older band/seed/site/dish parameters still work)
        const changes = Object.fromEntries(rsl.ui.parseSettings(q.get("set") ?? "", new Map(Acu.CONTROLS.map((c) => [c.id, c]))));
        for (const c of Acu.CONTROLS) {
            const raw = q.get(c.id);
            if (raw === null || c.id in changes) continue;
            const site = c.id === "site" && /^\d+$/.test(raw) ? Acu.SITES[+raw]?.name : raw;
            const [ok] = rsl.ui.parseSettings(`${c.id}:${site}`, new Map([[c.id, c]]));
            if (ok) changes[c.id] = ok[1];
        }
        const known = new Set([...Acu.CONTROLS.map((c) => c.id), ...Acu.PANELS]);
        load(id, {
            changes, tab,
            lock: q.has("lock") ? rsl.ui.parseIds(q.get("lock"), known) : undefined,
            marked: q.has("highlight") ? rsl.ui.parseIds(q.get("highlight"), known) : undefined,
        });
        $("lesson").onchange = () => load($("lesson").value);
        pace.onChange(saveAddress);
        $("belt").onclick = (e) => {
            const r = $("belt").getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
            if (frozen("satellites")) return;
            const near = picks.map((p) => ({ ...p, d: Math.hypot(p.x - x, p.y - y) })).sort((a, b) => a.d - b.d)[0];
            if (!near || near.d > 14) return;
            if (sim.satellites.some((s) => s.id === near.id)) select(near.id);
            else { const o = sim.sky.find((s) => s.id === near.id); sim.acu.say(`${o.name} has no ${sim.band.name}-band payload; change band to receive it`); }
        };
        $("signal").onchange = drawLink;
        // the canvases the shared views draw on: pointer read-out, markers and hold
        rsl.ui.wireCanvas($("spectrum")); rsl.ui.wireCanvas($("constellation"));
        $("rxview").onchange = () => { $("constellation").shown = undefined; drawLink(); };
        $("rxpol").onchange = () => {
            sim.acu.rxPol = $("rxpol").value; sim.touch(); beaconLevels = []; transponderList(); sample(); redrawAll();
        };
        $("satname").onclick = () => { if (!expert()) showPage("antenna"); };
        // a changed analyzer or close-up setting shows at once
        for (const x of ["display", "port", "center", "span", "rbw", "avg", "ref", "perdiv", "lband", "zoom"]) $(x).addEventListener("change", () => draw());
        $("drive").onclick = () => sim.acu.gotoTarget();
        $("speed").onchange = () => { sim.acu.speed = $("speed").value; };
        $("stop").onclick = $("stop2").onclick = () => sim.acu.abort();
        $("goto").onsubmit = (e) => {
            e.preventDefault();
            const to = {};
            if ($("gaz").value !== "") to.az = sim.acu.azEncoderFor(num("gaz"));
            if ($("gel").value !== "") to.el = num("gel");
            if ($("gpol").value !== "") to.pol = num("gpol");
            sim.acu.goto(to);
        };
        for (const b of document.querySelectorAll("[data-routine]")) b.onclick = () => sim.acu.start(b.dataset.routine);
        $("mark").onclick = () => {
            const b = sim.acu.beacon(sim.acu.selected), level = sim.noisy(sim.power(b.port, b.freqHz, 10e3), 10e3, 1);
            if (sim.acu.markPeak(sim.acu.selected, level)) sim.acu.say(`peak marked at ${level.toFixed(1)} dBm`);
        };
        const JOG = { ArrowLeft: ["az", -1], ArrowRight: ["az", 1], ArrowUp: ["el", 1], ArrowDown: ["el", -1], "[": ["pol", -1], "]": ["pol", 1] };
        const jog = ([axis, dir]) => () => { if (!frozen("controller")) sim.acu.jog(axis, dir); };
        // the jog buttons move while held: by pointer, or by Enter on a button that has the focus
        for (const b of document.querySelectorAll("[data-jog]")) {
            const [axis, dir] = b.dataset.jog.split(","), release = () => sim.acu.release(axis);
            b.onpointerdown = (e) => { b.setPointerCapture(e.pointerId); sim.acu.jog(axis, Number(dir)); };
            b.onpointerup = b.onpointercancel = b.onlostpointercapture = b.onblur = release;
            b.onkeydown = (e) => { if (e.key !== "Enter") return; e.preventDefault(); if (!e.repeat) jog([axis, Number(dir)])(); };
            b.onkeyup = (e) => { if (e.key === "Enter") release(); };
        }
        const dialog = rsl.ui.keysDialog([
            ["← → ↑ ↓", "Jog azimuth and elevation (hold to keep moving)"], ["[ ]", "Jog polarization"], ["Space", "Stop, wherever the focus is"],
            ["0 1 2 3", "Setup, Antenna, Receive, Transmit"], ["B", "Show or hide the sidebar"],
            ["Tab", "Move between settings; arrows adjust a slider"], ["Enter", "Press the focused button (hold it on a jog button)"], ["Esc", "Leave a setting"], ["?", "This list"],
        ], $("keys-button"));
        // Space is the stop key even on a control, which therefore does not also take it (a checkbox still toggles)
        const space = (e) => {
            if (e.key !== " " || e.ctrlKey || e.metaKey || e.altKey || dialog.open) return;
            if (e.type === "keydown" && !e.repeat) sim.acu.abort();
            if (!e.target.matches?.('input[type="checkbox"]')) e.preventDefault();
        };
        window.addEventListener("keydown", space, true); window.addEventListener("keyup", space, true);
        rsl.ui.keys({ ...Object.fromEntries(Object.entries(JOG).map(([k, v]) => [k, jog(v)])),
            ...Object.fromEntries(Acu.STEPS.map((id, i) => [String(i), () => { if (!expert() && pages().includes(id)) showPage(id); }])),
            b: () => lay.toggleSidebar(), "?": () => { if (levels.reached("advanced")) dialog.showModal(); } }, { dialog, repeat: () => false });
        // wherever the focus has gone since the key went down (a release does nothing during a routine)
        window.addEventListener("keyup", (e) => { const k = JOG[e.key]; if (k) sim.acu.release(k[0]); });
        window.addEventListener("blur", () => { for (const a of Acu.AXES) sim.acu.release(a); });
        // plots follow the size of their boxes, which the window and the page decide
        let queued = 0;
        const resized = new ResizeObserver(() => { queued ||= requestAnimationFrame(() => { queued = 0; redrawAll(); }); });
        for (const box of document.querySelectorAll(".plot")) resized.observe(box);

        $("full").onclick = fullBand;
        $("tobeacon").onclick = () => { view(sat().beacons[0].freqHz + sim.lnbOffsetHz, 200e3, 1e3); $("port").value = sim.acu.beacon(sim.acu.selected).port; autoLevel(); };
        $("auto").onclick = autoLevel;
        $("tp").onchange = () => { const t = transponder(); view(t.downlinkHz, t.bandwidthHz > 50e6 ? 100e6 : 50e6, 300e3); redrawAll(); };
        let wasL = $("lband").checked;
        $("lband").onchange = () => {
            const now = $("lband").checked;
            if (now !== wasL) $("center").value = mhz((now ? Acu.toIf : Acu.fromIf)(sim.band, num("center") * 1e6)).toFixed(3);
            wasL = now;
        };
        $("tx").onclick = () => { sim.uplink.on = !sim.uplink.on; sim.step(0.05); redrawAll(); };
        $("txreset").onclick = () => { sim.resetAlarm(); redrawAll(); };
        opsControls();
        $("overridebox").hidden = !privileged();
        $("override").onchange = () => { sim.uplink.override = $("override").checked; sim.touch(); redrawAll(); };
        $("addcarrier").onclick = () => {
            const c = { ...sim.uplink.carriers.at(-1) };
            c.freqHz += 2 * Acu.txBandwidthHz(c) + 1e6;
            // a carrier added on air waits to be enabled
            if (sim.uplink.on) c.on = false;
            sim.uplink.carriers.push(c); sim.touch(); carrierRows(); redrawAll();
        };

        if (sim.satellites.some((s) => s.id === q.get("sat"))) select(q.get("sat"));
        ready = true; saveAddress();
        const advance = P.timed("step", (t) => sim.step(t));
        rsl.ui.clock({
            time: pace.time, updates: pace.updates, slice: () => 0.25, paused: () => false, busy: () => false,
            // the readouts change slowly and cost more: every fourth update
            advance, draw: () => { sample(); sampleMargin(); draw(); if (++tick % 4 === 0) { drawLink(); drawUplink(); } }, report: (text) => { $("achieved").textContent = text; },
        });
    }
    rsl.content.apply(Acu.addContent);
    init();
})();
