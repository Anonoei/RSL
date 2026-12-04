// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/*
 * Views that show how something works, worked out from plain arrays: symbols and waveforms as [i, q, ...], points as the
 * constellation's [i, q, ...]. Nothing here knows the link.
 */
/** samples as a plain list of numbers */
type Wave = ArrayLike<number> & Iterable<number>;
type Numbers = ArrayLike<number>;
type Series = { name?: string; x: Numbers; y: Numbers; reference?: boolean };

const line = (id: string, title: string, xlabel: string, ylabel: string, series: Series[], more: Record<string, unknown> = {}) => ({ id, type: "line", title, xlabel, ylabel, series, ...more });
const rms = (x: Wave) => { let p = 0; for (let k = 0; k < x.length; k++) p += x[k]! * x[k]!; return Math.sqrt(2 * p / x.length) || 1; };
/** the ideal point nearest to (i, q), with the squared distances to it and to the next one */
function decide(points: Wave, i: number, q: number) {
    let best = Infinity, next = Infinity, di = 0, dq = 0;
    for (let c = 0; c < points.length; c += 2) {
        const d = (i - points[c]) ** 2 + (q - points[c + 1]) ** 2;
        if (d < best) { next = best; best = d; di = points[c]; dq = points[c + 1]; }
        else if (d < next) next = d;
    }
    return { di, dq, best, next };
}
const levelsOf = (points: Wave, axis: number): number[] => [...new Set<number>(Array.from(points).filter((_, k) => k % 2 === axis).map((v) => Math.round(v * 1e6) / 1e6))].sort((a, b) => a - b);
/** whether every pairing of an I level and a Q level is a point, so that I alone decides its own bits */
export const square = (points: Wave) => levelsOf(points, 0).length * levelsOf(points, 1).length === points.length / 2;

/** how I is spread about the points it was decided as, with the Gaussian of the same spread */
export function noiseHistogram(symbols: Wave, points: Wave, bins = 81) {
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
export function decisions(symbols: Wave, points: Wave) {
    const r = rms(symbols), x: number[] = [], y: number[] = [], marked = { x: [] as number[], y: [] as number[] };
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
function instant(wave: Wave, sps: number) {
    const energy = new Float64Array(sps);
    for (let k = 0; k < wave.length / 2; k++) energy[k % sps] += wave[2 * k] ** 2 + wave[2 * k + 1] ** 2;
    return energy.indexOf(Math.max(...energy));
}

/** the path the signal takes between symbols */
export function transitions(wave: Wave, sps: number, points: Wave, symbols = 80) {
    const phase = instant(wave, sps), n = Math.min(wave.length / 2 - phase, symbols * sps), at = [];
    for (let k = 0; k < n; k += sps) at.push(phase + k);
    let p = 0;
    for (const k of at) p += wave[2 * k] ** 2 + wave[2 * k + 1] ** 2;
    const r = Math.sqrt(p / at.length) || 1, part = (k: number, axis: number) => wave[2 * k + axis] / r;
    return { id: "transitions", type: "scatter", title: "The path between symbols (dots: sampling instants)",
        path: { x: Array.from({ length: n }, (_, k) => part(phase + k, 0)), y: Array.from({ length: n }, (_, k) => part(phase + k, 1)) },
        x: at.map((k) => part(k, 0)), y: at.map((k) => part(k, 1)), ideal: Array.from(points) };
}

/** the I of a few symbols, each as its own pulse, and their sum, which is what is sent */
export function pulseBuild(symbols: Wave, taps: Wave, sps: number) {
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
export function timingCurve(wave: Wave, sps: number) {
    const phase = instant(wave, sps), r = rms(wave), half = Math.floor(sps / 2), x: number[] = [], y: number[] = [];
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
export function phaseCurve(symbols: Wave, points: Wave) {
    const r = rms(symbols), x: number[] = [], y: number[] = [];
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
function needed(ber: (ebn0Db: number) => number, target: number) {
    let lo = -5, hi = 40;
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (ber(mid) > target) lo = mid; else hi = mid; }
    return hi;
}

/** bits per symbol of information against Eb/N0: Shannon's limit, uncoded modulations, and this link */
export function efficiency(uncoded: { name: string; bits: number; ber: (ebn0Db: number) => number }[], here: { ebn0Db: number; bits: number }) {
    const x: number[] = [], y: number[] = [];
    for (let eta = 0.05; eta <= 8.001; eta += 0.05) { x.push(10 * Math.log10((2 ** eta - 1) / eta)); y.push(eta); }
    const marks: { x: number; y: number; text: string; left?: boolean }[] = uncoded.map((m) => ({ x: needed(m.ber, 1e-5), y: m.bits, text: m.name }));
    marks.push({ x: here.ebn0Db, y: here.bits, text: "this link", left: true });
    return line("efficiency", "Efficiency and the Shannon limit (uncoded: BER 1e-5)", "Eb/N0 (dB)", "data bits per symbol",
        [{ name: "limit", x, y }], { dots: { x: marks.map((m) => m.x), y: marks.map((m) => m.y) }, dotSize: 4, labels: marks, xRange: [-2, 30], yRange: [0, 7] });
}

/** what a frame is made of: the data, what coding adds, and what goes on the channel; sizes in bits */
export function frame({ info, message, code, channel, sync }: { info: number; message: number; code: number; channel: number; sync: number }) {
    const part = (from: number, size: number, label: string, kind: number) => (size > 0 ? [{ from, to: from + size, label, kind }] : []);
    return { id: "frame", type: "bands", title: "One frame, in bits (green: sync word)", xlabel: "bits", rows: [
        { label: "data", spans: [...part(0, info, "data", 0), ...part(info, message - info, "CRC", 1)] },
        { label: "coded", spans: [...part(0, message, "data", 0), ...part(message, code - message, "parity", 2)] },
        { label: "sent", spans: [...part(0, sync, "sync", 3), ...part(sync, code, "coded data", 0), ...part(sync + code, channel - code, "pad", 1)] },
    ] };
}

/** how often the power is more than x dB above its mean, beside what Gaussian noise would do */
export function ccdf({ db, prob }: { db: Wave; prob: Wave }) {
    const log = (p: number) => Math.log10(Math.max(p, 1e-5)), x: number[] = [], y: number[] = [];
    Array.from(db).forEach((v, k) => { if (prob[k]! > 0) { x.push(v); y.push(log(prob[k]!)); } });
    const top = Math.max(10, x.length ? x[x.length - 1] : 0), noise = Array.from({ length: 101 }, (_, k) => k * top / 100);
    return line("ccdf", "Power peaks: share of time above the mean by x dB (CCDF)", "dB above mean power", "log10 share",
        [{ name: "signal", x, y }, { name: "Gaussian noise", x: noise, y: noise.map((v) => log(Math.exp(-(10 ** (v / 10))))) }], { yRange: [-5, 1] });
}

/** how often each place in the constellation is hit */
export function persistence(symbols: Wave, points: Wave) {
    const r = rms(symbols);
    return { id: "persistence", type: "density", title: `Where ${symbols.length / 2} symbols fell (lighter: more often)`,
        x: Float64Array.from({ length: symbols.length / 2 }, (_, k) => symbols[2 * k] / r),
        y: Float64Array.from({ length: symbols.length / 2 }, (_, k) => symbols[2 * k + 1] / r), ideal: Array.from(points) };
}

/** modulation error ratio of each successive group of symbols */
export function merHistory(symbols: Wave, points: Wave, group = 100) {
    const r = rms(symbols), x: number[] = [], y: number[] = [];
    for (let from = 0; from + group <= symbols.length / 2; from += group) {
        let signal = 0, error = 0;
        for (let k = from; k < from + group; k++) {
            const d = decide(points, symbols[2 * k] / r, symbols[2 * k + 1] / r);
            signal += d.di * d.di + d.dq * d.dq; error += d.best;
        }
        x.push(from + group / 2); y.push(10 * Math.log10(signal / Math.max(error, 1e-12)));
    }
    return line("mer history", `Modulation error ratio of each ${group} symbols`, "symbol", "MER (dB)", [{ name: "MER", x, y }]);
}

/** how well the sync word fits at each position of the received symbols (1: exactly) */
export function syncPeak(symbols: Wave, reference: Wave, threshold: number) {
    const L = reference.length / 2, n = symbols.length / 2 - L + 1, x: number[] = [], y: number[] = [];
    let refEnergy = 0;
    for (const v of reference) refEnergy += v * v;
    for (let at = 0; at < n; at++) {
        let cr = 0, ci = 0, e = 0;
        for (let k = 0; k < L; k++) {
            const i = symbols[2 * (at + k)], q = symbols[2 * (at + k) + 1], ri = reference[2 * k], rq = reference[2 * k + 1];
            cr += i * ri + q * rq; ci += q * ri - i * rq; e += i * i + q * q;
        }
        x.push(at); y.push(Math.hypot(cr, ci) / Math.sqrt(e * refEnergy || 1));
    }
    return line("sync peak", "Fit of the sync word at each position (dashed: threshold)", "symbol", "correlation",
        [{ name: "fit", x, y }, { reference: true, x: [0, Math.max(1, n - 1)], y: [threshold, threshold] }], { yRange: [0, 1.05] });
}

/** where the wrong bits are (`flags`: 1 for each), and how long the bursts of them are; errors under `gap` bits apart are one burst */
export function errors(flags: Wave, gap = 8, group = 256) {
    const x: number[] = [], y: number[] = [];
    for (let from = 0; from + group <= flags.length; from += group) {
        let n = 0;
        for (let k = from; k < from + group; k++) n += flags[k];
        x.push(from + group / 2); y.push(n);
    }
    const share = new Array(16).fill(0);
    let first = -1, last = -1, bursts = 0;
    const close = () => { if (first >= 0) { share[Math.min(15, Math.floor((last - first) / 4))]++; bursts++; } };
    for (let k = 0; k < flags.length; k++) {
        if (!flags[k]) continue;
        if (first < 0 || k - last >= gap) { close(); first = k; }
        last = k;
    }
    close();
    return [
        line("error timeline", `Wrong bits in each ${group} bits`, "bit", "wrong bits", [{ name: "errors", x, y }]),
        { id: "bursts", type: "bars", title: `Length of ${bursts} error bursts (the last bar: longer)`, xlabel: "bits from first to last error",
            ylabel: "share of bursts", x: share.map((_, k) => 4 * k + 2), y: share.map((v) => v / (bursts || 1)) },
    ];
}

/**
 * Two equal tones through an amplifier: the tones and their third-order products against input power. `curve(a)`
 * gives [output amplitude, added phase] for an input amplitude in sqrt(W). `here` marks the working point (dBm, total).
 */
export function twoTone(curve: (amplitude: number) => ArrayLike<number>, fromDbm: number, toDbm: number, here: number) {
    const N = 64, x: number[] = [], tone: number[] = [], third: number[] = [];
    for (let dbm = fromDbm; dbm <= toDbm + 1e-9; dbm += 0.5) {
        // `dbm` is the total of the two tones, and `peak` the amplitude (sqrt(W)) of each
        const peak = Math.sqrt(10 ** ((dbm - 30) / 10) / 2);
        const out = [1, 3].map(() => [0, 0]);
        for (let n = 0; n < N; n++) {
            const w = 2 * Math.PI * n / N, a = 2 * peak * Math.cos(w);       // two tones at +1 and -1
            const [amp = 0, phase = 0] = Array.from(curve(Math.abs(a))), sign = a < 0 ? -1 : 1;
            [1, 3].forEach((h, k) => {
                out[k][0] += sign * amp * Math.cos(phase - h * w) / N; out[k][1] += sign * amp * Math.sin(phase - h * w) / N;
            });
        }
        const level = ([re, im]: number[]) => Math.max(-80, 10 * Math.log10(Math.max(re * re + im * im, 1e-20)) + 30);
        x.push(dbm - 3.01); tone.push(level(out[0])); third.push(level(out[1]));
    }
    // the straight lines that small signals follow, which cross at the third-order intercept
    const small = x.map((v) => v - x[0] + tone[0]), cube = x.map((v) => 3 * (v - x[0]) + third[0]);
    const top = Math.max(...tone) + 15;
    return line("two tone", "Two tones and third-order products (dashed: slopes 1, 3)", "input per tone (dBm)", "output (dBm)",
        [{ name: "tone", x, y: tone }, { name: "third order", x, y: third }, { reference: true, x, y: small }, { reference: true, x, y: cube },
            { reference: true, x: [here - 3.01, here - 3.01], y: [top - 80, top] }], { yRange: [top - 80, top] });
}

/** where the signal sits after each stage: [{label, fc, width}] in Hz */
export function frequencyPlan(stages: { label: string; fc: number; width: number }[]) {
    const top = Math.max(...stages.map((s) => s.fc + s.width / 2)), unit: [number, string] = top >= 1e9 ? [1e9, "GHz"] : [1e6, "MHz"];
    const round = (v: number) => Number((v / unit[0]).toFixed(3));
    // stages in a row that leave it where it was share a line
    const groups: { label: string; fc: number; width: number; from: string; to: string | null }[] = [];
    for (const s of stages) {
        const last = groups[groups.length - 1];
        if (last && round(last.fc) === round(s.fc)) last.to = s.label; else groups.push({ ...s, from: s.label, to: null });
    }
    return { id: "frequency plan", type: "bands", title: "Where the signal sits after each stage", xlabel: unit[1], axis: true,
        rows: groups.map((s) => ({ label: s.to ? `${s.from} to ${s.to}` : s.from, spans: [{ from: round(Math.max(0, s.fc - s.width / 2)), to: round(s.fc + s.width / 2),
            label: `${round(s.fc)} ${unit[1]}`, kind: 0 }] })) };
}

/** typical phase noise of the kinds of oscillator in a station: {name: [[offset Hz, dBc/Hz], ...]} */
export function phaseNoise(masks: Record<string, ArrayLike<number>[]>) {
    return line("phase noise", "Typical oscillator phase noise (for reference; not this link's)", "log10 offset (Hz)", "dBc/Hz",
        Object.entries(masks).map(([name, mask]) => ({ name, x: mask.map((m) => Math.log10(m[0])), y: mask.map((m) => m[1]) })), { yRange: [-170, 20] });
}

/** data, the scrambling sequence and what is sent, bit by bit: the sequence is what the data was combined with */
export function scrambling(data: Wave, sent: Wave) {
    const n = Math.min(data.length, sent.length, 32);
    const row = (label: string, bit: (k: number) => number) => ({ label, spans: Array.from({ length: n }, (_, k) => ({ from: k, to: k + 1, label: String(bit(k)), kind: bit(k) ? 0 : 1 })) });
    return { id: "scrambling", type: "bands", title: "Data XOR sequence = sent, bit by bit", xlabel: "bits", counts: false,
        rows: [row("data", (k) => data[k]), row("sequence", (k) => data[k] ^ sent[k]), row("sent", (k) => sent[k])] };
}
