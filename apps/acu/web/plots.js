// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* Canvas plots for the antenna console: analyzer, beacon strip, sky, pattern cut, footprint, belt, constellation. */
(function () {
    const { css, setup: baseSetup } = rsl.ui;

    function setup(canvas) {
        const s = baseSetup(canvas);
        s.ctx.font = "11px system-ui, sans-serif";
        return s;
    }
    const niceStep = (span, target) => {
        const raw = span / target, mag = 10 ** Math.floor(Math.log10(raw)), n = raw / mag;
        return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag;
    };
    const fmt = (v, step) => (Math.abs(v) < step * 1e-6 ? 0 : v).toFixed(Math.min(6, Math.max(0, -Math.floor(Math.log10(step)))));

    function axes(ctx, w, h, xr, yr, o = {}) {
        const m = { l: 46, r: 8, t: 8, b: o.noX ? 8 : 20 }, pw = w - m.l - m.r, ph = h - m.t - m.b;
        const X = (x) => m.l + (x - xr[0]) / (xr[1] - xr[0]) * pw, Y = (y) => m.t + (1 - (y - yr[0]) / (yr[1] - yr[0])) * ph;
        ctx.strokeStyle = css("--grid"); ctx.fillStyle = css("--dim"); ctx.lineWidth = 1;
        const xs = o.xstep || niceStep(xr[1] - xr[0], pw / 80), ys = o.ystep || niceStep(yr[1] - yr[0], ph / 30);
        if (!o.noX) {
            ctx.textAlign = "center"; ctx.textBaseline = "top";
            for (let x = Math.ceil(xr[0] / xs) * xs; x <= xr[1] + xs * 1e-6; x += xs) {
                ctx.beginPath(); ctx.moveTo(X(x), m.t); ctx.lineTo(X(x), m.t + ph); ctx.stroke();
                ctx.fillText(o.xformat ? o.xformat(x) : fmt(x, xs), X(x), m.t + ph + 4);
            }
        }
        ctx.textAlign = "right"; ctx.textBaseline = "middle";
        for (let y = Math.ceil(yr[0] / ys) * ys; y <= yr[1] + ys * 1e-6; y += ys) {
            ctx.beginPath(); ctx.moveTo(m.l, Y(y)); ctx.lineTo(m.l + pw, Y(y)); ctx.stroke(); ctx.fillText(fmt(y, ys), m.l - 4, Y(y));
        }
        ctx.strokeStyle = css("--dim"); ctx.strokeRect(m.l, m.t, pw, ph);
        ctx.save(); ctx.beginPath(); ctx.rect(m.l, m.t, pw, ph); ctx.clip();
        return { X, Y, m, pw, ph, done: () => ctx.restore() };
    }

    function line(ctx, a, xs, ys, color, width = 1.2) {
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
        let pen = false;                                   // a missing (NaN) point breaks the line
        for (let i = 0; i < xs.length; i++) {
            const x = a.X(xs[i]), y = a.Y(ys[i]);
            if (!Number.isFinite(x + y)) { pen = false; continue; }
            pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true;
        }
        ctx.stroke();
    }

    /** trace: {freq (Hz), dbm}; marks: [{lo, hi, label}] drawn as published channel outlines */
    function analyzer(canvas, trace, o) {
        const { ctx, w, h } = setup(canvas);
        const scale = o.span >= 5e6 ? [1e6, "MHz"] : [1e3, "kHz"], base = o.span >= 5e6 ? 0 : Math.round((o.center) / 1e6) * 1e6;
        const xs = Array.from(trace.freq, (f) => (f - base) / scale[0]);
        const a = axes(ctx, w, h, [xs[0], xs[xs.length - 1]], [o.ref - 10 * o.perDiv, o.ref], { ystep: o.perDiv });
        for (const k of o.marks || []) {
            const x0 = a.X((k.lo - base) / scale[0]), x1 = a.X((k.hi - base) / scale[0]);
            if (x1 < a.m.l || x0 > a.m.l + a.pw) continue;
            ctx.fillStyle = css("--mark"); ctx.fillRect(x0, a.m.t + a.ph - 14, x1 - x0, 14);
            if (x1 - x0 > 34) { ctx.fillStyle = css("--dim"); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(k.label, (x0 + x1) / 2, a.m.t + a.ph - 7); }
        }
        line(ctx, a, xs, trace.dbm, css("--accent"));
        ctx.fillStyle = css("--fg"); ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText(`${o.title}   axis ${scale[1]}${base ? ` from ${(base / 1e6).toFixed(0)} MHz` : ""}   dBm/RBW`, a.m.l + 6, a.m.t + 4);
        a.done();
    }

    function strip(canvas, history, predicted) {
        const { ctx, w, h } = setup(canvas);
        if (!history.length) return;
        const top = Math.max(predicted ?? -Infinity, ...history) + 8;
        const low = Math.max(top - 45, Math.min(...history) - 2);
        const a = axes(ctx, w, h, [0, 599], [Math.min(low, top - 6), top], { noX: true });
        if (predicted !== undefined) { ctx.setLineDash([4, 4]); line(ctx, a, [0, 599], [predicted, predicted], css("--warn")); ctx.setLineDash([]); }
        line(ctx, a, history.map((_, i) => 600 - history.length + i), history, css("--good"), 1.5);
        a.done();
        ctx.fillStyle = css("--fg"); ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText(`beacon ${history[history.length - 1].toFixed(2)} dBm (dashed: predicted)`, a.m.l + 6, a.m.t + 4);
    }

    /** points: [{x, y (deg from boresight), label, kind: "selected"|"other"|"truth"}] */
    function sky(canvas, points, o) {
        const { ctx, w, h } = setup(canvas);
        const half = o.half, aspect = w / h;
        const a = axes(ctx, w, h, [-half * aspect, half * aspect], [-half, half]);
        ctx.strokeStyle = css("--accent"); ctx.lineWidth = 1.5; ctx.beginPath();
        const radius = Math.max(2, a.X(o.beamwidth / 2) - a.X(0));
        ctx.arc(a.X(0), a.Y(0), radius, 0, 2 * Math.PI); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(a.X(0) - 8, a.Y(0)); ctx.lineTo(a.X(0) + 8, a.Y(0)); ctx.moveTo(a.X(0), a.Y(0) - 8); ctx.lineTo(a.X(0), a.Y(0) + 8); ctx.stroke();
        for (const p of points) {
            const color = p.kind === "truth" ? css("--bad") : p.kind === "selected" ? css("--warn") : css("--dim");
            ctx.strokeStyle = ctx.fillStyle = color; ctx.beginPath();
            const x = a.X(p.x), y = a.Y(p.y);
            if (p.kind === "truth") { ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x - 4, y + 4); ctx.lineTo(x + 4, y - 4); ctx.stroke(); }
            else { ctx.arc(x, y, 3.5, 0, 2 * Math.PI); ctx.stroke(); }
            if (p.label) { ctx.textAlign = "left"; ctx.textBaseline = "bottom"; ctx.fillText(p.label, x + 5, y - 2); }
        }
        a.done();
    }

    /** dish pattern cut, dB below peak, with the present off-axis angle marked */
    function pattern(canvas, angles, gains, here) {
        const { ctx, w, h } = setup(canvas);
        const a = axes(ctx, w, h, [angles[0], angles[angles.length - 1]], [-50, 18]);
        line(ctx, a, angles, gains, css("--accent"));
        if (here !== undefined) { ctx.setLineDash([3, 3]); line(ctx, a, [here, here], [-50, 2], css("--bad")); ctx.setLineDash([]); }
        a.done();
        ctx.fillStyle = css("--fg"); ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText("dish pattern, dB / deg off axis", a.m.l + 6, a.m.t + 4);
    }

    /** footprint contours [[lat, lon], ...] per level, with the station */
    function map(canvas, contours, site, title) {
        const { ctx, w, h } = setup(canvas);
        const all = contours.flatMap((c) => c.points).filter((p) => Number.isFinite(p[0])).concat([[site.latDeg, site.lonDeg]]);
        const rel = (lon) => ((((lon - site.lonDeg + 180) % 360) + 360) % 360) - 180;
        const lats = all.map((p) => p[0]), lons = all.map((p) => rel(p[1]));
        let [x0, x1, y0, y1] = [Math.min(...lons) - 3, Math.max(...lons) + 3, Math.min(...lats) - 3, Math.max(...lats) + 3];
        const k = Math.cos(site.latDeg * Math.PI / 180), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const half = Math.max((y1 - y0) / 2, (x1 - x0) / 2 * k * h / w);
        const a = axes(ctx, w, h, [cx - half * w / h / k, cx + half * w / h / k], [cy - half, cy + half]);
        for (const c of contours) {
            line(ctx, a, c.points.map((p) => rel(p[1])), c.points.map((p) => p[0]), css("--accent"));
            const seen = c.points.filter((p) => Number.isFinite(p[0]));
            if (seen.length) { ctx.fillStyle = css("--fg"); ctx.textAlign = "center"; ctx.textBaseline = "bottom"; const p = seen[Math.floor(seen.length / 4)]; ctx.fillText(c.label, a.X(rel(p[1])), a.Y(p[0])); }
        }
        ctx.fillStyle = css("--warn"); ctx.beginPath(); ctx.arc(a.X(0), a.Y(site.latDeg), 4, 0, 2 * Math.PI); ctx.fill();
        ctx.fillStyle = css("--fg"); ctx.textAlign = "left"; ctx.textBaseline = "top";
        ctx.fillText(title + "  (lon relative to station)", a.m.l + 6, a.m.t + 4);
        a.done();
    }

    /**
     * The sky the station can use, in true azimuth and elevation: the geostationary belt from horizon to horizon with
     * the Earth below. The antenna sits on the horizon under the meridian and its pointing is a line to (azimuth,
     * elevation), so it stands upright toward the meridian, leans with azimuth and rises with elevation.
     * x is azimuth from the meridian; points below the horizon are behind the Earth.
     * o: {half, meridian, limit (azimuth travel either side), belt: [{x, y}], sats: [{x, y, label, kind, id}],
     *     antenna: {x, y, pol, az, el}, truth?: {x, y}}
     * Returns the satellites' pixel positions for picking.
     */
    function belt(canvas, o) {
        const { ctx, w, h } = setup(canvas);
        const bearing = (x) => `${Math.round((((o.meridian + x) % 360) + 360) % 360)}°`;
        const pw = Math.max(1, w - 54), step = [10, 15, 30, 45].find((s) => 2 * o.half / s <= pw / 42) || 45;
        const a = axes(ctx, w, h, [-o.half, o.half], [-12, 90], { xstep: step, ystep: 15, xformat: bearing });
        const x0 = a.X(0), y0 = a.Y(0);
        // the Earth
        ctx.fillStyle = css("--ground"); ctx.fillRect(a.m.l, y0, a.pw, a.m.t + a.ph - y0);
        ctx.strokeStyle = css("--horizon"); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(a.m.l, y0); ctx.lineTo(a.m.l + a.pw, y0); ctx.stroke();
        ctx.strokeStyle = css("--dim"); ctx.lineWidth = 1; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, a.Y(90)); ctx.stroke(); ctx.setLineDash([]);
        // the belt: solid in the sky, dashed where the Earth hides it
        for (const up of [true, false]) {
            ctx.strokeStyle = up ? css("--grid") : css("--dim"); ctx.lineWidth = up ? 6 : 1; ctx.setLineDash(up ? [] : [3, 4]); ctx.beginPath();
            let pen = false;
            for (const p of o.belt) {
                if ((p.y >= 0) !== up) { pen = false; continue; }
                pen ? ctx.lineTo(a.X(p.x), a.Y(p.y)) : ctx.moveTo(a.X(p.x), a.Y(p.y)); pen = true;
            }
            ctx.stroke();
        }
        ctx.setLineDash([]);
        // the ends of the mount's azimuth travel
        ctx.strokeStyle = css("--bad"); ctx.lineWidth = 1; ctx.setLineDash([6, 4]); ctx.beginPath();
        for (const x of [-o.limit, o.limit]) { ctx.moveTo(a.X(x), y0); ctx.lineTo(a.X(x), a.Y(90)); }
        ctx.stroke(); ctx.setLineDash([]);
        const line_ = (p, color, width, dash = []) => {
            ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(a.X(p.x), a.Y(p.y)); ctx.stroke(); ctx.setLineDash([]);
        };
        if (o.truth) line_(o.truth, css("--bad"), 1, [5, 4]);
        line_(o.antenna, css("--accent"), 2.5);
        const picks = [];
        // labels go above their satellite, or below when a neighbor already has the space; the selected one is drawn last
        let above = -Infinity;
        const ordered = o.sats.filter((s) => s.y >= 0).sort((p, q) => p.x - q.x);
        const below = new Set();
        for (const s of ordered) { if (a.X(s.x) - above < 13 && s.kind !== "selected" && s.y > 8) below.add(s.id); else above = a.X(s.x); }
        for (const s of ordered.sort((p, q) => (p.kind === "selected") - (q.kind === "selected"))) {
            const x = a.X(s.x), y = a.Y(s.y), selected = s.kind === "selected";
            const color = selected ? css("--warn") : s.kind === "dim" ? css("--faint") : css("--fg");
            ctx.fillStyle = ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x, y, selected ? 5 : 3, 0, 2 * Math.PI);
            if (s.kind === "dim") ctx.stroke(); else ctx.fill();
            const low = below.has(s.id) || s.y > 72;            // no room above near the zenith
            ctx.save(); ctx.translate(x + (low ? -2 : 2), y + (low ? 8 : -7)); ctx.rotate(-Math.PI / 3);
            ctx.font = `${selected ? "bold 11px" : "10px"} system-ui, sans-serif`; ctx.textAlign = low ? "right" : "left"; ctx.textBaseline = "middle"; ctx.fillText(s.label, 0, 0); ctx.restore();
            picks.push({ id: s.id, x, y });
        }
        // beam end, with the feed's polarization angle (counter-clockwise from horizontal, seen from behind the dish)
        const tx = a.X(o.antenna.x), ty = a.Y(o.antenna.y), r = o.antenna.pol * Math.PI / 180;
        ctx.strokeStyle = css("--accent"); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(tx, ty, 7, 0, 2 * Math.PI);
        ctx.moveTo(tx - 13 * Math.cos(r), ty + 13 * Math.sin(r)); ctx.lineTo(tx + 13 * Math.cos(r), ty - 13 * Math.sin(r)); ctx.stroke();
        a.done();
        ctx.fillStyle = css("--accent"); ctx.beginPath(); ctx.moveTo(x0 - 9, y0); ctx.lineTo(x0 + 9, y0); ctx.lineTo(x0, y0 - 11); ctx.fill();
        ctx.font = "11px system-ui, sans-serif"; ctx.textBaseline = "top"; ctx.textAlign = "left"; ctx.fillStyle = css("--fg");
        ctx.fillText(`antenna az ${o.antenna.az.toFixed(2)}°, el ${o.antenna.el.toFixed(2)}°`, a.m.l + 6, a.m.t + 4);
        ctx.textAlign = "right"; ctx.fillStyle = css("--dim");
        if (a.pw > 470) ctx.fillText("true azimuth / elevation   red: azimuth limits", a.m.l + a.pw - 6, a.m.t + 4);
        ctx.textBaseline = "bottom"; ctx.fillText("Earth", a.m.l + a.pw - 6, a.m.t + a.ph - 3);
        return picks;
    }

    /** received symbols [i, q, ...] against the ideal points */
    function constellation(canvas, demod, message) {
        const { ctx, w, h } = setup(canvas);
        const lim = 1.7, side = Math.min(w, h), a = axes(ctx, w, h, [-lim * w / side, lim * w / side], [-lim * h / side, lim * h / side], { noX: true, xstep: 1, ystep: 1 });
        if (demod) {
            ctx.fillStyle = css("--accent"); ctx.globalAlpha = 0.55;
            for (let k = 0; k < demod.symbols.length; k += 2) ctx.fillRect(a.X(demod.symbols[k]) - 1, a.Y(demod.symbols[k + 1]) - 1, 2.2, 2.2);
            ctx.globalAlpha = 1; ctx.strokeStyle = css("--warn");
            for (let k = 0; k < demod.ideal.length; k += 2) { ctx.beginPath(); ctx.arc(a.X(demod.ideal[k]), a.Y(demod.ideal[k + 1]), 4, 0, 2 * Math.PI); ctx.stroke(); }
        }
        a.done();
        ctx.fillStyle = css("--fg"); ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.fillText(message, a.m.l + 6, a.m.t + 4);
    }

    window.AcuPlots = { analyzer, strip, sky, pattern, map, belt, constellation };
})();
