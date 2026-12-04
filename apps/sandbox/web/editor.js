// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// @ts-check
/* The graph editor: blocks as boxes on an SVG canvas, wires between their ports. It edits a graph document and says what
 * changed; it knows nothing about running the graph. */
(function (root) {
    const NS = "http://www.w3.org/2000/svg";
    const W = 156, H = 46, PORT = 6;
    const el = (tag, attrs = {}, text) => {
        const e = document.createElementNS(NS, tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
        if (text !== undefined) e.textContent = text;
        return e;
    };

    /**
     * h: {doc(), rules(), types(type), selected(), select(id | null), selectEdge(i | null), changed(kind, detail),
     *     marks(id) -> {highlight, locked, partly, hidden, issue, reference},
     *     menu({node} | {group} | {edge} | {osc} | {}, where in the document, where on the screen)}
     * kinds of change: "move", "add-edge", "remove-edge", "remove-node", "add-osc" ({from, to}), "remove-osc" ({index}),
     * "refused" ({why}: a wire ended on the wrong kind of input)
     * Signal wires join round ports; oscillator wires join diamonds, which sit at the top of a block (input) and at the
     * right (output), and the two kinds do not connect to each other.
     */
    function create(svg, h) {
        const view = { x: 0, y: 0, k: 1 };
        let drag = null, wire = null, selectedEdge = null, selectedOsc = null;
        svg.innerHTML = `<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--panel)"/><rect width="2" height="6" fill="var(--grid)"/></pattern></defs>`;
        const scene = svg.appendChild(el("g"));
        const layers = { groups: scene.appendChild(el("g")), edges: scene.appendChild(el("g")), nodes: scene.appendChild(el("g")), wire: scene.appendChild(el("g")) };
        svg.setAttribute("tabindex", "0");

        const apply = () => scene.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.k})`);
        const toDoc = (e) => { const r = svg.getBoundingClientRect(); return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k }; };
        const node = (id) => h.doc().nodes.find(n => n.id === id);
        const portsIn = (n) => {
            const t = h.types(n.type), have = h.doc().edges.filter(e => e.to === n.id).length;
            if (!t || t.maxIn === 0) return 0;
            return Math.min(t.maxIn, Math.max(t.minIn, have + (t.maxIn > 1 ? 1 : 0), 1), 8);
        };
        const inPos = (n, port) => { const c = portsIn(n); return { x: n.x, y: n.y + H * (port + 1) / (c + 1) }; };
        const outPos = (n) => ({ x: n.x + W, y: n.y + H / 2 });
        // the oscillator ports: an oscillator comes out at the right, and goes in at the top
        // (a block with both an oscillator input and a 10 MHz reference input has the oscillator at the left and the reference at the right)
        const oscInPos = (n, input) => {
            const t = h.types(n.type), count = t ? (t.oscIn ? 1 : 0) + (t.refIn ? 1 : 0) + (t.dcIn ? 1 : 0) : 1;
            const slot = input === "dc" ? (t.oscIn ? 1 : 0) + (t.refIn ? 1 : 0) : input === "ref" ? (t.oscIn ? 1 : 0) : 0;
            return { x: n.x + (count > 1 ? W * (slot + 1) / (count + 1) : W / 2), y: n.y };
        };
        /** a wire from an oscillator output (right) to an oscillator input (top): it leaves sideways and arrives from above */
        const oscCurve = (a, b) => { const d = Math.max(30, Math.abs(b.y - a.y) / 2 + 20); return `M${a.x},${a.y} C${a.x + d},${a.y} ${b.x},${b.y - d} ${b.x},${b.y}`; };
        const diamond = (x, y, r, attrs) => el("path", { d: `M${x},${y - r} L${x + r},${y} L${x},${y + r} L${x - r},${y} Z`, ...attrs });
        const curve = (a, b) => { const d = Math.max(30, Math.abs(b.x - a.x) / 2); return `M${a.x},${a.y} C${a.x + d},${a.y} ${b.x - d},${b.y} ${b.x},${b.y}`; };

        function render() {
            const doc = h.doc(), sel = h.selected();
            layers.groups.replaceChildren(); layers.edges.replaceChildren(); layers.nodes.replaceChildren();
            // a collapsed group is one box where its first block was; its blocks still run
            const boxes = new Map();
            for (const g of doc.groups) {
                const ns = g.collapsed ? doc.nodes.filter(n => n.group === g.id) : [];
                if (ns.length) boxes.set(g.id, { g, ns, x: Math.min(...ns.map(n => n.x)), y: Math.min(...ns.map(n => n.y)) });
            }
            const boxOf = (id) => { const n = node(id); return n && n.group ? boxes.get(n.group) : undefined; };
            // groups: a frame around their nodes
            for (const g of doc.groups) {
                const ns = doc.nodes.filter(n => n.group === g.id);
                if (!ns.length || boxes.has(g.id)) continue;
                const x0 = Math.min(...ns.map(n => n.x)) - 14, y0 = Math.min(...ns.map(n => n.y)) - 26;
                const x1 = Math.max(...ns.map(n => n.x + W)) + 14, y1 = Math.max(...ns.map(n => n.y + H)) + 14;
                layers.groups.append(el("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: 8, fill: "none", stroke: "var(--line)", "stroke-dasharray": "4 4" }),
                    el("text", { x: x0 + 8, y: y0 + 16, fill: "var(--dim)", "font-size": 11, "letter-spacing": ".05em", style: "text-transform:uppercase" }, g.label));
                const fold = el("text", { x: x1 - 10, y: y0 + 16, fill: "var(--dim)", "font-size": 13, "text-anchor": "end", style: "cursor:pointer" }, g.sealed ? "🔒" : "⤡ fold");
                fold.onpointerdown = (ev) => { ev.stopPropagation(); h.changed("toggle-group", { id: g.id }); };
                fold.append(el("title", {}, "Show this group as one box"));
                layers.groups.append(fold);
            }
            doc.edges.forEach((e, i) => {
                const a = node(e.from), b = node(e.to);
                if (!a || !b) return;
                const ba = boxOf(e.from), bb = boxOf(e.to);
                if (ba && ba === bb) return;                      // inside a collapsed group
                const start = ba ? { x: ba.x + W, y: ba.y + H / 2 } : outPos(a), end = bb ? { x: bb.x, y: bb.y + H / 2 } : inPos(b, e.port);
                const d = curve(start, end), on = selectedEdge === i;
                const g = el("g", { class: "edge" });
                g.dataset.edge = i;
                const hit = el("path", { d, fill: "none", stroke: "transparent", "stroke-width": 12, style: "cursor:pointer" });
                hit.onpointerdown = (ev) => { ev.stopPropagation(); selectedEdge = i; selectedOsc = null; h.select(null); h.selectEdge(i); render(); svg.focus(); };
                g.append(el("path", { d, fill: "none", stroke: on ? "var(--accent)" : "var(--dim)", "stroke-width": on ? 3 : 1.6 }), hit);
                layers.edges.append(g);
            });
            (doc.osc ?? []).forEach((e, i) => {
                const a = node(e.from), b = node(e.to);
                if (!a || !b) return;
                const oa = boxOf(e.from), ob = boxOf(e.to);
                if (oa && oa === ob) return;
                const d = oscCurve(oa ? { x: oa.x + W, y: oa.y + H / 2 } : outPos(a), ob ? { x: ob.x + W / 2, y: ob.y } : oscInPos(b, e.input)), on = selectedOsc === i, g = el("g", { class: "edge osc" });
                g.dataset.oscWire = i;
                const hit = el("path", { d, fill: "none", stroke: "transparent", "stroke-width": 12, style: "cursor:pointer" });
                hit.onpointerdown = (ev) => { ev.stopPropagation(); selectedEdge = null; selectedOsc = i; h.select(null); h.selectEdge(null); render(); svg.focus(); };
                g.append(el("path", { d, fill: "none", stroke: on ? "var(--accent)" : e.input === "ref" ? "var(--good, #3a9)" : e.input === "dc" ? "var(--bad, #c54)" : "var(--key)", "stroke-width": on ? 3 : 1.8, "stroke-dasharray": e.input ? "2 4" : "7 4" }), hit);
                layers.edges.append(g);
            });
            for (const n of doc.nodes) if (!boxOf(n.id)) layers.nodes.append(drawNode(n, n.id === sel));
            for (const b of boxes.values()) layers.nodes.append(drawBox(b, b.ns.some(n => n.id === sel)));
            apply();
        }

        /** a collapsed group: one box for the blocks inside */
        function drawBox(b, selected) {
            const g = el("g", { transform: `translate(${b.x} ${b.y})`, style: "cursor:grab" });
            g.dataset.box = b.g.id;
            const marks = b.ns.map(n => h.marks(n.id)), bad = marks.some(m => m.issue === "error"), key = marks.some(m => m.highlight);
            const stroke = selected ? "var(--accent)" : bad ? "var(--bad)" : key ? "var(--key)" : "var(--line)";
            g.append(el("rect", { width: W, height: H, rx: 6, fill: "var(--panel)", stroke, "stroke-width": selected || key || bad ? 2.5 : 1.5, "stroke-dasharray": b.g.sealed ? "" : "6 3" }),
                el("text", { x: 10, y: 19, fill: "var(--fg)", "font-size": 12, "font-weight": 600, "pointer-events": "none" }, b.g.label.length > 18 ? b.g.label.slice(0, 17) + "…" : b.g.label),
                el("text", { x: 10, y: 35, fill: "var(--dim)", "font-size": 10, "pointer-events": "none" }, b.g.sealed ? "sealed: a black box" : `${b.ns.length} blocks inside`),
                el("circle", { cx: 0, cy: H / 2, r: PORT, fill: "var(--bg)", stroke: "var(--dim)", "stroke-width": 1.5, "pointer-events": "none" }),
                el("circle", { cx: W, cy: H / 2, r: PORT, fill: "var(--accent)", stroke: "var(--panel)", "pointer-events": "none" }));
            const open = el("text", { x: W - 8, y: 17, fill: "var(--dim)", "font-size": 13, "text-anchor": "end", style: "cursor:pointer" }, b.g.sealed ? "🔒" : "⤢");
            open.onpointerdown = (ev) => { ev.stopPropagation(); h.changed("toggle-group", { id: b.g.id }); };
            open.append(el("title", {}, b.g.sealed ? "Sealed: only an instructor can open it" : "Show the blocks inside"));
            g.append(open);
            g.onpointerdown = (e) => {
                if (e.target === open) return;
                e.stopPropagation(); selectedEdge = null; selectedOsc = null; const target = h.boxTarget ? h.boxTarget(b.ns) : b.ns[0]; h.select(target.id); h.selectEdge(null);
                const p = toDoc(e);
                // dragging moves the blocks inside together
                drag = { ids: b.ns.map(n => n.id), start: p, orig: b.ns.map(n => ({ x: n.x, y: n.y })), moved: false, id: b.ns[0].id, dx: 0, dy: 0, group: true };
                svg.setPointerCapture(e.pointerId); svg.focus(); render();
            };
            return g;
        }

        function drawNode(n, selected) {
            const t = h.types(n.type), m = h.marks(n.id), g = el("g", { transform: `translate(${n.x} ${n.y})`, style: "cursor:grab" });
            g.dataset.id = n.id;
            const stroke = selected ? "var(--accent)" : m.issue === "error" ? "var(--bad)" : m.highlight ? "var(--key)" : "var(--line)";
            g.append(el("rect", { width: W, height: H, rx: 6, fill: m.locked ? "url(#hatch)" : "var(--panel)", stroke, "stroke-width": selected || m.highlight || m.issue ? 2.5 : 1 }));
            const label = (n.label ?? n.id) + (m.highlight ? " ★" : "");
            g.append(el("text", { x: 10, y: 19, fill: "var(--fg)", "font-size": 12, "font-weight": 600, "pointer-events": "none" }, label.length > 22 ? label.slice(0, 21) + "…" : label),
                el("text", { x: 10, y: 35, fill: "var(--dim)", "font-size": 10, "pointer-events": "none" }, (t ? t.label : n.type) + (m.hidden ? " (settings hidden)" : "")));
            if (m.locked || m.partly) g.append(el("text", { x: W - 8, y: 17, fill: "var(--dim)", "font-size": 11, "text-anchor": "end", "pointer-events": "none" }, m.locked ? "🔒" : "🔓"));
            if (m.issue) g.append(el("title", {}, m.message ?? ""));
            // a lamp for a block that takes the station reference
            if (m.reference) {
                const lamp = el("circle", { cx: W - 10, cy: H - 11, r: 4.5, fill: `var(--${m.reference.level})` });
                lamp.append(el("title", {}, m.reference.text));
                g.append(lamp);
            }
            const c = portsIn(n);
            for (let p = 0; p < c; p++) {
                const pos = inPos(n, p), dot = el("circle", { cx: pos.x - n.x, cy: pos.y - n.y, r: PORT, fill: "var(--bg)", stroke: "var(--dim)", "stroke-width": 1.5, style: "cursor:crosshair" });
                dot.dataset.port = p; dot.dataset.node = n.id;
                g.append(dot);
            }
            const out = outPos(n), start = (osc) => (e) => {
                e.stopPropagation(); if (!h.rules().canRewire({ from: n.id, to: "" })) return;
                wire = { from: n.id, to: toDoc(e), osc }; svg.setPointerCapture(e.pointerId); drawWire();
            };
            if (t && t.oscOut) {
                const o = diamond(out.x - n.x, out.y - n.y, PORT + 1, { fill: "var(--key)", stroke: "var(--panel)", style: "cursor:crosshair" });
                o.onpointerdown = start(true);
                if (t.oscOut === "ref10") o.setAttribute("fill", "var(--good, #3a9)");
                if (t.oscOut === "dc") o.setAttribute("fill", "var(--bad, #c54)");
                o.append(el("title", {}, t.oscOut === "ref10" ? "10 MHz reference output" : t.oscOut === "dc" ? "DC output" : "oscillator output"));
                g.append(o);
            }
            if (!t || t.out !== "osc") {
                const o = el("circle", { cx: out.x - n.x, cy: out.y - n.y, r: PORT, fill: "var(--accent)", stroke: "var(--panel)", style: "cursor:crosshair" });
                o.onpointerdown = start(false);
                g.append(o);
            }
            if (t && t.oscIn) {
                const pos = oscInPos(n), dot = diamond(pos.x - n.x, 0, PORT + 1, { fill: "var(--bg)", stroke: "var(--key)", "stroke-width": 1.5, style: "cursor:crosshair" });
                dot.dataset.osc = "in"; dot.dataset.node = n.id;
                dot.append(el("title", {}, "oscillator input"));
                g.append(dot);
            }
            if (t && t.refIn) {
                const pos = oscInPos(n, "ref"), dot = diamond(pos.x - n.x, 0, PORT + 1, { fill: "var(--bg)", stroke: "var(--good, #3a9)", "stroke-width": 1.5, style: "cursor:crosshair" });
                dot.dataset.osc = "in"; dot.dataset.input = "ref"; dot.dataset.node = n.id;
                dot.append(el("title", {}, "10 MHz reference input"));
                g.append(dot);
            }
            if (t && t.dcIn) {
                const pos = oscInPos(n, "dc"), dot = diamond(pos.x - n.x, 0, PORT + 1, { fill: "var(--bg)", stroke: "var(--bad, #c54)", "stroke-width": 1.5, style: "cursor:crosshair" });
                dot.dataset.osc = "in"; dot.dataset.input = "dc"; dot.dataset.node = n.id;
                dot.append(el("title", {}, "DC input"));
                g.append(dot);
            }
            g.onpointerdown = (e) => {
                if (e.target.dataset.port !== undefined) return;
                e.stopPropagation(); selectedEdge = null; selectedOsc = null; h.select(n.id); h.selectEdge(null);
                const p = toDoc(e);
                drag = { id: n.id, dx: p.x - n.x, dy: p.y - n.y, moved: false };
                svg.setPointerCapture(e.pointerId); svg.focus(); render();
            };
            return g;
        }

        function drawWire() {
            layers.wire.replaceChildren();
            if (!wire) return;
            layers.wire.append(el("path", { d: curve(outPos(node(wire.from)), wire.to), fill: "none", stroke: wire.osc ? "var(--key)" : "var(--accent)", "stroke-width": 2, "stroke-dasharray": "5 4", "pointer-events": "none" }));
        }

        // the right button opens the menu, and starts no drag, wire or pan
        svg.addEventListener("pointerdown", (e) => { if (e.button === 2) e.stopPropagation(); }, true);
        svg.oncontextmenu = (e) => {
            e.preventDefault();
            const hit = (sel) => e.target.closest?.(sel);
            const n = hit("g[data-id]"), box = hit("g[data-box]"), edge = hit("g[data-edge]"), osc = hit("g[data-osc-wire]");
            const target = n ? { node: n.dataset.id } : box ? { group: box.dataset.box } : edge ? { edge: Number(edge.dataset.edge) } : osc ? { osc: Number(osc.dataset.oscWire) } : {};
            const p = toDoc(e);
            selectedEdge = target.edge ?? null; selectedOsc = target.osc ?? null;
            h.select(target.node ?? (target.group ? h.doc().nodes.find((x) => x.group === target.group)?.id : null) ?? null);
            h.selectEdge(selectedEdge); render(); svg.focus();
            // (from the keyboard there is no pointer: the menu goes to the middle of the canvas)
            const r = svg.getBoundingClientRect(), at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            h.menu(target, p, at);
        };
        svg.onpointermove = (e) => {
            if (drag && drag.group) {
                const p = toDoc(e), dx = Math.round((p.x - drag.start.x) / 4) * 4, dy = Math.round((p.y - drag.start.y) / 4) * 4;
                drag.ids.forEach((id, i) => { const n = node(id); n.x = drag.orig[i].x + dx; n.y = drag.orig[i].y + dy; });
                drag.moved = true; render();
            } else if (drag) {
                const n = node(drag.id), p = toDoc(e);
                n.x = Math.round((p.x - drag.dx) / 4) * 4; n.y = Math.round((p.y - drag.dy) / 4) * 4; drag.moved = true; render();
            } else if (wire) { wire.to = toDoc(e); drawWire(); }
            else if (view.pan) { view.x = view.pan.x + e.clientX - view.pan.sx; view.y = view.pan.y + e.clientY - view.pan.sy; apply(); }
        };
        svg.onpointerup = (e) => {
            if (drag) { if (drag.moved) h.changed("move", { id: drag.id }); drag = null; }
            else if (wire) {
                const target = document.elementFromPoint(e.clientX, e.clientY);
                const data = (target && /** @type {HTMLElement} */ (target).dataset) || {}, to = data.node, osc = wire.osc;
                const from = wire.from; wire = null; drawWire();
                if (to && to !== from && h.rules().canRewire({ from, to })) {
                    // an oscillator goes to an oscillator input and a signal to a signal input: nothing else connects
                    if (osc && data.osc === "in") h.changed("add-osc", data.input ? { from, to, input: data.input } : { from, to });
                    else if (!osc && data.port !== undefined) h.changed("add-edge", { from, to, port: Number(data.port) });
                    else h.changed("refused", { why: osc ? "An oscillator or reference connects to a diamond at the top of a block (an oscillator or 10 MHz reference input), not to a signal input."
                        : "A signal connects to a signal input (a round port on the left of a block), not to an oscillator input." });
                }
            }
            if (view.pan) view.pan = null;
        };
        svg.onpointerdown = (e) => {
            selectedEdge = null; selectedOsc = null; h.select(null); h.selectEdge(null); render(); svg.focus();
            view.pan = { x: view.x, y: view.y, sx: e.clientX, sy: e.clientY }; svg.setPointerCapture(e.pointerId);
        };
        svg.onwheel = (e) => {
            e.preventDefault();
            const r = svg.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, k = Math.max(0.3, Math.min(2.5, view.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
            view.x = mx - (mx - view.x) * k / view.k; view.y = my - (my - view.y) * k / view.k; view.k = k; apply();
        };
        svg.onkeydown = (e) => {
            if (e.key !== "Delete" && e.key !== "Backspace") return;
            e.preventDefault();
            if (selectedOsc !== null) { const i = selectedOsc; selectedOsc = null; h.changed("remove-osc", { index: i }); }
            else if (selectedEdge !== null) { const i = selectedEdge; selectedEdge = null; h.changed("remove-edge", { index: i }); }
            else if (h.selected()) h.changed("remove-node", { id: h.selected() });
        };
        const fit = () => {
            const ns = h.doc().nodes;
            if (!ns.length) { view.x = 20; view.y = 20; view.k = 1; apply(); return; }
            const r = svg.getBoundingClientRect(), x0 = Math.min(...ns.map(n => n.x)) - 30, y0 = Math.min(...ns.map(n => n.y)) - 40;
            const x1 = Math.max(...ns.map(n => n.x + W)) + 30, y1 = Math.max(...ns.map(n => n.y + H)) + 30;
            view.k = Math.max(0.3, Math.min(1.2, Math.min(r.width / (x1 - x0), r.height / (y1 - y0))));
            view.x = -x0 * view.k + (r.width - (x1 - x0) * view.k) / 2; view.y = -y0 * view.k + (r.height - (y1 - y0) * view.k) / 2; apply();
        };
        const zoom = (f) => { const r = svg.getBoundingClientRect(), k = Math.max(0.3, Math.min(2.5, view.k * f)), mx = r.width / 2, my = r.height / 2; view.x = mx - (mx - view.x) * k / view.k; view.y = my - (my - view.y) * k / view.k; view.k = k; apply(); };
        /** a free place in the middle of what is shown */
        const center = () => { const r = svg.getBoundingClientRect(); return { x: (r.width / 2 - view.x) / view.k - W / 2, y: (r.height / 2 - view.y) / view.k - H / 2 }; };
        return { render, fit, zoom, center, clearEdge: () => { selectedEdge = null; selectedOsc = null; } };
    }
    /** @type {any} */ (root).SandboxEditor = { create, W, H };
})(window);
