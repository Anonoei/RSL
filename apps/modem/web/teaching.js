// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/*
 * Views that show how something works, worked out from plain arrays: symbols and waveforms as [i, q, ...], points as the
 * constellation's [i, q, ...]. Nothing here knows the link.
 */
(function (root) {
    const line = (id, title, xlabel, ylabel, series, more = {}) => ({ id, type: "line", title, xlabel, ylabel, series, ...more });
    const rms = (x) => { let p = 0; for (let k = 0; k < x.length; k++) p += x[k] * x[k]; return Math.sqrt(2 * p / x.length) || 1; };
    /** the ideal point nearest to (i, q), with the squared distances to it and to the next one */
    function decide(points, i, q) {
        let best = Infinity, next = Infinity, di = 0, dq = 0;
        for (let c = 0; c < points.length; c += 2) {
            const d = (i - points[c]) ** 2 + (q - points[c + 1]) ** 2;
            if (d < best) { next = best; best = d; di = points[c]; dq = points[c + 1]; }
            else if (d < next) next = d;
        }
        return { di, dq, best, next };
    }
    const levelsOf = (points, axis) => [...new Set(Array.from(points).filter((_, k) => k % 2 === axis).map((v) => Math.round(v * 1e6) / 1e6))].sort((a, b) => a - b);
    /** whether every pairing of an I level and a Q level is a point, so that I alone decides its own bits */
    const square = (points) => levelsOf(points, 0).length * levelsOf(points, 1).length === points.length / 2;

    /** how I is spread about the points it was decided as, with the Gaussian of the same spread */
    function noiseHistogram(symbols, points, bins = 81) {
        const r = rms(symbols), n = symbols.length / 2, groups = new Map();
        const lim = Math.max(...levelsOf(points, 0).map(Math.abs)) + 0.8, width = 2 * lim / bins;
        const x = Float64Array.from({ length: bins }, (_, k) => -lim + (k + 0.5) * width), y = new Float64Array(bins), fit = new Float64Array(bins);
        for (let k = 0; k < n; k++) {
            const i = symbols[2 * k] / r, q = symbols[2 * k + 1] / r, { di } = decide(points, i, q), key = di.toFixed(6);
            const g = groups.get(key) ?? groups.set(key, { count: 0, sum: 0, squares: 0 }).get(key);
            g.count++; g.sum += i; g.squares += i * i;
            const b = Math.floor((i + lim) / width);
            if (b >= 0 && b < bins) y[b] += 1 / n;
        }
        for (const g of groups.values()) {
            const mean = g.sum / g.count, sd = Math.max(Math.sqrt(Math.max(0, g.squares / g.count - mean * mean)), width / 3);
            x.forEach((v, k) => { fit[k] += g.count / n * width / (sd * Math.sqrt(2 * Math.PI)) * Math.exp(-0.5 * ((v - mean) / sd) ** 2); });
        }
        const top = Math.max(...y, ...fit), levels = levelsOf(points, 0);
        const thresholds = square(points) ? levels.slice(1).map((v, k) => (v + levels[k]) / 2) : [];
        return line("noise histogram", "Where the received I values fall (dashed: decision thresholds)", "I", "share of symbols",
            [{ name: "received", x, y }, { name: "Gaussian", x, y: fit }, ...thresholds.map((t) => ({ reference: true, x: [t, t], y: [0, top] }))]);
    }

    /** the symbols over the regions that decide them; those nearly as close to a second point are marked */
    function decisions(symbols, points) {
        const r = rms(symbols), x = [], y = [], marked = { x: [], y: [] };
        for (let k = 0; k < symbols.length; k += 2) {
            const i = symbols[k] / r, q = symbols[k + 1] / r, d = decide(points, i, q);
            // within a quarter of the way from the boundary to the point
            const close = Math.sqrt(d.next) - Math.sqrt(d.best) < 0.25 * Math.sqrt(d.next);
            (close ? marked.x : x).push(i); (close ? marked.y : y).push(q);
        }
        return { id: "decisions", type: "scatter", title: `Decision regions (red: close calls, ${(200 * marked.x.length / symbols.length).toFixed(1)} %)`,
            x, y, marked, regions: true, ideal: Array.from(points) };
    }

    /** the sampling instant of a shaped waveform: where the mean power over a symbol is largest */
    function instant(wave, sps) {
        const energy = new Float64Array(sps);
        for (let k = 0; k < wave.length / 2; k++) energy[k % sps] += wave[2 * k] ** 2 + wave[2 * k + 1] ** 2;
        return energy.indexOf(Math.max(...energy));
    }

    /** the path the signal takes between symbols */
    function transitions(wave, sps, points, symbols = 80) {
        const phase = instant(wave, sps), n = Math.min(wave.length / 2 - phase, symbols * sps), at = [];
        for (let k = 0; k < n; k += sps) at.push(phase + k);
        let p = 0;
        for (const k of at) p += wave[2 * k] ** 2 + wave[2 * k + 1] ** 2;
        const r = Math.sqrt(p / at.length) || 1, part = (k, axis) => wave[2 * k + axis] / r;
        return { id: "transitions", type: "scatter", title: "The path between symbols (dots: sampling instants)",
            path: { x: Array.from({ length: n }, (_, k) => part(phase + k, 0)), y: Array.from({ length: n }, (_, k) => part(phase + k, 1)) },
            x: at.map((k) => part(k, 0)), y: at.map((k) => part(k, 1)), ideal: Array.from(points) };
    }

    /** the I of a few symbols, each as its own pulse, and their sum, which is what is sent */
    function pulseBuild(symbols, taps, sps) {
        const n = symbols.length / 2, peak = Math.max(...taps), length = (n - 1) * sps + taps.length, half = (taps.length - 1) / 2;
        const t = Float64Array.from({ length }, (_, k) => (k - half) / sps), sum = new Float64Array(length), series = [];
        for (let s = 0; s < n; s++) {
            const y = new Float64Array(taps.length);
            for (let k = 0; k < taps.length; k++) { y[k] = symbols[2 * s] * taps[k] / peak; sum[s * sps + k] += y[k]; }
            series.push({ x: t.slice(s * sps, s * sps + taps.length), y });
        }
        return line("pulse build", "One pulse per symbol (thick: sum; dots: symbols)", "symbols", "I",
            [{ name: "sum", x: t, y: sum }, ...series], { dots: { x: Array.from({ length: n }, (_, s) => s), y: Array.from({ length: n }, (_, s) => symbols[2 * s]) },
                dotSize: 4, xRange: [-2, n + 1] });
    }

    /** Gardner's detector averaged over the waveform, against how far off the sampling instant is */
    function timingCurve(wave, sps) {
        const phase = instant(wave, sps), r = rms(wave), half = Math.floor(sps / 2), x = [], y = [];
        for (let off = -half; off <= half; off++) {
            let sum = 0, count = 0;
            for (let k = phase + off + sps; k >= 0 && k < wave.length / 2; k += sps) {
                const was = k - sps, mid = k - half;
                if (was < 0) continue;
                sum += (wave[2 * k] - wave[2 * was]) * wave[2 * mid] + (wave[2 * k + 1] - wave[2 * was + 1]) * wave[2 * mid + 1]; count++;
            }
            x.push(off / sps); y.push(count ? sum / count / (r * r) : 0);
        }
        return line("timing s-curve", "Timing detector against offset (positive: late)", "offset (symbols)", "error",
            [{ name: "detector", x, y }]);
    }

    /** the decision-directed phase detector averaged over the symbols turned by each angle */
    function phaseCurve(symbols, points) {
        const r = rms(symbols), x = [], y = [];
        for (let deg = -180; deg <= 180; deg += 3) {
            const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
            let sum = 0;
            for (let k = 0; k < symbols.length; k += 2) {
                const i = (symbols[k] * c - symbols[k + 1] * s) / r, q = (symbols[k] * s + symbols[k + 1] * c) / r, d = decide(points, i, q);
                sum += (q * d.di - i * d.dq) / (d.di * d.di + d.dq * d.dq || 1);
            }
            x.push(deg); y.push(sum / (symbols.length / 2) * 180 / Math.PI);
        }
        return line("phase s-curve", "Phase detector error against added phase (locks: rising zeros)",
            "added phase (deg)", "error (deg)", [{ name: "detector", x, y }]);
    }

    /** Eb/N0 (dB) at which `ber(ebn0Db)` comes down to `target` */
    function needed(ber, target) {
        let lo = -5, hi = 40;
        for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (ber(mid) > target) lo = mid; else hi = mid; }
        return hi;
    }

    /** bits per symbol of information against Eb/N0: Shannon's limit, uncoded modulations, and this link */
    function efficiency(uncoded, here) {
        const x = [], y = [];
        for (let eta = 0.05; eta <= 8.001; eta += 0.05) { x.push(10 * Math.log10((2 ** eta - 1) / eta)); y.push(eta); }
        const marks = uncoded.map((m) => ({ x: needed(m.ber, 1e-5), y: m.bits, text: m.name }));
        marks.push({ x: here.ebn0Db, y: here.bits, text: "this link", left: true });
        return line("efficiency", "Efficiency and the Shannon limit (uncoded: BER 1e-5)", "Eb/N0 (dB)", "data bits per symbol",
            [{ name: "limit", x, y }], { dots: { x: marks.map((m) => m.x), y: marks.map((m) => m.y) }, dotSize: 4, labels: marks, xRange: [-2, 30], yRange: [0, 7] });
    }

    /** what a frame is made of: the data, what coding adds, and what goes on the channel; sizes in bits */
    function frame({ info, message, code, channel, sync }) {
        const part = (from, size, label, kind) => (size > 0 ? [{ from, to: from + size, label, kind }] : []);
        return { id: "frame", type: "bands", title: "One frame, in bits (green: sync word)", xlabel: "bits", rows: [
            { label: "data", spans: [...part(0, info, "data", 0), ...part(info, message - info, "CRC", 1)] },
            { label: "coded", spans: [...part(0, message, "data", 0), ...part(message, code - message, "parity", 2)] },
            { label: "sent", spans: [...part(0, sync, "sync", 3), ...part(sync, code, "coded data", 0), ...part(sync + code, channel - code, "pad", 1)] },
        ] };
    }

    root.ModemTeach = { noiseHistogram, decisions, transitions, pulseBuild, timingCurve, phaseCurve, efficiency, frame, square };
})(globalThis);
