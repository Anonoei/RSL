// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/*
 * The modem page: wires the settings, plots and readings to a running link. The model is in model.js. The link runs in
 * an engine (in a worker where possible; ?workers=0 keeps it in the page); `model` here is never run, and answers only
 * what depends on the settings.
 */
(function () {
    const { $, element, padlock, keepFocus, plotCard, showView, fillGrid, onScreen } = rsl.ui;
    let model, pinned = false, stage = "shaper", paused = false, highlight = new Set(), goal;
    let scenario, ready = false;                       // what the loaded scenario started with; ready: the address was read
    rsl.ui.header({ title: "RSL Modem", pick: { id: "lesson", label: "Lesson" }, layout: true, pause: true, time: "modem", compare: true });
    // modem time per real second: a few microseconds to 30 ms. The old `speed=` address (ms per second) still works
    const pace = rsl.ui.pace({ times: [1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 1e-2, 3e-2], time: 1e-4, rate: 4,
        legacy: (q) => (q.has("speed") ? Number(q.get("speed")) * 1e-3 : null) });
    const overviewCards = new Map();
    /** instructor mode (?instructor=1): locks are shown but not enforced, can be edited, and the hints are open */
    const INSTRUCTOR = new URLSearchParams(location.search).get("instructor") === "1";
    /** the column that shows each group of readings */
    const READINGS = { "Link": "tx", "Reference": "tx", "Offsets: set / receiver": "channel", "Set offsets": "channel", "Receiver estimates": "channel", "Errors": "rx" };
    /** what the instructor chose students see, and what the person looking may see (an instructor: everything) */
    let see = { hide: [], show: [] };
    /** an instructor who is showing the ticks that set what students get, or looking at the page as a student does */
    let editing = false, preview = false;
    const marking = () => INSTRUCTOR && editing, privileged = () => INSTRUCTOR && !preview;
    /** the lesson in use, and the level switch (see packages/ui) */
    let lesson = {}, levels;
    const context = (level = levels.level) => ({ level, lesson, values: model.values, locks: model.locks, highlight: [...highlight], show: see.show, selected: stage });
    const onPage = (item, level) => Modem.atLevel(item, context(level));
    /** allowed to the viewer, whatever the level */
    const allowed = (item) => rsl.block.sees(see, item, privileged());
    const sees = (item) => allowed(item) && onPage(item), viewer = { sees }, all = { sees: () => true };
    const stageShown = (id, level) => Modem.stageAtLevel(id, context(level));
    /** the level above the one shown, which "N more" lines count towards */
    const above = () => rsl.block.LEVELS[rsl.block.LEVELS.indexOf(levels.level) + 1] ?? levels.level;

    const host = rsl.ui.engine({ factory: "Modem.engine", worker: new URLSearchParams(location.search).get("workers") !== "0" });
    /** a change to the running link; the engine takes these in the order they are made */
    const tell = (method, ...args) => host.call(method, ...args).catch((e) => console.error(e));
    /** the newest picture of the running link; `generation` changes when what is asked for does */
    let last = null, generation = 0, settling = false;

    function stageButtons() {
        const restore = keepFocus(document.querySelector("nav.stages"));
        for (const side of ["tx", "channel", "rx"]) {
            const box = $(`side-${side}`);
            box.querySelectorAll("button, span").forEach(e => e.remove());
            model.stages.filter(s => s.side === side && stageShown(s.id)).forEach((s, i) => {
                if (i) box.appendChild(element("span", "→"));
                box.appendChild(rsl.ui.stageButton({
                    id: `s-${s.id}`, label: s.label, pressed: s.id === stage, off: model.isOff(s.id, { sees: allowed }), highlighted: highlight.has(s.id),
                    locked: model.locked(s.id), someLocked: model.controlsFor(s.id, all).some(c => model.locked(c.id)),
                    onclick: () => select(s.id),
                }));
            });
        }
        const more = levels.more(model.stages.filter(s => !stageShown(s.id) && stageShown(s.id, above())).length, "block");
        if (more) $("side-rx").appendChild(more);
        restore();
    }

    /** a small labeled checkbox that redraws what the markers show */
    const tick = (label, checked, change, id) => rsl.ui.tick(label, checked, on => { change(on); stageButtons(); controls(); showKey(); saveAddress(); }, id);
    const mark = (set, id, on) => { if (on) set.add(id); else set.delete(id); };

    function controls() {
        const box = $("controls"), restore = keepFocus(box); box.innerHTML = "";
        const list = model.controlsFor(stage, viewer), has = model.controlsFor(stage, all).length > 0;
        // a block that is hidden as a whole, with none of its settings allowed back, says so; single hidden items do not
        const hidden = !privileged() && see.hide.includes(stage) && !see.show.some(x => x.startsWith(`${stage}/setting/`));
        if (hidden) box.appendChild(element("p", "This lesson hides things about this block.", "locked-note"));
        if (marking()) {
            const marks = element("div", "", "marks"), s = model.stages.find(x => x.id === stage);
            if (list.length) marks.appendChild(tick("Lock this block", model.locked(stage), on => { model.setLock(stage, on); tell("setLock", stage, on); }, "lock-stage"));
            marks.appendChild(tick("Highlight this block", highlight.has(s.id), on => mark(highlight, s.id, on), "highlight-stage"));
            box.appendChild(marks);
        } else if (!INSTRUCTOR && model.locked(stage) && has) {
            const note = element("p", "", "locked-note");
            note.append(padlock(), "Locked by this lesson");
            box.appendChild(note);
        }
        const further = model.controlsFor(stage, { sees: (item) => allowed(item) && onPage(item, above()) }).length - list.length;
        rsl.ui.controls(box, list, {
            value: id => model.values[id], locked: id => model.locked(id), wholeLocked: model.locked(stage), instructor: marking(), override: privileged(),
            change: (c, v) => {
                const rebuilt = model.set(c.id, v);
                tell("set", c.id, v);
                if (rebuilt) refresh();
                else { stageButtons(); draw(); saveAddress(); }
            },
            lockChange: (id, on) => { model.setLock(id, on); tell("setLock", id, on); stageButtons(); showKey(); saveAddress(); },
        });
        if (!has) box.appendChild(element("p", "Nothing to set at this stage.", "none"));
        const more = levels.more(further, "setting");
        if (more) box.appendChild(more);
        const d = model.describe(stage), s = model.stages.find(x => x.id === stage);
        $("stage-name").textContent = s.label;
        $("stage-heading").textContent = `At this stage: ${s.label}`;
        $("stage-note").replaceChildren(element("p", d ? d.summary : ""), ...((d && d.equations) || []).map(eq => element("code", eq)));
        restore();
        showTruths(last?.truths ?? []);
        studentsSee();
    }

    /** the stage's true values that this viewer may see; they change as the link runs */
    const showTruths = (truths) => rsl.ui.truthTable($("truths"), truths, element("h3", "True values", "subhead"));

    /** the owners in the instructor's list: the stage shown and the whole link, with their items as the link now stands */
    const studentOwners = () => [[stage, `This block: ${model.stages.find(s => s.id === stage).label}`], ["@link", "Whole link"]]
        .map(([owner, label]) => ({ owner, label, items: (last?.items?.[owner] ?? model.items(owner)).filter(i => onPage(i.item)) }));
    /** the instructor's list of what students see */
    const students = rsl.ui.studentsPanel({
        owners: () => studentOwners(), seen: (item) => rsl.block.sees(see, item), hidesAll: (owner) => see.hide.includes(owner),
        setSeen: (item, on) => rsl.block.setSeen(see, item, on), setHideAll: (owner, on) => rsl.block.setHideAll(see, owner, on),
        changed: () => { stageButtons(); controls(); draw(); saveAddress(); },
    });
    const studentsSee = () => { if (marking()) students.render($("students-box")); else $("students-box").replaceChildren(); };

    function drawOverview({ overview: mine, pinnedOverview: theirs }) {
        // hide only what has gone: hiding every card, even for a moment, shortens the page and makes it scroll up.
        // A hidden plot keeps its place in the grid, so the rows below stay put
        const present = new Set(mine.map(v => v.id));
        // one that this viewer may not see is taken out altogether
        for (const [id, card] of overviewCards) { card.hidden = !sees(`@link/plot/${id}`); card.style.visibility = present.has(id) ? "" : "hidden"; }
        for (const v of mine) {
            let card = overviewCards.get(v.id);
            if (!card) {
                card = plotCard(document.querySelector(`#overview [data-column="${v.column}"]`));
                card.classList.add("plot", `plot-${v.type === "spectrum" ? "spectrum" : "constellation"}`);
                overviewCards.set(v.id, card);
            }
            showView(card.firstChild, v, theirs.find(o => o.id === v.id));
        }
    }

    /** one table of readings under each column, with the pinned run beside the live one */
    function drawStatus({ stats, pinnedStats }) {
        const theirs = pinnedStats ? new Map(pinnedStats.map(([, value, , item]) => [item, value])) : null, groups = new Map();
        for (const [label, value, group, item] of stats) {
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push([label, value, item]);
        }
        const columns = new Map(["tx", "channel", "rx"].map(c => [c, []]));
        for (const [group, rows] of groups) {
            columns.get(READINGS[group]).push(rsl.ui.readingsTable(rows, { caption: group, theirs: theirs && (([, , item]) => theirs.get(item)) }));
        }
        for (const [column, tables] of columns) {
            const box = document.querySelector(`#overview [data-column="${column}"] .readings`);
            box.hidden = !tables.length;
            box.replaceChildren(...tables);
        }
    }

    /** leaves out the columns of the whole link that have nothing at this level */
    function showColumns() {
        const plots = { tx: ["tx spectrum", "tx constellation"], channel: ["channel spectrum"], rx: ["rx spectrum", "rx constellation"] };
        let count = 0;
        for (const [column, ids] of Object.entries(plots)) {
            const box = document.querySelector(`#overview [data-column="${column}"]`);
            box.hidden = box.querySelector(".readings").hidden && !ids.some((id) => sees(`@link/plot/${id}`));
            if (!box.hidden) count++;
        }
        $("overview").style.setProperty("--cols", count || 1);
    }

    // ------------------------------------------------------------ at expert: every stage, and every reading
    const stageCards = new Map();
    /** a card for each stage; returns the ids of those on screen, which are the ones to compute and draw */
    function stageList() {
        if (levels.level !== "expert") return [];
        const box = $("all-stages"), list = model.stages.filter(s => s.id !== "reference");
        if (box.dataset.ids !== list.map(s => s.id).join()) {
            box.dataset.ids = list.map(s => s.id).join(); box.replaceChildren(); stageCards.clear();
            for (const s of list) {
                const card = plotCard(box);
                card.onclick = () => select(s.id);
                card.title = `Show ${s.label}`;
                stageCards.set(s.id, card);
            }
        }
        for (const [id, card] of stageCards) card.classList.toggle("chosen", id === stage);
        return list.map(s => s.id).filter(id => onScreen(stageCards.get(id)));
    }
    /** the main plot of every stage */
    function drawStages({ stages }) {
        for (const [id, [view, other]] of Object.entries(stages)) {
            const card = stageCards.get(id), label = model.stages.find(s => s.id === id)?.label;
            if (!card) continue;
            card.style.visibility = view ? "" : "hidden";
            if (view) showView(card.firstChild, { ...view, title: view.title.startsWith(label) ? view.title : `${label}: ${view.title}` }, other);
        }
    }
    function drawReadings({ readings, stats: mine, pinnedStats }) {
        if (!readings) return;
        const table = (caption, rows, theirs) => (rows.length ? [rsl.ui.readingsTable(rows, { caption, theirs })] : []);
        const pins = pinnedStats ? new Map(pinnedStats.map(([, value, , item]) => [item, value])) : null;
        const groups = [...new Set(mine.map(r => r[2]))];
        $("all-readings").replaceChildren(...groups.flatMap(g => table(g, mine.filter(r => r[2] === g).map(([label, value, , item]) => [label, value, item]), pins && (([, , item]) => pins.get(item)))),
            ...table("Signal at each stage", readings.stages), ...table("True values", readings.truths));
    }

    /** says in the task card whether the lesson's goal is met right now */
    function showSolved(met) {
        if (!goal) return rsl.ui.showSolved(null);
        if (!met) return rsl.ui.showSolved("checking");
        const { state, heldS, bits } = met;
        // what is still to come: the bits an error rate needs, then the time everything has to stay right
        rsl.ui.showSolved(state, goal.minBits && bits < goal.minBits ? `${Math.floor(100 * bits / goal.minBits)} % of the bits counted`
            : `held ${(1e3 * heldS).toFixed(1)} of ${+(1e3 * goal.holdS).toFixed(1)} ms`);
    }

    const render = rsl.ui.timed("draw", (frame) => {
        showSolved(frame.goal);
        if (frame.overview && !plots.on) drawOverview(frame);
        drawStatus(frame);
        showColumns();
        showTruths(frame.truths);
        if (marking()) students.refresh();
        drawReadings(frame);
        drawStages(frame);
        $("empty").hidden = !frame.empty;
        fillGrid($("plots"), frame.views, frame.pinnedViews);
    });
    /** what the page now shows, for the engine to compute */
    const request = () => ({
        see, privileged: privileged(), context: context(), stage, passband: $("passband").checked, overview: !plots.on,
        cards: stageList(), readings: levels.level === "expert" && onScreen($("all-readings")),
        owners: marking() ? [stage, "@link"] : null,
    });
    /** runs the link for `seconds` of modem time, within `budget` ms, and draws it; gives the modem time run */
    function run(seconds, budget) {
        const asked = generation;
        return host.call("tick", seconds, budget, request()).then(({ got, warming, frame }) => {
            if (asked !== generation) return null;
            if (warming) {
                // the previous plots stay up until the new link has settled
                settling = true;
                if (goal) rsl.ui.showSolved("checking");
                $("achieved").textContent = `(settling the link: ${Math.round(100 * warming[0] / warming[1])} %)`;
                setTimeout(draw);
                return null;
            }
            if (settling) { settling = false; $("achieved").textContent = ""; }
            last = frame;
            render(frame);
            return got;
        });
    }
    /** draws the link as it is; asked again while one is under way, it draws once more after it */
    let drawing = false, again = false;
    function draw() {
        if (drawing) { again = true; return; }
        drawing = true;
        run(0, 70).catch((e) => console.error(e)).finally(() => { drawing = false; if (again) { again = false; draw(); } });
    }
    const requestDraw = rsl.ui.onFrame(() => draw());
    const requestStages = rsl.ui.onFrame(() => { if (model && levels.level === "expert") draw(); });
    document.addEventListener("scroll", requestStages, true);       // cards that come into sight, also while paused
    /** the "Hide plots" of the whole link; the readings stay */
    const plots = rsl.ui.collapse({ button: $("collapse"), target: $("overview"), key: "rsl-modem-overview", change: () => draw() });

    // ------------------------------------------------------------ the layout: sidebar and widgets (see packages/ui)
    const one = (...tabs) => ({ groups: [{ tabs }] });
    const side = () => [one("task"), one("settings")], row = (...groups) => ({ groups: groups.map(([id, w = 1]) => ({ tabs: [id], w })) });
    const BASE = ["task", "settings", "overview", "stage"];
    /** the widgets and layouts of each level; advanced keeps the layout under the page's own name */
    const PROFILES = {
        basic: { name: "basic", widgets: BASE, defaults: { zones: { aside: side(), content: [row(["overview"], ["stage", 1.6])] } }, presets: {} },
        advanced: {
            name: "", widgets: BASE, defaults: { zones: { aside: side(), content: [one("overview"), one("stage")] } },
            presets: {
                "Plots only": { sidebar: { collapsed: true }, zones: { aside: side(), content: [one("overview"), one("stage")] } },
                "Task and settings in tabs": { zones: { aside: [one("task", "settings")], content: [one("overview"), one("stage")] } },
                "Whole link beside the block": { sidebar: { collapsed: false }, zones: { aside: side(), content: [row(["overview"], ["stage"])] } },
            },
        },
        open: { name: "open", widgets: BASE, defaults: { zones: { aside: side(), content: [one("overview"), one("stage")] } }, presets: {} },
        expert: {
            name: "expert", widgets: [...BASE, "readings", "stages"],
            defaults: { sidebar: { width: 280 }, zones: { aside: side(), content: [one("overview"), one("stage"), one("stages"), one("readings")] } },
            presets: {
                "Every stage first": { sidebar: { width: 280 }, zones: { aside: side(), content: [one("stages"), one("stage"), one("overview"), one("readings")] } },
            },
        },
    };
    function makeLayout() {
        const widgets = [
            { id: "task", title: "Task", el: rsl.ui.taskCard(), zone: "aside" },
            { id: "settings", title: "Block settings", el: $("w-settings"), zone: "aside" },
            { id: "overview", title: "Whole link", el: $("w-overview"), zone: "content" },
            { id: "stage", title: "This block", el: $("w-stage"), zone: "content" },
            { id: "readings", title: "All readings", el: $("w-readings"), zone: "content" },
            { id: "stages", title: "All stages", el: $("w-stages"), zone: "content" },
        ];
        const asked = rsl.ui.layoutModel.decode(new URLSearchParams(location.search).get("layout") ?? "", widgets);
        const lay = rsl.ui.layout({
            page: "modem", main: document.querySelector("main"), aside: $("aside"), content: $("content"), widgets, initial: asked ?? undefined, instructor: INSTRUCTOR,
            defaults: PROFILES.advanced.defaults,
            redraw: () => { if (model) requestDraw(); },
        });
        lay.mountMenu($("layout-button"));
        // a changed layout is no longer the one in the address
        document.addEventListener("rsl-layout", (e) => { if (e.detail.byHand && !INSTRUCTOR) { const q = new URLSearchParams(location.search); if (q.has("layout")) { q.delete("layout"); rsl.ui.writeAddress(q); } } });
        return lay;
    }

    /** the layout and the stages of the level in force */
    function relevel() {
        generation++;
        // a lesson that shows more detail at basic has too much for the side-by-side arrangement
        const open = levels.level === "basic" && lesson.detail && lesson.detail !== "basic";
        lay.setProfile(open ? PROFILES.open : PROFILES[levels.level]);
        refresh();
    }
    function refresh() { compareLevel(); stageButtons(); controls(); draw(); saveAddress(); }
    /** the compare controls come down to basic with a second run, so what the orange trace is can be seen and removed;
        a lesson whose task needs them brings them down to its level */
    function compareLevel() {
        document.querySelector(".hgroup.compare").dataset.min = pinned || lesson.a ? "basic" : lesson.levels?.compare ?? "advanced";
        levels.update();
        // a lesson's own second run is a set-up that does what the task asks: call it that, not a copy
        const target = pinned && lesson.a && scenario.pin === null;
        rsl.ui.plots.setCompareName(target ? "target" : "your copy");
        $("unpin").hidden = !pinned || target;
        $("target").hidden = !lesson.a;
        $("target").textContent = target ? "Hide target" : "Show target";
        $("target").setAttribute("aria-pressed", !!target);
    }
    function select(id) { stage = id; generation++; refresh(); }

    const showKey = () => rsl.ui.showKey(highlight.size, model.locks.length, privileged());
    const showTask = (l) => rsl.ui.showTask(l, INSTRUCTOR);

    /** writes what is on screen into the address, leaving out what the scenario starts with, so that it can be shared */
    function saveAddress() {
        if (!ready) return;
        const q = new URLSearchParams(location.search);
        for (const name of ["scenario", "lesson", "stage", "set", "pin", "lock", "highlight", "hide", "show", "passband", "speed"]) q.delete(name);
        $("link").hidden = true; $("copied").textContent = "";      // a link shown earlier is out of date
        q.set("scenario", scenario.id);
        if (stage !== scenario.stage) q.set("stage", stage);
        const set = rsl.ui.formatSettings(model.values, scenario.values);
        if (set) q.set("set", set);
        // lock, highlight: written only if they differ from the scenario's, and then replace them
        const same = (a, b) => a.length === b.length && a.every(x => b.includes(x));
        if (!same(model.locks, scenario.lock)) q.set("lock", model.locks.join(","));
        if (!same([...highlight], scenario.highlight)) q.set("highlight", [...highlight].join(","));
        // what students see beyond the defaults (no lesson chooses any itself)
        for (const name of ["hide", "show"]) if (see[name].length) q.set(name, see[name].join(","));
        // pin: absent = the lesson's own target, "none" = removed, otherwise the settings your copy was kept with
        if (scenario.pin !== null) q.set("pin", scenario.pin);
        if ($("passband").checked) q.set("passband", "1");
        levels.write(q);
        pace.write(q);
        rsl.ui.writeAddress(q);
    }

    /** opens a scenario; `changes` are settings on top of its own, `lock` and `marked` replace its lists, and
     * `hide` and `show` are the instructor's choices of what students see */
    let loadedFrom = "";
    function load(id, { changes = {}, lock, marked, hide = [], show = [], keepLevel = false } = {}) {
        see = { hide: [...hide], show: [...show] };
        const l = Modem.lesson(id);
        loadedFrom = JSON.stringify(l);
        lesson = l;
        const live = { ...l.live, ...changes };
        model = Modem.create(live, { lock: lock ?? l.lock, override: INSTRUCTOR }); pinned = !!l.a;
        generation++; last = null;
        stage = model.stages.some(s => s.id === l.stage) ? l.stage : "shaper";
        highlight = new Set(marked ?? l.highlight); goal = l.goal;
        tell("load", { live, lock: lock ?? l.lock, override: INSTRUCTOR, a: l.a, goal });
        // the default time is fast enough to count the bits a goal asks for
        pace.setDefault(Math.max(1e-4, model.paceFor(goal)));
        scenario = { id, stage, values: Modem.valuesFor(l.live), lock: l.lock, highlight: l.highlight, pin: null };
        $("lesson").value = id; showTask(l);
        levels.lesson(l, { keep: keepLevel });
        showKey();
        relevel();
    }

    rsl.content.apply(Modem.addContent);
    const lay = makeLayout();
    const listLessons = () => $("lesson").replaceChildren(...Modem.LESSONS.map((l) => new Option(l.title, l.id)));
    listLessons();
    document.querySelector("header.appbar .tools").append(rsl.ui.contentButton(Modem.addContent, () => {
        listLessons();
        $("lesson").value = scenario.id;
        // a lesson in use that the file replaced starts again
        if (JSON.stringify(Modem.lesson(scenario.id)) !== loadedFrom) load(scenario.id);
    }));
    if (!INSTRUCTOR) document.querySelector("header.appbar .tools").lastElementChild.dataset.min = "advanced";
    $("lesson").onchange = () => load($("lesson").value);
    $("passband").onchange = () => { draw(); saveAddress(); };
    pace.onChange(saveAddress);
    $("pause").onclick = () => { paused = !paused; rsl.ui.setPaused($("pause"), paused); };
    $("pin").onclick = () => {
        tell("pin", { ...model.values });
        pinned = true; generation++; scenario.pin = rsl.ui.formatSettings(model.values, scenario.values); refresh();
    };
    $("unpin").onclick = () => { tell("unpin"); pinned = false; generation++; scenario.pin = "none"; refresh(); };
    $("target").onclick = () => {
        const show = !(pinned && scenario.pin === null);
        tell("target", show);
        pinned = show; generation++; scenario.pin = show ? null : "none";
        refresh();
    };
    /** opens what the address describes, e.g. ?scenario=fec&stage=ber&set=chan.esn0Db:7,link.code:hamming */
    function openAddress() {
        const q = new URLSearchParams(location.search);
        const id = q.get("scenario") ?? q.get("lesson");            // `lesson` is the older name
        $("passband").checked = q.get("passband") === "1";
        // the settings are part of the set-up, so they apply to locked blocks too
        load(Modem.LESSONS.some(l => l.id === id) ? id : "free", {
            changes: Object.fromEntries(Modem.parseSettings(q.get("set") ?? "")),
            lock: q.has("lock") ? Modem.parseIds(q.get("lock"), true) : undefined,
            marked: q.has("highlight") ? Modem.parseIds(q.get("highlight")) : undefined,
            hide: Modem.parseItems(q.get("hide") ?? ""), show: Modem.parseItems(q.get("show") ?? ""),
            keepLevel: true,
        });
        const pin = q.get("pin");
        if (pin !== null) {
            const changes = Object.fromEntries(Modem.parseSettings(pin));
            pinned = pin !== "none";
            if (pinned) tell("pin", { ...scenario.values, ...changes }); else tell("unpin");
            scenario.pin = pin;
        }
        if (model.stages.some(s => s.id === q.get("stage"))) stage = q.get("stage");
        ready = true;
        refresh();
    }
    function stepStage(by) {
        const ids = model.stages.map(s => s.id).filter(id => stageShown(id)), next = ids[(ids.indexOf(stage) + by + ids.length) % ids.length];
        const follow = document.activeElement?.closest("nav");
        select(next);
        if (follow) $(`s-${next}`).focus();
    }
    // a key does nothing when the control it stands for is not on the page at this level
    const stepSpeed = (by) => { if (levels.reached("advanced")) pace.step(by); };
    const compare = (id) => { if (!document.querySelector(".hgroup.compare").hidden) $(id).click(); };
    const KEYS = {
        ArrowLeft: () => stepStage(-1), ArrowRight: () => stepStage(1), " ": () => $("pause").click(),
        "+": () => stepSpeed(1), "=": () => stepSpeed(1), "-": () => stepSpeed(-1),
        s: () => $("controls").querySelector("input:enabled, select:enabled")?.focus(),
        p: () => compare("pin"), u: () => { if (pinned) compare(scenario.pin === null ? "target" : "unpin"); },
        w: () => compare("passband"), o: () => plots.toggle(), h: rsl.ui.nextHint,
        b: () => lay.toggleSidebar(),
        "?": () => { if (levels.reached("advanced")) dialog.showModal(); },
    };
    const dialog = rsl.ui.keysDialog([
        ["← →", "Previous or next block"], ["S", "Go to the block's settings (Tab moves between them, arrows adjust)"],
        ["Enter", "On a slider's value: type a number"], ["Esc", "Leave a setting, or cancel typing"],
        ["Space", "Pause or run"], ["+ -", "Faster or slower time", "advanced"], ["P U", "Keep a copy, remove it or hide the target", "advanced"],
        ["W", "Passband waveform", "advanced"], ["O", "Show or hide the whole-link plots"], ["B", "Show or hide the sidebar"], ["H", "Open the next hint"], ["?", "This list"],
    ], $("keys-button"));
    rsl.ui.keys(KEYS, { dialog });

    rsl.ui.instructorBar(INSTRUCTOR, () => rsl.ui.studentLink({ layout: lay.encode(), ...levels.link() }), {
        solved: rsl.ui.isSolved, reset: () => load($("lesson").value, { keepLevel: true }),
        edit: (on) => { editing = on; showKey(); refresh(); },
        preview: (on) => { preview = on; levels.preview = on; showKey(); relevel(); },
    });
    levels = rsl.ui.levelControl({ levels: rsl.block.LEVELS, instructor: INSTRUCTOR, change: relevel });
    openAddress();
    const clock = rsl.ui.clock({
        time: pace.time, updates: pace.updates, paused: () => paused, run, threaded: host.threaded,
        report: (text) => { if (!settling) $("achieved").textContent = text; },
    });
    window.__modem = { lay, get model() { return model; }, get pinned() { return pinned; }, get frame() { return last; }, threaded: host.threaded, select, load, draw };
})();
