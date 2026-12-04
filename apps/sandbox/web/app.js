// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/*
 * The sandbox page: wires the editor, the inspector and the plots to a running graph. The model is in ../src. The graph
 * runs in an engine (in a worker where possible; ?workers=0 keeps it in the page): the page keeps the document, asks
 * for what it is showing and draws the newest picture it was given.
 */
(function () {
    const { $, element, plotCard, showSlot, cardList, fillGrid, onScreen } = rsl.ui, SB = Sandbox;
    const Q = new URLSearchParams(location.search);
    /** instructor mode (?instructor=1): locks are shown but not enforced, and the scenario can be edited and shared */
    const INSTRUCTOR = Q.get("instructor") === "1";
    rsl.ui.header({
        title: "RSL Sandbox", pick: { id: "scenario", label: "Scenario" }, layout: true, pause: true, time: "simulated", compare: true,
        extra: `<button id="reset" title="Start the graph from the beginning" aria-label="Restart"><span class="ic" aria-hidden="true">↻</span><span class="tx">Restart</span></button>`,
        run: `<button id="import" title="Open a scenario file">Import…</button><input type="file" id="file" accept=".json,application/json" hidden>`,
        strip: `<button id="export">Export .json</button>`,
    });
    // the time scale depends on the scenario: by default one update covers about one chunk of its source
    const pace = rsl.ui.pace({ rate: 4, time: 1e-3 });
    let userTime = Q.has("time");

    let scenario, selected = null, selectedEdge = null, editor, paused = false;
    let ready = false, nextId = 1, custom = false, borrowed = false, asLoaded = "", loadedFrom = "";
    const overviewCards = new Map();
    const host = rsl.ui.engine({ factory: "Sandbox.engine", worker: Q.get("workers") !== "0" });
    /** whether the engine has a graph, and whether it has a pinned one */
    let loaded = false, pinned = false;
    /**
     * `last`: the newest picture of the running graph; `generation` changes when what is asked for does. `unmarked`: the
     * editor has yet to show the graph's reference lamps. `unpaced`: the time scale has yet to follow the graph.
     */
    let last = null, generation = 0, settling = false, unmarked = false, unpaced = false;
    /** a change to the running graph; the engine takes these in the order they are made */
    const tell = (method, ...args) => host.call(method, ...args).catch((e) => console.error(e));

    /** an instructor who is showing the ticks that set what students get, or looking at the page as a student does */
    let editing = false, preview = false;
    const marking = () => INSTRUCTOR && editing, privileged = () => INSTRUCTOR && !preview;
    /** the level switch (see packages/ui) */
    let levels;
    const level = () => levels.level;
    const onPage = (item) => SB.atLevel(doc(), scenario.policy, item, level(), scenario.lesson.goal);
    /** the scenario's rules, where "sees" also minds the level */
    const rules = () => { const r = SB.rules(scenario.policy, privileged()); return { ...r, sees: (item) => r.sees(item) && onPage(item) }; };
    const doc = () => scenario.doc;
    const nodeOf = (id) => doc().nodes.find((n) => n.id === id);
    const labelOf = (id) => nodeOf(id)?.label ?? id;
    const issues = () => SB.validate(doc());

    // ------------------------------------------------------------------ running
    /** builds the graph again from the document (after the blocks or wires have changed) */
    /** a run error as this viewer may read it */
    const errorText = (node, message) => SB.errorText(doc(), rules(), node, message);
    const say = (text, bad = true) => { const box = $("problems"); box.textContent = text; box.className = bad ? "err" : ""; };
    function rebuild() {
        const list = issues(), errors = list.filter((i) => i.level === "error");
        say(list.map((i) => `${i.node ? `${labelOf(i.node)}: ` : ""}${i.message}`).join("   "), errors.length > 0);
        loaded = !errors.length && doc().nodes.length > 0;
        const asked = ++generation;
        unmarked = unpaced = loaded;
        host.call("load", loaded ? doc() : null).catch((e) => {
            console.error(e);
            if (asked !== generation) return;
            loaded = false; last = null;
            say(errorText(null, e.message.split("\n")[0].replace(/^Error: /, "")));
            editor.render(); draw();
        });
        if (!loaded) last = null;
        draw();
    }

    // ------------------------------------------------------------------ the editor
    const marks = (id) => {
        const p = scenario.policy, list = issues().filter((i) => i.node === id), worst = list.find((i) => i.level === "error") ?? list[0];
        const ref = rules().sees(`${id}/reading/reference`) && last?.units[id]?.reference;
        const lock = rules().sees(`${id}/reading/lock`) && last?.units[id]?.lock;
        return { highlight: p.highlight.includes(id), locked: p.lock.includes(id), partly: SB.partlyLocked(p, id), hidden: rules().settingsHidden(id),
            issue: worst?.level, message: worst?.message,
            reference: ref ? { level: refLevel(ref.state), text: SB.referenceText(ref) } : lock ? { level: lock.locked ? "good" : "bad", text: lock.text } : null };
    };
    /** how serious a reference state is, as one of the status colors */
    const refLevel = (state) => state === "locked" || state === "gps-locked" ? "good" : state === "no-reference" || state === "muted" || state === "none" ? "bad" : "warn";
    const STATION_TEXT = { "gps-locked": "locked to GPS", holdover: "GPS lost: holdover", "free-running": "free-running oscillator", none: "off: no 10 MHz" };
    /** the lamps of the inspector: the station source's state, and the selected block's */
    function showReference() {
        const set = (id, level, text) => { const e = $(id); if (e) { e.className = `lamp ${level}`; e.textContent = text; } };
        if (!last) return;
        set("ref-status", refLevel(last.station), `10 MHz: ${STATION_TEXT[last.station]}`);
        const { reference: unit, lock } = (selected && last.units[selected]) || {};
        set("unit-status", unit ? refLevel(unit.state) : lock ? (lock.locked ? "good" : "bad") : "", unit ? SB.referenceText(unit) : lock ? lock.text : "");
    }
    function makeEditor() {
        editor = SandboxEditor.create($("canvas"), {
            doc, rules, types: (t) => SB.typeOf(t), selected: () => selected, marks, menu: openMenu,
            // clicking a collapsed box reaches the block inside that has something shown, or else the first
            boxTarget: (ns) => ns.find((n) => scenario.policy.show.some((x) => x.startsWith(`${n.id}/`))) ?? ns[0],
            select: (id) => { if (id !== selected) { selected = id; reselected(); inspector(); } },
            selectEdge: (i) => { selectedEdge = i; },
            changed: (kind, d) => {
                if (kind === "move") return;
                if (kind === "add-edge") addEdge(d);
                else if (kind === "add-osc") addOsc(d);
                else if (kind === "remove-osc") removeOsc(d.index);
                else if (kind === "toggle-group") toggleGroup(d.id);
                else if (kind === "refused") { $("problems").textContent = d.why; $("problems").className = "err"; }
                else if (kind === "remove-edge") removeEdge(d.index);
                else if (kind === "remove-node") removeNode(d.id);
            },
        });
    }

    function structure() {
        rebuild(); editor.render(); inspector(); palette(); author();
    }
    function addEdge({ from, to, port }) {
        const d = doc(), t = SB.typeOf(nodeOf(to).type);
        if (!t || port >= Math.max(1, t.maxIn)) return;
        const keep = d.edges.slice(), r = rules();
        // a wire into an occupied port displaces the one there, which has to be allowed as well
        if (!r.canRewire({ from, to }) || d.edges.some((e) => e.to === to && e.port === port && !r.canRewire(e))) return;
        d.edges = d.edges.filter((e) => !(e.to === to && e.port === port));
        d.edges.push({ from, to, port });
        if (SB.order(d) === null) { d.edges = keep; $("problems").textContent = "That wire would make a loop."; $("problems").className = "err"; return; }
        structure();
    }
    /** wires an oscillator to a unit's oscillator input, in place of the one there; says why it cannot */
    function addOsc({ from, to, input }) {
        const d = doc(), r = rules(), old = (d.osc ?? []).find((e) => e.to === to && e.input === input);
        if (!r.canRewire({ from, to }) || (old && !r.canRewire(old))) return;
        const rest = (d.osc ?? []).filter((e) => !(e.to === to && e.input === input)), edge = input ? { from, to, input } : { from, to };
        const reason = SB.checkOscEdge({ ...d, osc: rest }, edge);
        if (reason) { $("problems").textContent = reason[0].toUpperCase() + reason.slice(1) + "."; $("problems").className = "err"; return; }
        d.osc = [...rest, edge];
        structure();
    }
    function removeOsc(i) {
        const e = (doc().osc ?? [])[i];
        if (!e || !rules().canRewire(e)) return;
        doc().osc.splice(i, 1);
        editor.clearEdge(); structure();
    }
    /** folds a group into one box, or opens it; a sealed group stays shut for students */
    function toggleGroup(id) {
        const g = (doc().groups ?? []).find((x) => x.id === id);
        if (!g) return;
        if (g.sealed && !privileged()) { $("problems").textContent = "That is a black box: only an instructor can open it."; $("problems").className = "err"; return; }
        if (g.collapsed) delete g.collapsed; else g.collapsed = true;
        editor.render(); inspector();
    }
    /** adds a ready-made unit (a library item) as a group, in line after the selected block */
    function addLibrary(itemId, where) {
        const item = SB.LIBRARY.find((i) => i.id === itemId);
        if (!item || !SB.libraryTypes(item).every((t) => rules().canAdd(t))) return;
        const d = doc(), c = editor.center(), from = !where && selected && nodeOf(selected);
        const at = where ?? (from ? { x: from.x + 190, y: from.y } : { x: c.x, y: c.y });
        const r = SB.insertLibrary(d, itemId, at);
        const first = SB.typeOf(nodeOf(r.input).type);
        if (from && SB.typeOf(from.type).out !== "osc" && first.minIn >= 1 && rules().canRewire({ from: from.id, to: r.input })) d.edges.push({ from: from.id, to: r.input, port: 0 });
        selected = r.output;
        structure();
    }
    function removeEdge(i) {
        const e = doc().edges[i];
        if (!e || !rules().canRewire(e)) return;
        doc().edges.splice(i, 1);
        selectedEdge = null; editor.clearEdge(); structure();
    }
    function removeNode(id) {
        if (!rules().canRemove(id, doc().edges)) return;
        const d = doc();
        d.nodes = d.nodes.filter((n) => n.id !== id);
        d.edges = d.edges.filter((e) => e.from !== id && e.to !== id);
        if (d.osc) d.osc = d.osc.filter((e) => e.from !== id && e.to !== id);
        // wires into a block that had several inputs close up
        for (const n of d.nodes) d.edges.filter((e) => e.to === n.id).sort((a, b) => a.port - b.port).forEach((e, k) => { e.port = k; });
        if (d.io) d.io = { inputs: d.io.inputs.filter((x) => x !== id), outputs: d.io.outputs.filter((x) => x !== id) };
        if (selected === id) selected = null;
        structure();
    }
    function addNode(type, where) {
        if (!rules().canAdd(type)) return;
        const t = SB.typeOf(type), d = doc();
        let id;
        do { id = `${type.charAt(0).toLowerCase()}${type.slice(1)}${nextId++}`; } while (nodeOf(id));
        const c = where ?? editor.center(), from = !where && selected && nodeOf(selected);
        const node = { id, type, x: from ? from.x + 190 : c.x, y: from ? from.y + (d.nodes.some((n) => Math.abs(n.x - (from.x + 190)) < 5 && Math.abs(n.y - from.y) < 5) ? 70 : 0) : c.y,
            params: {}, ...(t.extra.length ? { extra: SB.defaultsOf(t.extra) } : {}) };
        d.nodes.push(node);
        // a new block follows the selected one (an oscillator has no signal to follow)
        if (from && SB.typeOf(from.type).out !== "osc" && t.minIn >= 1 && rules().canRewire({ from: from.id, to: id })) d.edges.push({ from: from.id, to: id, port: 0 });
        selected = id;
        structure();
    }

    // ------------------------------------------------------------------ the palette
    function palette() {
        const box = $("palette-list"), text = $("search").value.trim().toLowerCase();
        box.replaceChildren();
        const units = SB.LIBRARY.filter((i) => !text || `${i.label} ${i.id}`.toLowerCase().includes(text));
        if (units.length) {
            box.appendChild(element("h3", "Equipment (ready-made)", "subhead"));
            for (const i of units) {
                const b = element("button", i.label);
                b.type = "button"; b.title = `${i.summary} (${i.parts.length} blocks, as a group)`;
                b.disabled = !SB.libraryTypes(i).every((t) => rules().canAdd(t));
                b.onclick = () => addLibrary(i.id);
                box.appendChild(b);
            }
        }
        for (const cat of SB.categories()) {
            const list = SB.types().filter((t) => t.category === cat && (!text || `${t.label} ${t.type}`.toLowerCase().includes(text)));
            if (!list.length) continue;
            box.appendChild(element("h3", cat, "subhead"));
            for (const t of list) {
                const b = element("button", t.label);
                b.type = "button"; b.title = `${t.type}: ${t.minIn === 0 ? "no input" : t.minIn === t.maxIn ? `${t.minIn} input${t.minIn > 1 ? "s" : ""}` : `${t.minIn} to ${t.maxIn} inputs`}`;
                b.disabled = !rules().canAdd(t.type);
                b.onclick = () => addNode(t.type);
                box.appendChild(b);
            }
        }
    }

    // ------------------------------------------------------------------ the inspector
    const specOf = (p, prefix = "") => ({ ...p, id: prefix + p.name });
    /** the listed signal whose settings are open, as "node/index" */
    let openSignal = null;
    function setLock(item, on) {
        const l = scenario.policy.lock, i = l.indexOf(item);
        if (on && i < 0) l.push(item); else if (!on && i >= 0) l.splice(i, 1);
    }
    function toggle(list, id, on) {
        const l = scenario.policy[list], i = l.indexOf(id);
        if (on && i < 0) l.push(id); else if (!on && i >= 0) l.splice(i, 1);
    }

    function setParam(id, name, value) {
        const n = nodeOf(id), had = Object.hasOwn(n.params, name), before = n.params[name];
        n.params[name] = value;
        say(issues().map((i) => i.message).join("   "), false);
        if (loaded) host.call("setParam", id, name, value).catch((e) => {
            // the graph refused it: the document goes back to what it was
            if (had) n.params[name] = before; else delete n.params[name];
            say(errorText(id, e.message.split("\n")[0].replace(/^Error: /, "")));
            inspector(); record();
        });
        if (SB.typeOf(n.type).usesReference) { unmarked = true; editor.render(); if (name === "reference") inspector(); }
        draw();
    }

    function inspector() {
        const body = $("inspector-body"), n = selected && nodeOf(selected);
        body.replaceChildren();
        $("node-title").textContent = n ? `${labelOf(n.id)}` : "Graph";
        if (!n) {
            body.appendChild(element("p", "Click a block to see its settings and what goes into it and out of it.", "none"));
            linkControls(body);
            referenceControls(body);
            studentsSee(body, ["@in", "@out", "@link", "@reference"]);
            showReference();
            return;
        }
        const t = SB.typeOf(n.type), r = rules(), whole = scenario.policy.lock.includes(n.id);
        if (r.settingsHidden(n.id)) body.appendChild(element("p", "This scenario hides things about this block.", "locked-note"));
        if (whole && !privileged()) { const p = element("p", "", "locked-note"); p.append(rsl.ui.padlock(), "Locked by this scenario"); body.appendChild(p); }
        const actions = element("div"); actions.id = "node-actions";
        if (r.canRemove(n.id, doc().edges)) { const b = element("button", "Remove block"); b.onclick = () => removeNode(n.id); actions.appendChild(b); }
        if (marking()) {
            const p = scenario.policy, redo = () => { editor.render(); palette(); inspector(); showKey(); };
            const grp = n.group && (doc().groups ?? []).find((x) => x.id === n.group);
            if (grp) {
                const fold = element("button", grp.collapsed ? `Open "${grp.label}"` : `Fold "${grp.label}" into one box`);
                fold.onclick = () => toggleGroup(grp.id);
                actions.append(fold, rsl.ui.tick(`Seal "${grp.label}" as a black box`, !!grp.sealed, (on) => { SB.sealGroup(doc(), scenario.policy, grp.id, on); redo(); inspector(); }, "seal-group"));
            }
            actions.append(rsl.ui.tick("Lock this block", p.lock.includes(n.id), (on) => { setLock(n.id, on); redo(); }, "lock-node"),
                rsl.ui.tick("Highlight", p.highlight.includes(n.id), (on) => { toggle("highlight", n.id, on); redo(); }, "highlight-node"));
        }
        body.appendChild(actions);
        const lampItem = t.usesReference ? "reference" : t.oscIn === "reference" ? "lock" : null;
        if (lampItem && r.sees(`${n.id}/reading/${lampItem}`)) { const lamp = element("p"); lamp.id = "unit-status"; body.appendChild(lamp); }
        if (r.canAdd("Gain") || privileged()) {
            const name = document.createElement("input");
            name.type = "text"; name.id = "node-label"; name.value = labelOf(n.id); name.setAttribute("aria-label", "Block name"); name.disabled = whole && !privileged();
            name.onchange = () => { n.label = name.value || undefined; editor.render(); $("node-title").textContent = labelOf(n.id); };
            body.appendChild(name);
        }
        const seen = (p, prefix = "") => r.sees(`${n.id}/setting/${prefix}${p.name}`);
        const list = t.params.filter((p) => seen(p)).map((p) => specOf(p)), design = t.extra.filter((p) => seen(p, "x.")).map((p) => specOf(p, "x."));
        // a unit with an oscillator wired to it runs on that one: its own oscillator's settings do nothing
        const wired = (doc().osc ?? []).some((e) => e.to === n.id && !e.input), unusedNames = wired ? SB.unusedWhenWired(n.type) : [];
        const unused = (id) => unusedNames.includes(id);
        const paramLocked = (id) => !r.canEditParam(n.id, id) || (privileged() && (scenario.policy.lock.includes(n.id) || scenario.policy.lock.includes(`${n.id}.${id}`)));
        const policyOnly = SB.rules(scenario.policy, privileged());
        const more = [...t.params.map((p) => p.name), ...t.extra.map((p) => `x.${p.name}`)]
            .filter((name) => policyOnly.sees(`${n.id}/setting/${name}`) && !onPage(`${n.id}/setting/${name}`)).length;
        const box = document.createElement("div");
        rsl.ui.controls(box, list, {
            value: (id) => n.params[id] ?? t.params.find((p) => p.name === id).default,
            locked: paramLocked, wholeLocked: whole, instructor: marking(), override: privileged(), unused,
            change: (c, v) => { setParam(n.id, c.id, v); showReference(); },
            lockChange: (id, on) => { setLock(`${n.id}.${id}`, on); editor.render(); showKey(); },
        });
        body.appendChild(box);
        if (design.length) {
            body.appendChild(element("div", "Design", "subhead"));
            const ex = document.createElement("div");
            rsl.ui.controls(ex, design, {
                value: (id) => (n.extra ?? SB.defaultsOf(t.extra))[id.slice(2)], locked: paramLocked, wholeLocked: whole, instructor: marking(), override: privileged(),
                change: (c, v) => { n.extra = { ...SB.defaultsOf(t.extra), ...n.extra, [c.id.slice(2)]: v }; structure(); },
                lockChange: (id, on) => { setLock(`${n.id}.${id}`, on); editor.render(); showKey(); },
            });
            body.appendChild(ex);
        }
        if (t.signals && seen({ name: "signals" })) signalList(body, n, paramLocked("signals"), whole);
        const above = levels.more(more, "setting");
        if (above) body.appendChild(above);
        equipmentControls(body, n);
        truthBox(body, n.id);
        if (t.usesLink) linkControls(body);
        if (t.usesReference) referenceControls(body);
        if (loaded) {
            // filled in when the engine answers; by then the inspector may show another block, and this one is gone
            const about = document.createElement("details"); about.id = "about"; about.hidden = true;
            body.appendChild(about);
            host.call("describe", n.id).then((d) => {
                if (!d) return;
                about.append(element("summary", "About this block"), element("p", d.summary ?? ""), ...(d.equations ?? []).map((q) => element("code", q)));
                about.hidden = false;
            }).catch((e) => console.error(e));
        }
        studentsSee(body, [n.id]);
        showReference();
        showTruths();
    }

    /** the signals listed for a block: each with its own settings, and buttons to add and remove them */
    function signalList(body, n, locked, whole) {
        body.appendChild(element("div", "Listed signals", "subhead"));
        const fields = rsl.block.BAND_SIGNAL_PARAMS, list = n.signals ?? [], fixed = locked || (whole && !privileged());
        const change = (next) => { if (next.length) n.signals = next; else delete n.signals; structure(); };
        list.forEach((s, i) => {
            const row = document.createElement("details"), full = rsl.block.fullSignal(s), prefix = `signal${i}.`;
            row.id = `signal-${i}`; row.open = openSignal === `${n.id}/${i}`;
            row.ontoggle = () => { if (row.open) openSignal = `${n.id}/${i}`; };
            row.appendChild(element("summary", `${i + 1}: ${full.kind}, ${+(full.offsetHz / 1e3).toFixed(3)} kHz, ${+full.powerDbm.toFixed(1)} dBm`));
            const box = document.createElement("div");
            rsl.ui.controls(box, fields.map((p) => specOf(p, prefix)), {
                value: (id) => full[id.slice(prefix.length)], locked: () => fixed, wholeLocked: whole, instructor: false, override: privileged(),
                change: (c, v) => change(list.map((x, k) => (k === i ? { ...x, [c.id.slice(prefix.length)]: v } : x))),
                lockChange: () => {},
            });
            row.appendChild(box);
            if (!fixed) {
                const drop = element("button", "Remove signal");
                drop.type = "button"; drop.onclick = () => { openSignal = null; change(list.filter((_, k) => k !== i)); };
                row.appendChild(drop);
            }
            body.appendChild(row);
        });
        if (!list.length) body.appendChild(element("p", "None listed.", "none"));
        if (!fixed) {
            const add = element("button", "Add signal");
            add.type = "button"; add.id = "add-signal";
            // wide and strong enough to be seen: against the band's width, and on a transponder against saturation
            const t = SB.typeOf(n.type), Fs = n.params.Fs ?? t.params.find((p) => p.name === "Fs").default;
            const signal = { kind: "modulated", offsetHz: 0, widthHz: Fs / 20, powerDbm: n.type === "TransponderBlock" ? -10 : -30 };
            add.onclick = () => { openSignal = `${n.id}/${list.length}`; change([...list, signal]); };
            body.appendChild(add);
        }
        if (marking()) body.appendChild(rsl.ui.tick("Lock the signal list", scenario.policy.lock.includes(`${n.id}.signals`), (on) => { setLock(`${n.id}.signals`, on); editor.render(); showKey(); }, "lock-signals"));
    }

    // ------------------------------------------------------------------ true values and what students see
    /** a place for the true values of an owner that this viewer may see; filled as the graph runs */
    function truthBox(body, owner) {
        const box = element("div", "", "truths"); box.dataset.owner = owner;
        body.appendChild(box);
    }
    function showTruths() {
        for (const box of document.querySelectorAll("#inspector-body .truths")) {
            const rows = last?.truths[box.dataset.owner] ?? [];
            rsl.ui.truthTable(box, rows, element("div", "True values", "subhead"));
        }
    }
    const OWNER_LABELS = { "@in": "Graph input column", "@out": "Graph output column", "@link": "Link settings", "@reference": "Station reference" };
    /** the owners shown in the list, with their items as the graph now stands */
    const studentOwners = (ids) => ids.map((owner) => ({ owner, label: ids.length > 1 ? OWNER_LABELS[owner] : "", items: (last?.items[owner] ?? SB.itemsOf(null, doc(), owner)).filter((i) => onPage(i.item)) }));
    const redoStudents = () => { editor.render(); inspector(); draw(); };
    const students = rsl.ui.studentsPanel({
        owners: (ids) => studentOwners(ids), seen: (item) => Sandbox.rules(scenario.policy).sees(item), hidesAll: (owner) => scenario.policy.hide.includes(owner),
        setSeen: (item, on) => Sandbox.setSeen(scenario.policy, item, on), setHideAll: (owner, on) => Sandbox.setHideAll(scenario.policy, owner, on),
        changed: redoStudents,
    });
    /** the instructor's list of what students see, for the selected block or for the graph */
    function studentsSee(body, ids) {
        if (!marking()) return;
        const box = element("div");
        body.appendChild(box);
        students.render(box, ids);
    }

    /** the settings of the equipment the block belongs to, as one unit */
    function equipmentControls(body, n) {
        const g = n.group && (doc().groups ?? []).find((x) => x.id === n.group);
        if (!g || (g.sealed && !privileged())) return;
        // (a matter of the scenario's rules, not of the level: these are few, and the ones the unit is set up with)
        const r = SB.rules(scenario.policy, privileged());
        const targets = (s) => SB.groupTargets(doc(), g.id, s);
        const list = SB.groupSettings(doc(), g.id).filter((s) => targets(s).length && targets(s).every((x) => r.sees(`${x.node}/setting/${x.param}`)));
        if (!list.length) return;
        body.appendChild(element("div", `${g.label} (the whole unit)`, "subhead"));
        for (const s of list) {
            const row = element("label", "", "unit-setting"), input = document.createElement("input"), value = SB.groupValue(doc(), g.id, s);
            input.dataset.setting = s.name;
            input.disabled = targets(s).some((x) => !r.canEditParam(x.node, x.param));
            if (s.type === "bool") { input.type = "checkbox"; input.checked = !!value; } else { input.type = "text"; input.value = String(+Number(value).toPrecision(12)); }
            input.onchange = () => {
                try { SB.setGroupSetting(doc(), g.id, s.name, s.type === "bool" ? input.checked : input.value.trim() === "" ? NaN : Number(input.value)); }
                catch (e) { $("problems").textContent = e.message; $("problems").className = "err"; input.value = String(value); return; }
                structure(); record();
            };
            row.append(element("span", s.unit ? `${s.label} (${s.unit})` : s.label), input);
            body.appendChild(row);
        }
    }

    function linkControls(body) {
        if (!doc().nodes.some((n) => SB.typeOf(n.type)?.usesLink)) return;
        const shown = SB.LINK_PARAMS.filter((s) => rules().sees(`@link/setting/${s.name}`));
        if (!shown.length) return;
        body.appendChild(element("div", "Link (shared by the modem blocks)", "subhead"));
        const box = document.createElement("div"), link = doc().shared.link, p = scenario.policy;
        rsl.ui.controls(box, shown.map((s) => specOf(s, "link.")), {
            value: (id) => link[id.slice(5)] ?? SB.LINK_PARAMS.find((s) => s.name === id.slice(5)).default,
            locked: (id) => p.lock.includes(id) || !rules().canEditLink(id.slice(5)), wholeLocked: false, instructor: marking(), override: privileged(),
            // every part of the receiver has to start over on a new frame format, so the graph is built again
            change: (c, v) => {
                const name = c.id.slice(5), before = link[name];
                link[name] = v;
                try { new Sandbox.LINK_CHECK(link); } catch (e) { link[name] = before; $("problems").textContent = errorText(null, e.message); $("problems").className = "err"; return; }
                rebuild();
            },
            lockChange: (id, on) => { setLock(id, on); showKey(); },
        });
        body.appendChild(box);
        showReference();
    }

    /** the station's 10 MHz source: shown while some block follows it, and changed while the graph runs */
    function referenceControls(body) {
        if (!SB.usesReference(doc())) return;
        const r = rules(), shown = SB.REFERENCE_PARAMS.filter((s) => r.sees(`@reference/setting/${s.name}`));
        const state = r.sees("@reference/reading/state");
        if (!shown.length && !state && !r.sees("@reference/truth/error")) return;
        body.appendChild(element("div", "Station reference (GPS, 10 MHz)", "subhead"));
        if (state) { const lamp = element("p"); lamp.id = "ref-status"; body.appendChild(lamp); }
        const box = document.createElement("div"), p = scenario.policy;
        const value = (name) => doc().shared.reference?.[name] ?? SB.REFERENCE_PARAMS.find((s) => s.name === name).default;
        rsl.ui.controls(box, shown.map((s) => specOf(s, "reference.")), {
            value: (id) => value(id.slice(10)), locked: (id) => p.lock.includes(id) || !rules().canEditReference(id.slice(10)), wholeLocked: false, instructor: marking(), override: privileged(),
            change: (c, v) => {
                const name = c.id.slice(10);
                const shared = (doc().shared.reference ??= {}), had = Object.hasOwn(shared, name), before = shared[name];
                shared[name] = v;
                if (loaded) host.call("setReference", name, v).catch((e) => {
                    if (had) shared[name] = before; else delete shared[name];
                    say(errorText(null, e.message.split("\n")[0].replace(/^Error: /, "")));
                    inspector(); record();
                });
                unmarked = true;
                editor.render(); showReference(); draw();
            },
            lockChange: (id, on) => { setLock(id, on); showKey(); },
        });
        body.appendChild(box);
        truthBox(body, "@reference");
    }

    // ------------------------------------------------------------------ plots
    /** the readings tables of some blocks, as the engine gave them */
    const tables = (list) => list.map(({ id, rows, theirs }) => {
        const other = theirs && new Map(theirs);
        return rsl.ui.readingsTable(rows, { caption: labelOf(id), theirs: other && (([label]) => other.get(label)) });
    });

    function drawOverview(columns) {
        const io = SB.ioOf(doc()), present = new Set();
        for (const [col, ids] of [["in", io.inputs], ["out", io.outputs]]) {
            const column = document.querySelector(`#overview [data-column="${col}"]`), node = ids[0], mine = columns[col];
            // the cards keep their places by what the column would show; one that this viewer may not see is taken out
            if (!folded.on) [0, 1].forEach((k) => {
                const key = `${col}${k}`;
                let card = overviewCards.get(key);
                if (!card) {
                    card = plotCard(column); card.classList.add("plot", k ? "plot-constellation" : "plot-spectrum");
                    column.insertBefore(card, column.querySelector(".readings"));
                    overviewCards.set(key, card);
                }
                const v = mine.views.find((x) => x.id === mine.all[k]);
                card.hidden = !!mine.all[k] && !v;
                showSlot(card, v && { ...v, title: `${labelOf(node)}: ${v.title}` }, v && mine.theirs.find((o) => o.id === v.id));
                if (v) present.add(key);
            });
            column.querySelector("h2").textContent = col === "in" ? `Graph input${ids.length > 1 ? "s" : ""}` : `Graph output${ids.length > 1 ? "s" : ""}`;
            column.querySelector(".readings").replaceChildren(...tables(mine.tables));
        }
    }

    function drawNode(node) {
        const into = $("into"), grid = $("plots");
        const none = () => { $("into-heading").textContent = ""; into.replaceChildren(); grid.replaceChildren(); $("empty").hidden = true; };
        if (!node || !selected || !nodeOf(selected)) {
            none(); $("out-heading").textContent = ""; $("node-readings").hidden = true; return;
        }
        const list = tables(node.tables);
        $("node-readings").hidden = !list.length;
        $("node-readings").replaceChildren(...list);
        // an oscillator has no signal to plot: its panel is its settings
        if (SB.typeOf(nodeOf(selected).type).out === "osc") { none(); $("out-heading").textContent = ""; return; }
        const label = labelOf(selected), inputs = node.into;
        $("into-heading").textContent = inputs.length ? `Into ${label}` : "";
        const views = inputs.flatMap(({ from, views: v }) => v.map((x) => ({ ...x, title: `${inputs.length > 1 ? `from ${labelOf(from)}: ` : ""}${x.title}` })));
        $("into-heading").hidden = !views.length;
        fillGrid(into, views, node.theirsIn);
        $("out-heading").textContent = node.made && !node.out.length ? "" : `Out of ${label}`;
        $("empty").hidden = node.made;
        fillGrid(grid, node.out, node.theirsOut);
    }

    // ------------------------------------------------------------ at expert: every block, and every reading
    const listNodes = cardList($("all-nodes"), (id) => { selected = id; reselected(); editor.render(); inspector(); });
    /** the cards of every block; only those on screen are computed and drawn */
    function nodeCards() {
        if (level() !== "expert" || !loaded) return new Map();
        const ids = order().filter((id) => SB.typeOf(nodeOf(id).type).out !== "osc");
        return new Map([...listNodes(ids, { chosen: selected, label: labelOf })].filter(([, card]) => onScreen(card)));
    }
    /** the main plot of every block */
    function drawNodes(plots) {
        for (const [id, card] of nodeCards()) {
            if (!(id in plots)) continue;
            const [view, other] = plots[id];
            showSlot(card, view && { ...view, title: `${labelOf(id)}: ${view.title}` }, other);
        }
    }
    function drawReadings(all) {
        if (!all) return;
        $("all-readings").replaceChildren(...tables(all.tables), ...(all.truths.length ? [rsl.ui.readingsTable(all.truths, { caption: "True values" })] : []));
    }

    function showSolved(g) {
        const goal = scenario.lesson.goal;
        if (!goal) return rsl.ui.showSolved(null);
        if (!g) return rsl.ui.showSolved("checking");
        const need = goal.minBits;
        // what is still to come: the bits an error rate needs, then the time everything has to stay right
        rsl.ui.showSolved(g.state, need && g.bits < need ? `${Math.floor(100 * g.bits / need)} % of the bits counted` : `held ${(1e3 * g.heldS).toFixed(1)} of ${+(1e3 * goal.holdS).toFixed(1)} ms`);
    }
    /** the engine follows the goal; a scenario without one shows nothing */
    function track() {
        if (!scenario.lesson.goal) rsl.ui.showSolved(null);
        draw();
    }

    const render = rsl.ui.timed("draw", (frame) => {
        showSolved(frame.goal);
        showReference();
        showTruths();
        if (marking()) students.refresh();
        const err = frame.error;
        $("err").hidden = !err;
        if (err) $("err").textContent = `${err.node ? `${labelOf(err.node)}: ` : ""}${errorText(err.node, err.message)}`;
        drawOverview(frame.columns);
        drawNode(frame.node);
        drawReadings(frame.all);
        drawNodes(frame.cards);
    });
    function clearPlots() {
        showSolved(null);
        $("err").hidden = true;
        for (const card of overviewCards.values()) card.style.visibility = "hidden";
        document.querySelectorAll("#overview .readings").forEach((e) => e.replaceChildren());
        drawNode(null);
    }

    /** what the page now shows, for the engine to compute */
    const request = () => ({
        doc: doc(), policy: scenario.policy, level: level(), privileged: privileged(), goal: scenario.lesson.goal ?? null,
        selected: selected && nodeOf(selected) ? selected : null, passband: $("passband").checked, overview: !folded.on,
        cards: [...nodeCards().keys()],
        all: level() === "expert" && loaded && onScreen($("all-readings")) ? order() : null,
        owners: !marking() ? [] : selected && nodeOf(selected) ? [selected] : ["@in", "@out", "@link", "@reference"],
    });
    /** runs the graphs for `seconds` of simulated time, within `budget` ms, and draws them; gives the time run */
    function run(seconds, budget) {
        const asked = generation;
        return host.call("tick", seconds, budget, request()).then(({ got, warming, chunkSeconds, frame }) => {
            if (asked !== generation || !loaded) return null;
            if (warming) {
                // the previous plots stay up until the new graph has settled
                settling = true;
                if (scenario.lesson.goal) rsl.ui.showSolved("checking");
                $("achieved").textContent = `(settling: ${Math.round(100 * warming[0] / warming[1])} %)`;
                setTimeout(draw);
                return null;
            }
            if (settling) { settling = false; $("achieved").textContent = ""; }
            if (!frame) return null;
            if (unpaced) {
                unpaced = false;
                if (chunkSeconds && !userTime) { pace.setDefault(chunkSeconds * pace.updates()); saveAddress(); }
            }
            last = frame;
            if (unmarked) { unmarked = false; editor.render(); }
            render(frame);
            return got;
        });
    }
    /** draws the graphs as they are; asked again while one is under way, it draws once more after it */
    let drawing = false, again = false;
    function draw() {
        if (!loaded) return clearPlots();
        if (drawing) { again = true; return; }
        drawing = true;
        run(0, 70).catch((e) => console.error(e)).finally(() => { drawing = false; if (again) { again = false; draw(); } });
    }
    /** another block is selected: a picture on its way is of the old one */
    function reselected() { generation++; draw(); }
    const requestGlance = rsl.ui.onFrame(() => { if (level() === "expert") draw(); });
    document.addEventListener("scroll", requestGlance, true);       // cards that come into sight, also while paused

    // ------------------------------------------------------------------ the scenario
    const showKey = () => rsl.ui.showKey(scenario.policy.highlight.length, scenario.policy.lock.length, privileged());
    function order() { return SB.order(doc()) ?? doc().nodes.map((n) => n.id); }

    /** `keepLevel` keeps the level chosen in the address; a choice made for one scenario does not carry into the next */
    function load(s, isCustom = false, { keepLevel = !ready } = {}) {
        scenario = s; custom = isCustom; pinned = false; last = null; tell("unpin"); if (ready) userTime = false;
        asLoaded = JSON.stringify(s);      // for the instructor's reset, before anything edits it
        if (!isCustom) loadedFrom = sourceOf(s.id);
        const ids = doc().nodes.map((n) => n.id);
        selected = s.policy.highlight.find((id) => ids.includes(id)) ?? ids.at(-1) ?? null;
        selectedEdge = null;
        $("scenario").value = isCustom ? "custom" : s.id;
        $("unpin").hidden = true;
        levels.lesson({ level: s.policy.level, maxLevel: s.policy.maxLevel }, { keep: keepLevel });
        compareLevel();
        rsl.ui.showTask(s.lesson, INSTRUCTOR); showKey();
        rsl.ui.showSolved(null);
        arrange();
        rebuild(); editor.render(); editor.fit(); inspector(); palette(); author();
        undoStack.reset(snapshot()); historyButtons();
        saveAddress();
    }

    /** the panels of the level in force. A scenario's own layout is shown for it; the person's comes back afterwards */
    function arrange() {
        lay.setAvailable("palette", marking() || SB.paletteAt(scenario.policy, level(), scenario.lesson.goal, scenario.id === "free") || (privileged() && level() !== "basic"));
        lay.setAvailable("author", marking());
        // after what is available, so that the layout of the level places those panels where it says
        lay.setProfile(PROFILES[level()]);
        if (scenario.layout) { lay.use(scenario.layout); borrowed = true; } else if (borrowed) { lay.restore(); borrowed = false; }
    }
    /** after the level, or what the instructor looks at, changed */
    function relevel() {
        generation++; arrange(); showKey(); editor.render(); inspector(); palette(); draw(); saveAddress();
        requestAnimationFrame(() => editor.fit());       // the graph's panel may have another size now
    }
    /** the compare controls come down to basic with a kept copy, so that it can be removed */
    function compareLevel() {
        document.querySelector(".hgroup.compare").dataset.min = pinned ? "basic" : "advanced";
        levels.update();
    }

    // ------------------------------------------------------------------ undo and redo
    /** what undo brings back: the graph and the scenario's rules */
    const snapshot = () => JSON.stringify({ doc: doc(), policy: scenario.policy });
    const undoStack = new SB.History();
    const historyButtons = () => { $("undo").disabled = !undoStack.canUndo; $("redo").disabled = !undoStack.canRedo; };
    /** takes down the graph as it now is, if it changed */
    function record() { if (scenario && undoStack.record(snapshot())) historyButtons(); }
    /** every edit comes from a pointer or a key, so looking after each one catches them all; a drag is one step */
    function watchEdits() {
        for (const type of ["pointerup", "click", "change", "keyup"]) document.addEventListener(type, () => setTimeout(record), true);
    }
    function travel(back) {
        record();
        const s = back ? undoStack.undo() : undoStack.redo();
        if (s === null) return;
        const { doc: d, policy } = JSON.parse(s);
        scenario.doc = d; scenario.policy = policy;
        if (!nodeOf(selected)) selected = null;
        selectedEdge = null; editor.clearEdge(); showKey(); structure(); historyButtons();
    }

    // ------------------------------------------------------------------ copy and paste
    let clip = null;
    /** the blocks that stand or fall with `id`: all of a folded group, or the block alone */
    const together = (id) => {
        const n = nodeOf(id), g = n?.group && doc().groups.find((x) => x.id === n.group);
        return g?.collapsed ? doc().nodes.filter((x) => x.group === g.id).map((x) => x.id) : n ? [id] : [];
    };
    const membersOf = (group) => doc().nodes.filter((n) => n.group === group).map((n) => n.id);
    /** a student may not copy what is hidden from them: the copy would show it */
    const copyable = (ids) => ids.length > 0 && (privileged() || ids.every((id) => !rules().settingsHidden(id) && !doc().groups.some((g) => g.sealed && g.id === nodeOf(id).group)));
    const pasteable = (c) => !!c && c.nodes.every((n) => rules().canAdd(n.type));
    function copy(ids) {
        if (!copyable(ids)) return null;
        return (clip = SB.copyNodes(doc(), ids));
    }
    function paste(c, at) {
        if (!pasteable(c)) return;
        const from = at ?? { x: Math.min(...c.nodes.map((n) => n.x)) + 30, y: Math.max(...c.nodes.map((n) => n.y)) + 90 };
        const ids = SB.pasteNodes(doc(), c, from);
        selected = ids.at(-1);
        structure(); record();
    }
    const duplicate = (ids) => { if (copyable(ids)) paste(SB.copyNodes(doc(), ids)); };

    function removeNodes(ids) { for (const id of ids) removeNode(id); record(); }
    const wiresOf = (ids) => [...doc().edges, ...(doc().osc ?? [])].filter((e) => ids.includes(e.from) !== ids.includes(e.to));
    function disconnect(ids) {
        const gone = new Set(wiresOf(ids).filter((e) => rules().canRewire(e)));
        const d = doc();
        d.edges = d.edges.filter((e) => !gone.has(e));
        if (d.osc) d.osc = d.osc.filter((e) => !gone.has(e));
        for (const n of d.nodes) d.edges.filter((e) => e.to === n.id).sort((a, b) => a.port - b.port).forEach((e, k) => { e.port = k; });
        structure(); record();
    }
    function tidy() { if (!privileged() && scenario.policy.structure === "fixed") return; SB.layout(doc()); editor.render(); editor.fit(); }

    // ------------------------------------------------------------------ the right-click menu
    /** the blocks and ready-made equipment, as menu items that place one at `at` */
    function addItems(at) {
        const units = SB.LIBRARY.map((i) => ({ label: i.label, disabled: !SB.libraryTypes(i).every((t) => rules().canAdd(t)), run: () => { addLibrary(i.id, at); record(); } }));
        const blocks = SB.categories().map((cat) => ({ label: cat, items: SB.types().filter((t) => t.category === cat)
            .map((t) => ({ label: t.label, disabled: !rules().canAdd(t.type), run: () => { addNode(t.type, at); record(); } })) }));
        return [{ label: "Add equipment", items: units }, { label: "Add block", items: blocks }];
    }
    function blockItems(ids, groupId) {
        const g = groupId && doc().groups.find((x) => x.id === groupId), one = ids.length === 1 && nodeOf(ids[0]);
        const members = g ? membersOf(g.id) : [], removable = ids.every((id) => rules().canRemove(id, doc().edges));
        const out = [{ heading: one ? labelOf(one.id) : g.label },
            { label: "Duplicate", keys: "Ctrl+D", disabled: !copyable(ids) || !pasteable(SB.copyNodes(doc(), ids)), run: () => duplicate(ids) },
            { label: "Copy", keys: "Ctrl+C", disabled: !copyable(ids), run: () => copy(ids) }];
        if (one) out.push({ label: "Rename", disabled: !$("node-label") || $("node-label").disabled, run: () => { $("node-label").focus(); $("node-label").select(); } });
        out.push({ label: "Disconnect", disabled: !wiresOf(ids).some((e) => rules().canRewire(e)), run: () => disconnect(ids) },
            { label: "Remove", keys: "Del", disabled: !removable, run: () => removeNodes(ids) });
        if (g) {
            out.push(null, { label: g.collapsed ? `Open "${g.label}"` : `Fold "${g.label}"`, disabled: g.sealed && !privileged(), run: () => { toggleGroup(g.id); record(); } });
            if (one) out.push({ label: `Duplicate "${g.label}"`, disabled: !copyable(members), run: () => duplicate(members) });
        }
        return out;
    }
    function openMenu(target, point, at) {
        let items;
        if (target.node) items = blockItems([target.node], nodeOf(target.node).group);
        else if (target.group) items = blockItems(membersOf(target.group), target.group);
        else if (target.edge !== undefined || target.osc !== undefined) {
            const e = target.edge !== undefined ? doc().edges[target.edge] : doc().osc[target.osc];
            items = [{ heading: `${labelOf(e.from)} → ${labelOf(e.to)}` }, { label: "Remove wire", keys: "Del", disabled: !rules().canRewire(e),
                run: () => { if (target.edge !== undefined) removeEdge(target.edge); else removeOsc(target.osc); record(); } }];
        } else {
            const where = { x: Math.round(point.x / 4) * 4, y: Math.round(point.y / 4) * 4 };
            items = [...addItems(where), { label: "Paste", keys: "Ctrl+V", disabled: !pasteable(clip), run: () => paste(clip, where) }, null,
                { label: "Undo", keys: "Ctrl+Z", disabled: !undoStack.canUndo, run: () => travel(true) },
                { label: "Redo", keys: "Ctrl+Shift+Z", disabled: !undoStack.canRedo, run: () => travel(false) }, null,
                { label: "Tidy", disabled: !privileged() && scenario.policy.structure === "fixed", run: () => { tidy(); record(); } },
                { label: "Fit in view", keys: "F", run: () => editor.fit() }];
        }
        rsl.ui.openMenu(at, items);
    }

    /** the shortcuts with Ctrl (or Cmd); a text field keeps its own */
    function shortcut(e) {
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented || document.querySelector("dialog[open]")) return;
        if (e.target.matches?.("textarea, input:not([type=range], [type=checkbox], [type=radio])")) return;
        const key = e.key.toLowerCase();
        if (key === "z") travel(!e.shiftKey);
        else if (key === "y" && !e.shiftKey) travel(false);
        else if (e.shiftKey) return;
        else if (key === "c" && selected && !String(getSelection())) { if (!copy(together(selected))) return; }
        else if (key === "v" && clip) paste(clip);
        else if (key === "d" && selected) duplicate(together(selected));
        else return;
        e.preventDefault();
    }

    function saveAddress() {
        if (!ready) return;
        const q = new URLSearchParams(location.search);
        pace.write(q);
        levels.write(q);
        const url = SB.address(q.toString(), location.hash, { scenario: scenario.id, custom, instructor: INSTRUCTOR });
        try { history.replaceState(null, "", url); } catch { /* some sandboxes do not allow it */ }
    }

    /** the instructor's tools: they edit the scenario in place */
    function author() {
        $("author").hidden = false;
        if (!INSTRUCTOR) return;
        const s = scenario, l = s.lesson, g = l.goal;
        $("a-title").value = l.title; $("a-task").value = l.task; $("a-background").value = l.background ?? ""; $("a-hints").value = (l.hints ?? []).join("\n");
        $("a-structure").value = s.policy.structure; $("a-palette").checked = s.policy.palette !== null;
        draft = g ? structuredClone(g) : { conditions: [], holdS: 1e-3 };
        $("g-on").value = g ? "on" : "";
        goalEditor();
    }

    // ------------------------------------------------------------------ the goal editor
    /** the goal as the instructor is editing it; it replaces the scenario's only while it is usable */
    let draft = { conditions: [], holdS: 1e-3 };
    const KIND_LABELS = { metric: "reading", errorRate: "error ratio", sync: "frame sync locked", path: "signal passes through",
        source: "input comes from", setting: "setting is one of", refLocked: "10 MHz locked" };
    const METRIC_LABELS = { powerDbm: "power (dBm)", paprDb: "peak / average (dB)", merDb: "MER (dB)", cnDb: "carrier / noise (dB)" };
    /** the fields of each kind of condition: [name, label, type] */
    const FIELDS = {
        metric: [["node", "block", "node"], ["metric", "reading", "metric"], ["op", "above or below", "op"], ["value", "value", "number"], ["bandwidthHz", "noise bandwidth in Hz (carrier / noise only; blank: one symbol rate)", "number"]],
        errorRate: [["node", "error meter", "node"], ["max", "largest error ratio", "number"]],
        sync: [["node", "frame sync", "node"]],
        path: [["from", "from", "node"], ["to", "to", "node"], ["through", "through (names, with commas)", "names"]],
        source: [["node", "block", "node"], ["port", "input number, from 0", "number"], ["from", "comes from", "node"]],
        setting: [["target", "block.setting, link.setting or reference.setting", "text"], ["in", "allowed values, with commas", "values"]],
        refLocked: [["node", "unit", "node"]],
    };
    /** a new condition of a kind, filled in as far as it can be from the selected block */
    function fresh(kind) {
        const c = { kind };
        for (const [name, , type] of FIELDS[kind]) {
            if (type === "node") c[name] = selected ?? doc().nodes[0]?.id ?? "";
            else if (type === "metric") c[name] = "powerDbm";
            else if (type === "op") c[name] = "<";
            else if (type === "names" || type === "values") c[name] = [];
            else if (type === "text") c[name] = "";
            else if (name === "bandwidthHz") continue;                // optional: left out until it is set
            else c[name] = name === "value" ? NaN : 0;
        }
        return c;
    }
    const number = (text) => text.trim() === "" ? NaN : Number(text);
    const value = (text) => { const t = text.trim(); return t === "true" ? true : t === "false" ? false : t !== "" && Number.isFinite(Number(t)) ? Number(t) : t; };
    const list = (text) => text.split(",").map((x) => x.trim()).filter(Boolean);
    function field(c, [name, label, type]) {
        let e;
        if (type === "node" || type === "metric" || type === "op") {
            e = document.createElement("select");
            const options = type === "node" ? doc().nodes.map((n) => [n.id, `${labelOf(n.id)} (${n.id})`])
                : type === "metric" ? SB.METRICS.map((m) => [m, METRIC_LABELS[m]]) : [["<", "below"], [">", "above"]];
            for (const [v, text] of options) e.add(new Option(text, v));
            e.value = c[name];
        } else {
            e = document.createElement("input"); e.type = "text"; e.placeholder = label;
            e.value = Array.isArray(c[name]) ? c[name].join(", ") : c[name] === undefined || Number.isNaN(c[name]) ? "" : c[name];
        }
        e.setAttribute("aria-label", label); e.title = label;
        e.onchange = () => {
            if (name === "bandwidthHz" && Number.isNaN(number(e.value))) delete c[name];
            else c[name] = type === "number" ? number(e.value) : type === "names" ? list(e.value) : type === "values" ? list(e.value).map(value) : e.value;
            applyGoal();
        };
        return e;
    }
    function goalEditor() {
        const on = $("g-on").value === "on";
        $("goal-edit").hidden = !on; $("g-errors").textContent = "";
        $("g-rows").replaceChildren(...draft.conditions.map((c, i) => {
            const row = element("div", "", "condition"), remove = element("button", "Remove");
            remove.onclick = () => { draft.conditions.splice(i, 1); goalEditor(); applyGoal(); };
            row.append(element("b", KIND_LABELS[c.kind] ?? c.kind), ...(FIELDS[c.kind] ?? []).map((f) => field(c, f)), remove);
            return row;
        }));
        $("g-hold").value = Number.isNaN(draft.holdS) ? "" : draft.holdS;
        $("g-bits").value = draft.minBits ?? "";
        if (on) $("g-errors").textContent = SB.checkGoal(doc(), draft).join("; ");
    }
    /** takes the draft into the scenario if it is usable, and says what is wrong if not */
    function applyGoal() {
        const l = scenario.lesson;
        if ($("g-on").value !== "on") { delete l.goal; $("g-errors").textContent = ""; track(); return; }
        const wrong = SB.checkGoal(doc(), draft);
        $("g-errors").textContent = wrong.join("; ");
        if (wrong.length) return;
        l.goal = structuredClone(draft); track();
    }
    function authorEvents() {
        const edit = () => {
            const l = scenario.lesson;
            l.title = $("a-title").value; l.task = $("a-task").value; l.background = $("a-background").value || undefined;
            l.hints = $("a-hints").value.split("\n").map((x) => x.trim()).filter(Boolean);
            rsl.ui.showTask(l, true);
        };
        for (const id of ["a-title", "a-task", "a-background", "a-hints"]) $(id).onchange = edit;
        for (const kind of SB.CONDITION_KINDS) $("g-kind").add(new Option(KIND_LABELS[kind], kind));
        $("g-on").onchange = () => { goalEditor(); applyGoal(); };
        $("g-add").onclick = () => { draft.conditions.push(fresh($("g-kind").value)); goalEditor(); };
        $("g-hold").onchange = () => { draft.holdS = number($("g-hold").value); applyGoal(); };
        $("g-bits").onchange = () => { const t = $("g-bits").value; if (t.trim() === "") delete draft.minBits; else draft.minBits = number(t); applyGoal(); };
        $("a-structure").onchange = () => { scenario.policy.structure = $("a-structure").value; arrange(); palette(); inspector(); };
        $("a-palette").onchange = () => { scenario.policy.palette = $("a-palette").checked ? [...new Set(doc().nodes.map((n) => n.type))] : null; arrange(); palette(); };
    }

    // ------------------------------------------------------------------ the header
    function listScenarios() {
        $("scenario").replaceChildren(...SB.builtinList().map(({ id, title }) => new Option(title, id)), new Option("Shared scenario", "custom"));
    }
    /** a built-in scenario as the content files have it, as text, to see whether a file changed the one in use */
    const sourceOf = (id) => JSON.stringify(SB.builtin(id));
    function contentLoaded() {
        listScenarios();
        if (!custom && sourceOf(scenario.id) !== loadedFrom) load(SB.builtin(scenario.id));
        else $("scenario").value = custom ? "custom" : scenario.id;
    }
    const folded = rsl.ui.collapse({ button: $("collapse"), target: $("overview"), key: "rsl-sandbox-overview", change: () => draw() });
    function header() {
        listScenarios();
        // the engine has to know what the page knows
        const adder = rsl.ui.contentButton((file, name) => { SB.addContent(file, name); tell("addContent", file, name); }, contentLoaded);
        document.querySelector("header.appbar .tools").append(adder);
        pace.onChange(() => { userTime = true; saveAddress(); });
        $("scenario").onchange = () => { if ($("scenario").value !== "custom") load(SB.builtin($("scenario").value)); else if (custom) load(scenario, true); };
        $("passband").onchange = draw;
        $("search").oninput = palette;
        $("pause").onclick = () => { paused = !paused; rsl.ui.setPaused($("pause"), paused); };
        $("reset").onclick = () => { generation++; unpaced = true; tell("reset"); draw(); };
        $("pin").onclick = () => {
            if (!loaded) return;
            host.call("pin", doc()).then(() => { pinned = true; $("unpin").hidden = false; compareLevel(); draw(); }, (e) => console.error(e));
        };
        $("unpin").onclick = () => { pinned = false; tell("unpin"); $("unpin").hidden = true; compareLevel(); draw(); };
        $("tidy").onclick = tidy;
        $("undo").onclick = () => travel(true); $("redo").onclick = () => travel(false);
        document.addEventListener("keydown", shortcut);
        $("fit").onclick = () => editor.fit();
        $("zoom-in").onclick = () => editor.zoom(1.25); $("zoom-out").onclick = () => editor.zoom(0.8);
        $("remove").onclick = () => { if (selectedEdge !== null) removeEdge(selectedEdge); else if (selected) removeNode(selected); };

        rsl.ui.instructorBar(INSTRUCTOR, () => SB.link(location.href.split("#")[0].split("?")[0], handedOut()), {
            solved: rsl.ui.isSolved, reset: () => load(JSON.parse(asLoaded), custom, { keepLevel: true }),
            edit: (on) => { editing = on; relevel(); },
            preview: (on) => { preview = on; levels.preview = on; relevel(); },
        });
        levels = rsl.ui.levelControl({ levels: SB.LEVELS, instructor: INSTRUCTOR, change: relevel });
        if (!INSTRUCTOR) $("import").dataset.min = adder.dataset.min = "advanced";
        if (INSTRUCTOR) {
            $("export").onclick = () => {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(new Blob([SB.toJson(handedOut())], { type: "application/json" }));
                a.download = `${scenario.id}.rsl-scenario.json`; a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            };
        }
        $("import").onclick = () => $("file").click();
        $("file").onchange = async () => {
            const f = $("file").files[0];
            if (!f) return;
            try {
                const s = await SB.decode(await f.text());
                // the address carries the scenario from here on, so that a reload keeps it
                try { history.replaceState(null, "", `${location.search}#s=${await SB.encode(s)}`); } catch { /* not remembered */ }
                load(s, true);
            } catch (e) { $("problems").textContent = `Could not open the file: ${e.message}`; $("problems").className = "err"; }
            $("file").value = "";
        };
    }

    // ------------------------------------------------------------------ the keyboard
    function step(by) {
        const ids = order(); if (!ids.length) return;
        const next = ids[(Math.max(0, ids.indexOf(selected)) + by + ids.length) % ids.length];
        selected = next; reselected(); editor.render(); inspector();
    }
    // a key does nothing when the control it stands for is not on the page at this level
    const stepSpeed = (by) => { if (levels.reached("advanced")) pace.step(by); };
    const compare = (id) => { if (!document.querySelector(".hgroup.compare").hidden) $(id).click(); };
    const KEYS = {
        ArrowLeft: () => step(-1), ArrowRight: () => step(1), " ": () => $("pause").click(),
        s: () => $("inspector-body").querySelector("input:enabled, select:enabled")?.focus(),
        p: () => compare("pin"), u: () => { if (pinned) compare("unpin"); },
        w: () => compare("passband"), o: () => folded.toggle(), h: rsl.ui.nextHint, f: () => editor.fit(),
        Delete: () => { if (selectedEdge !== null) removeEdge(selectedEdge); else if (selected) removeNode(selected); },
        "+": () => stepSpeed(1), "-": () => stepSpeed(-1),
        b: () => lay.toggleSidebar(),
        "?": () => { if (levels.reached("advanced")) dialog.showModal(); },
    };
    const dialog = rsl.ui.keysDialog([
        ["← →", "Previous or next block, in signal order"], ["S", "Go to the block's settings (Tab moves between them, arrows adjust)"],
        ["Enter", "On a slider's value: type a number"], ["Esc", "Leave a setting, or cancel typing"], ["Del", "Remove the selected block or wire"],
        ["Ctrl+Z", "Undo"], ["Ctrl+Shift+Z", "Redo (also Ctrl+Y)"], ["Ctrl+C Ctrl+V", "Copy the selected block or folded group, and paste it"], ["Ctrl+D", "Duplicate it"], ["Right-click", "Menu for a block, a wire or the canvas"],
        ["Space", "Pause or run"], ["+ -", "Faster or slower", "advanced"], ["P U", "Keep a copy, remove it", "advanced"], ["W", "Passband waveform", "advanced"], ["F", "Fit the graph in view"],
        ["O", "Show or hide the whole-graph plots"], ["B", "Show or hide the sidebar"], ["H", "Open the next hint"], ["?", "This list"],
    ], $("keys-button"));

    // ------------------------------------------------------------------ the layout: sidebar and widgets (see packages/ui)
    const one = (...tabs) => ({ groups: [{ tabs }] }), row = (...groups) => ({ groups: groups.map(([id, w = 1]) => ({ tabs: [id], w })) });
    const aside = [one("task"), one("palette"), one("inspector"), one("author")];
    const FULL = ["task", "palette", "inspector", "author", "graph", "out", "overview", "into"];
    /** the widgets and layouts of each level; advanced keeps the layout under the page's own name */
    const PROFILES = {
        basic: { name: "basic", widgets: FULL, defaults: { zones: { aside, content: [one("graph"), row(["into"], ["out"]), one("overview")] } }, presets: {} },
        advanced: {
            name: "", widgets: FULL, defaults: { zones: { aside, content: [one("graph"), one("overview"), one("into"), one("out")] } },
            presets: {
                "Graph and plots side by side": { zones: { aside, content: [one("graph"), row(["into"], ["out"]), one("overview")] } },
                "Plots only": { sidebar: { collapsed: true }, zones: { aside, content: [one("overview"), row(["into"], ["out"])] }, hidden: ["graph"] },
                "Everything in tabs": { zones: { aside: [one("task", "palette", "inspector", "author")], content: [one("graph"), one("overview", "into", "out")] } },
            },
        },
        expert: {
            name: "expert", widgets: [...FULL, "readings", "nodes"],
            defaults: { sidebar: { width: 280 }, zones: { aside, content: [one("graph"), row(["into"], ["out"]), one("nodes"), one("overview"), one("readings")] } },
            presets: { "Every block first": { sidebar: { width: 280 }, zones: { aside, content: [one("nodes"), one("graph"), row(["into"], ["out"]), one("overview"), one("readings")] } } },
        },
    };
    function makeLayout() {
        const widgets = [
            { id: "task", title: "Task", el: rsl.ui.taskCard(), zone: "aside" },
            { id: "palette", title: "Blocks", el: $("palette-card"), zone: "aside" },
            { id: "inspector", title: "Block settings", el: $("inspector"), zone: "aside" },
            { id: "author", title: "Scenario (instructor)", el: $("author"), zone: "aside" },
            { id: "graph", title: "Graph", el: $("graph"), zone: "content", fill: "#canvas" },
            { id: "overview", title: "Whole graph", el: $("w-overview"), zone: "content" },
            { id: "into", title: "Into the block", el: $("w-into"), zone: "content" },
            { id: "out", title: "Out of the block", el: $("w-out"), zone: "content" },
        ];
        $("author").hidden = !INSTRUCTOR;
        widgets.push({ id: "readings", title: "All readings", el: $("w-readings"), zone: "content" },
            { id: "nodes", title: "All blocks", el: $("w-nodes"), zone: "content" });
        const l = rsl.ui.layout({
            page: "sandbox", main: document.querySelector("main"), aside: $("aside"), content: $("content"), widgets, instructor: INSTRUCTOR,
            defaults: PROFILES.advanced.defaults,
            redraw: () => { if (scenario) draw(); },
        });
        l.mountMenu($("layout-button"));
        l.setAvailable("author", false);          // the instructor's tools show while editing; their fields stay in the page
        document.addEventListener("rsl-layout", (e) => { if (e.detail.byHand) borrowed = false; });
        return l;
    }
    /** the scenario as it is handed out: with the layout and the levels the instructor chose */
    function handedOut() {
        const s = withLayout(), chosen = levels.link();
        return { ...s, policy: { ...s.policy, ...(chosen.level && { level: chosen.level }), ...(chosen.max && { maxLevel: chosen.max }) } };
    }
    /** the scenario with the layout the instructor chose to include (or none) */
    function withLayout() {
        if (lay.shared) scenario.layout = { ...lay.get(), max: null }; else delete scenario.layout;
        return scenario;
    }

    // ------------------------------------------------------------------ start
    const lay = makeLayout();
    rsl.content.apply(SB.addContent);
    makeEditor(); header(); authorEvents(); watchEdits();
    rsl.ui.keys(KEYS, { dialog });
    async function open() {
        let s = null, isCustom = false;
        try { s = await SB.fromAddress(location.hash); isCustom = !!s; }
        catch (e) { $("problems").textContent = `Could not open the shared scenario: ${e.message}`; $("problems").className = "err"; }
        if (!s) { const id = Q.get("scenario"); s = SB.builtin(SB.builtinList().some((x) => x.id === id) ? id : "link"); }
        if (isCustom) s.id = s.id || "custom";
        load(s, isCustom);
        ready = true;
    }
    rsl.ui.clock({
        time: pace.time, updates: pace.updates, paused: () => paused || !loaded, run, threaded: host.threaded,
        report: (text) => { if (!settling) $("achieved").textContent = text; },
    });
    window.addEventListener("hashchange", () => { if (location.hash.startsWith("#s=")) open(); });
    open();
    window.__sandbox = { lay, get scenario() { return scenario; }, get loaded() { return loaded; }, get pinned() { return pinned; }, get frame() { return last; }, get selected() { return selected; }, threaded: host.threaded, load, draw, addNode, addEdge, removeNode,
        select: (id) => { selected = id; reselected(); editor.render(); inspector(); } };
})();
