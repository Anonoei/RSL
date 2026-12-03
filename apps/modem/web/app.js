// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The modem page: wires the settings, plots and readings to a running link. The model is in model.js. */
(function () {
    const { $, element, padlock, keepFocus, plotCard, showView, fillGrid } = rsl.ui;
    const WARM = 32;                                   // steps run before the first picture, so the loops have settled
    let model, pinned = null, stage = "shaper", paused = false, highlight = new Set(), goal, tracker = null;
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
    /** the level the address or the instructor asked for (null: the lesson's own), and the lesson in use */
    let asked = null, lesson = {};
    const level = () => asked ?? lesson.level ?? "basic";
    const onPage = (item) => Modem.atLevel(item, { level: level(), lesson, values: model.values, locks: model.locks, show: see.show });
    /** allowed to the viewer, whatever the level */
    const allowed = (item) => rsl.block.sees(see, item, INSTRUCTOR);
    const sees = (item) => allowed(item) && onPage(item), viewer = { sees }, all = { sees: () => true };
    let showLevel = () => {};

    /** the models that have not yet run long enough to be shown */
    const cold = () => [model, pinned].filter(m => m && m.steps < WARM);
    /** warms the models up a slice at a time, then draws them */
    const warm = rsl.ui.warmer({
        label: "settling the link", pending: () => cold().length > 0, step: () => cold()[0].run(1),
        progress: () => [[model, pinned].reduce((a, m) => a + (m ? Math.min(m.steps, WARM) : 0), 0), WARM * (pinned ? 2 : 1)],
        report: (text) => { $("achieved").textContent = text; }, done: () => draw(),
    });
    function stageButtons() {
        const restore = keepFocus(document.querySelector("nav.stages"));
        for (const side of ["tx", "channel", "rx"]) {
            const box = $(`side-${side}`);
            box.querySelectorAll("button, span").forEach(e => e.remove());
            model.stages.filter(s => s.side === side).forEach((s, i) => {
                if (i) box.appendChild(element("span", "→"));
                box.appendChild(rsl.ui.stageButton({
                    id: `s-${s.id}`, label: s.label, pressed: s.id === stage, off: model.isOff(s.id, { sees: allowed }), highlighted: highlight.has(s.id),
                    locked: model.locked(s.id), someLocked: model.controlsFor(s.id, all).some(c => model.locked(c.id)),
                    onclick: () => select(s.id),
                }));
            });
        }
        restore();
    }

    /** a small labeled checkbox that redraws what the markers show */
    const tick = (label, checked, change, id) => rsl.ui.tick(label, checked, on => { change(on); stageButtons(); controls(); showKey(); saveAddress(); }, id);
    const mark = (set, id, on) => { if (on) set.add(id); else set.delete(id); };

    function controls() {
        const box = $("controls"), restore = keepFocus(box); box.innerHTML = "";
        const list = model.controlsFor(stage, viewer), has = model.controlsFor(stage, all).length > 0;
        // a block that is hidden as a whole, with none of its settings allowed back, says so; single hidden items do not
        const hidden = !INSTRUCTOR && see.hide.includes(stage) && !see.show.some(x => x.startsWith(`${stage}/setting/`));
        if (hidden) box.appendChild(element("p", "This lesson hides things about this block.", "locked-note"));
        if (INSTRUCTOR) {
            const marks = element("div", "", "marks"), s = model.stages.find(x => x.id === stage);
            if (list.length) marks.appendChild(tick("Lock this block", model.locked(stage), on => model.setLock(stage, on), "lock-stage"));
            marks.appendChild(tick("Highlight this block", highlight.has(s.id), on => mark(highlight, s.id, on), "highlight-stage"));
            box.appendChild(marks);
        } else if (model.locked(stage) && has) {
            const note = element("p", "", "locked-note");
            note.append(padlock(), "Locked by this lesson");
            box.appendChild(note);
        }
        const more = model.controlsFor(stage, { sees: allowed }).length - list.length;
        rsl.ui.controls(box, list, {
            value: id => model.values[id], locked: id => model.locked(id), wholeLocked: model.locked(stage), instructor: INSTRUCTOR,
            change: (c, v) => {
                const rebuilt = model.set(c.id, v);
                if (rebuilt) refresh();
                else { stageButtons(); clock.markDirty(); draw(); saveAddress(); }
            },
            lockChange: (id, on) => { model.setLock(id, on); stageButtons(); showKey(); saveAddress(); },
        });
        if (!has) box.appendChild(element("p", "Nothing to set at this stage.", "none"));
        if (more > 0) box.appendChild(element("p", `${more} more setting${more > 1 ? "s" : ""} at a higher level.`, "none"));
        const d = model.describe(stage), s = model.stages.find(x => x.id === stage);
        $("stage-name").textContent = s.label;
        $("stage-heading").textContent = `At this stage: ${s.label}`;
        $("stage-note").replaceChildren(element("p", d ? d.summary : ""), ...((d && d.equations) || []).map(eq => element("code", eq)));
        restore();
        showTruths();
        studentsSee();
    }

    /** the stage's true values that this viewer may see; they change as the link runs */
    const showTruths = () => rsl.ui.truthTable($("truths"), model.truths(stage, viewer), element("h3", "True values", "subhead"));

    /** the owners in the instructor's list: the stage shown and the whole link, with their items as the link now stands */
    const studentOwners = () => [[stage, `This block: ${model.stages.find(s => s.id === stage).label}`], ["@link", "Whole link"]]
        .map(([owner, label]) => ({ owner, label, items: model.items(owner).filter(i => onPage(i.item)) }));
    /** the instructor's list of what students see */
    const students = rsl.ui.studentsPanel({
        owners: () => studentOwners(), seen: (item) => rsl.block.sees(see, item), hidesAll: (owner) => see.hide.includes(owner),
        setSeen: (item, on) => rsl.block.setSeen(see, item, on), setHideAll: (owner, on) => rsl.block.setHideAll(see, owner, on),
        changed: () => { stageButtons(); controls(); draw(); saveAddress(); },
    });
    const studentsSee = () => { if (INSTRUCTOR) students.render($("students-box")); };

    function drawOverview() {
        const mine = model.overview(viewer), theirs = pinned ? pinned.overview(viewer) : [];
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
    function drawStatus() {
        const theirs = pinned ? new Map(pinned.stats(viewer).map(([, value, , item]) => [item, value])) : null, groups = new Map();
        for (const [label, value, group, item] of model.stats(viewer)) {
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

    /** says in the task card whether the lesson's goal is met right now */
    function showSolved() {
        if (!goal) return rsl.ui.showSolved(null);
        if (cold().includes(model)) return rsl.ui.showSolved("checking");
        const { state, heldS } = tracker.update(), bits = model.blocks.ber.stats.bits;
        // what is still to come: the bits an error rate needs, then the time everything has to stay right
        rsl.ui.showSolved(state, goal.minBits && bits < goal.minBits ? `${Math.floor(100 * bits / goal.minBits)} % of the bits counted`
            : `held ${(1e3 * heldS).toFixed(1)} of ${+(1e3 * goal.holdS).toFixed(1)} ms`);
    }

    const draw = rsl.ui.timed("draw", drawNow);
    function drawNow() {
        showSolved();
        if (cold().length) { warm(); return; }          // the previous plots stay up until the new link has settled
        if (!plots.on) drawOverview();
        drawStatus();
        showTruths();
        if (INSTRUCTOR) students.refresh();
        const opts = { passband: $("passband").checked, sees };
        const views = model.views(stage, opts);
        const other = pinned && pinned.stages.some(s => s.id === stage) ? pinned.views(stage, opts) : [];
        // "nothing yet" is for a stage that has made no plots, not for one whose plots are hidden
        $("empty").hidden = views.length > 0 || model.views(stage, { ...opts, ...all }).length > 0;
        fillGrid($("plots"), views, other);
    }
    const requestDraw = rsl.ui.onFrame(() => draw());
    /** the "Hide plots" of the whole link; the readings stay */
    const plots = rsl.ui.collapse({ button: $("collapse"), target: $("overview"), key: "rsl-modem-overview", change: () => draw() });
    const advance = rsl.ui.timed("step slice", (t) => { model.advance(t); if (pinned) pinned.advance(t); });

    // ------------------------------------------------------------ the layout: sidebar and widgets (see packages/ui)
    function makeLayout() {
        const widgets = [
            { id: "task", title: "Task", el: rsl.ui.taskCard(), zone: "aside" },
            { id: "settings", title: "Block settings", el: $("w-settings"), zone: "aside" },
            { id: "overview", title: "Whole link", el: $("w-overview"), zone: "content" },
            { id: "stage", title: "This block", el: $("w-stage"), zone: "content" },
        ];
        const one = (...tabs) => ({ groups: [{ tabs }] });
        const asked = rsl.ui.layoutModel.decode(new URLSearchParams(location.search).get("layout") ?? "", widgets);
        const lay = rsl.ui.layout({
            page: "modem", main: document.querySelector("main"), aside: $("aside"), content: $("content"), widgets, initial: asked ?? undefined, instructor: INSTRUCTOR,
            defaults: { zones: { aside: [one("task"), one("settings")], content: [one("overview"), one("stage")] } },
            presets: {
                "Plots only": { sidebar: { collapsed: true }, zones: { aside: [one("task"), one("settings")], content: [one("overview"), one("stage")] } },
                "Task and settings in tabs": { zones: { aside: [one("task", "settings")], content: [one("overview"), one("stage")] } },
                "Whole link beside the block": { sidebar: { collapsed: false }, zones: { aside: [one("task"), one("settings")], content: [{ groups: [{ tabs: ["overview"] }, { tabs: ["stage"] }] }] } },
            },
            redraw: () => { if (model) requestDraw(); },
        });
        lay.mountMenu($("layout-button"));
        // a changed layout is no longer the one in the address
        document.addEventListener("rsl-layout", (e) => { if (e.detail.byHand && !INSTRUCTOR) { const q = new URLSearchParams(location.search); if (q.has("layout")) { q.delete("layout"); rsl.ui.writeAddress(q); } } });
        return lay;
    }

    function refresh() { stageButtons(); controls(); draw(); $("unpin").hidden = !pinned; saveAddress(); }
    function select(id) { stage = id; refresh(); }

    const showKey = () => rsl.ui.showKey(highlight.size, model.locks.length, INSTRUCTOR);
    const showTask = (l) => rsl.ui.showTask(l, INSTRUCTOR);

    /** writes what is on screen into the address, leaving out what the scenario starts with, so that it can be shared */
    function saveAddress() {
        if (!ready) return;
        const q = new URLSearchParams(location.search);
        for (const name of ["scenario", "lesson", "stage", "set", "pin", "lock", "highlight", "hide", "show", "level", "passband", "speed"]) q.delete(name);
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
        // pin: absent = the scenario's own run A, "none" = removed, otherwise the settings A was pinned with
        if (scenario.pin !== null) q.set("pin", scenario.pin);
        if ($("passband").checked) q.set("passband", "1");
        if (asked && asked !== (lesson.level ?? "basic")) q.set("level", asked);
        pace.write(q);
        rsl.ui.writeAddress(q);
    }

    /** opens a scenario; `changes` are settings on top of its own, `lock` and `marked` replace its lists, and
     * `hide` and `show` are the instructor's choices of what students see */
    let loadedFrom = "";
    function load(id, { changes = {}, lock, marked, hide = [], show = [], level: chosen = null } = {}) {
        see = { hide: [...hide], show: [...show] };
        const l = Modem.lesson(id);
        loadedFrom = JSON.stringify(l);
        lesson = l; asked = chosen; showLevel(level());
        model = Modem.create({ ...l.live, ...changes }, { lock: lock ?? l.lock, override: INSTRUCTOR }); pinned = l.a ? Modem.create(l.a) : null;
        stage = model.stages.some(s => s.id === l.stage) ? l.stage : "shaper";
        highlight = new Set(marked ?? l.highlight); goal = l.goal; tracker = goal ? model.tracker(goal) : null;
        // the default time is fast enough to count the bits a goal asks for
        pace.setDefault(Math.max(1e-4, model.paceFor(goal)));
        scenario = { id, stage, values: Modem.valuesFor(l.live), lock: l.lock, highlight: l.highlight, pin: null };
        $("lesson").value = id; showTask(l); showKey();
        refresh();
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
    $("lesson").onchange = () => load($("lesson").value);
    $("passband").onchange = () => { draw(); saveAddress(); };
    pace.onChange(saveAddress);
    $("pause").onclick = () => { paused = !paused; rsl.ui.setPaused($("pause"), paused); };
    $("pin").onclick = () => {
        pinned = Modem.create({ ...model.values }); scenario.pin = rsl.ui.formatSettings(model.values, scenario.values); refresh();
    };
    $("unpin").onclick = () => { pinned = null; scenario.pin = "none"; refresh(); };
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
            level: rsl.block.isLevel(q.get("level")) ? q.get("level") : null,
        });
        const pin = q.get("pin");
        if (pin !== null) {
            const changes = Object.fromEntries(Modem.parseSettings(pin));
            pinned = pin === "none" ? null : Modem.create({ ...scenario.values, ...changes });
            scenario.pin = pin;
        }
        if (model.stages.some(s => s.id === q.get("stage"))) stage = q.get("stage");
        ready = true;
        refresh();
    }
    function stepStage(by) {
        const ids = model.stages.map(s => s.id), next = ids[(ids.indexOf(stage) + by + ids.length) % ids.length];
        const follow = document.activeElement?.closest("nav");
        select(next);
        if (follow) $(`s-${next}`).focus();
    }
    const stepSpeed = (by) => pace.step(by);
    const KEYS = {
        ArrowLeft: () => stepStage(-1), ArrowRight: () => stepStage(1), " ": () => $("pause").click(),
        "+": () => stepSpeed(1), "=": () => stepSpeed(1), "-": () => stepSpeed(-1),
        s: () => $("controls").querySelector("input:enabled, select:enabled")?.focus(),
        p: () => $("pin").click(), u: () => { if (pinned) $("unpin").click(); },
        w: () => $("passband").click(), o: () => plots.toggle(), h: rsl.ui.nextHint,
        b: () => lay.toggleSidebar(),
        "?": () => dialog.showModal(),
    };
    const dialog = rsl.ui.keysDialog([
        ["← →", "Previous or next block"], ["S", "Go to the block's settings (Tab moves between them, arrows adjust)"],
        ["Enter", "On a slider's value: type a number"], ["Esc", "Leave a setting, or cancel typing"],
        ["Space", "Pause or run"], ["+ -", "Faster or slower time"], ["P U", "Pin as A, remove A"],
        ["W", "Passband waveform"], ["O", "Show or hide the whole-link plots"], ["B", "Show or hide the sidebar"], ["H", "Open the next hint"], ["?", "This list"],
    ], $("keys-button"));
    rsl.ui.keys(KEYS, { dialog });

    rsl.ui.instructorBar(INSTRUCTOR, () => rsl.ui.studentLink({ layout: lay.encode() }),
        { solved: rsl.ui.isSolved, reset: () => load($("lesson").value, { level: asked }) });
    showLevel = rsl.ui.levelPicker(INSTRUCTOR, { levels: rsl.block.LEVELS, change: (v) => { asked = v; refresh(); } });
    openAddress();
    const clock = rsl.ui.clock({
        time: pace.time, updates: pace.updates, slice: () => model.stepSeconds / 4,
        paused: () => paused, busy: () => cold().length > 0,
        advance, draw, report: (text) => { $("achieved").textContent = text; },
    });
    window.__modem = { lay, get model() { return model; }, get pinned() { return pinned; }, select, load, draw };
})();
