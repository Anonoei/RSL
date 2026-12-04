// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Plot data for what a node puts out, in the shapes that `rsl.ui.plots.view` draws. Plain arrays, no drawing. */
import type { UnitReference, UnitState } from "@rsl/block";
import { Probe, iqCoefficients, psdSpectrum } from "@rsl/block";
import { metrics, welch } from "@rsl/dsp";
import { ndarray } from "@rsl/ndarray";
import { Equalizer, Decoder, CarrierRecovery, decoderViews, phaseSpectrum } from "@rsl/modem";
import type { Built } from "./doc";
import { inputsOf, ioOf, referenceStatus } from "./doc";
import { typeOf } from "./registry";
import { powerOf, measure } from "./measure";

export type View = { id: string; type: string; title: string; [k: string]: any };
/** what of a node's views and readings to give: those whose item `sees` allows, named after `owner` (the node itself) */
export interface Viewer { sees?: (item: string) => boolean; owner?: string }
export interface Options extends Viewer { passband?: boolean }

/** the views whose plot items the viewer sees; `name` tells the item from the view's own name */
const visible = (views: View[], prefix: string, opts: Options, owner: string, name: (view: string) => string): View[] =>
    opts.sees ? views.filter(v => opts.sees!(`${owner}/plot/${name(v.id.slice(prefix.length + 1))}`)) : views;

const db = (v: number) => 10 * Math.log10(Math.max(v, 1e-30));
const prefixed = (prefix: string, v: View[]): View[] => v.map(x => ({ ...x, id: `${prefix}:${x.id}` }));

/** every view of one node's output; ids start with `prefix`, so that the views of a pinned graph can be laid over them */
export function nodeViews(built: Built, id: string, prefix = "out", opts: Options = {}): View[] {
    const own = allViews(built, id, prefix, opts);
    // (a block with no output, such as the error counter, still has its histories)
    const block = built.blocks.get(id);
    const more = prefixed(prefix, [...traceViews(block), ...internalViews(built, block),
        ...(own.length ? [...amplifierViews(built, id), ...levelViews(built, id, opts), ...delayViews(built, id), ...splitViews(built, id), ...pathViews(built, id, opts)] : [])]);
    if (own.length) markIq(built, id, own, `${prefix}:spectrum`, opts);
    return visible([...own, ...more], prefix, opts, opts.owner ?? id, v => `out.${v}`);
}

/** the plots of the graph's input or output column: the first two of its first block */
export function columnViews(built: Built, column: "in" | "out", opts: Options = {}): View[] {
    const id = ioOf(built.doc)[column === "in" ? "inputs" : "outputs"][0];
    return id ? visible(allViews(built, id, column, opts).slice(0, 2), column, opts, `@${column}`, v => v) : [];
}

function allViews(built: Built, id: string, prefix: string, opts: Options): View[] {
    const p = built.probes.get(id);
    if (!p || !p.count) return [];
    const m = p.meta!, title = built.doc.nodes.find(n => n.id === id)?.label ?? id;
    try {
        switch (m.domain) {
            case "bits": return prefixed(prefix, bitViews(p, title));
            case "soft": return prefixed(prefix, softViews(p, title));
            case "symbols": return prefixed(prefix, [...symbolViews(p, title, idealPoints(built)), ...equalizerViews(built.blocks.get(id))]);
            default: return prefixed(prefix, waveViews(p, title, opts));
        }
    } catch (e) {
        return [{ id: `${prefix}:error`, type: "line", title: `${title}: ${(e as Error).message}`, xlabel: "", ylabel: "", series: [{ x: [0, 1], y: [0, 0] }] }];
    }
}

/** the views of what goes into a node: one set per input, `in0`, `in1`, ... */
export function inputViews(built: Built, id: string, opts: Options = {}): { from: string; views: View[] }[] {
    return inputsOf(built.doc, id).map((e, i) => ({ from: e.from,
        views: visible(allViews(built, e.from, `in${i}`, opts), `in${i}`, opts, id, v => `in.${v}`) }));
}

/** the blocks on the way to this one, first inputs followed back */
function pathTo(built: Built, id: string): { id: string; label: string }[] {
    const path: string[] = [];
    for (let at: string | undefined = id; at && !path.includes(at); at = inputsOf(built.doc, at)[0]?.from) path.unshift(at);
    return path.map(node => ({ id: node, label: built.doc.nodes.find(n => n.id === node)?.label ?? node }));
}

/** the delay the signal has gathered after each block: filters and propagation */
function delayViews(built: Built, id: string): View[] {
    if (!built.probes.get(id)?.meta?.delay) return [];
    const rows = pathTo(built, id).flatMap(n => {
        const m = built.probes.get(n.id)?.meta;
        return m ? [{ label: n.label, value: m.delay * 1e6 }] : [];
    });
    return rows.length < 2 ? [] : [{ id: "delay", type: "levels", title: "Delay through the chain: filters and propagation", unit: "us", rows }];
}

/** the spectrum worked out from the blocks' responses, taken apart into signal, noise and distortion */
function splitViews(built: Built, id: string): View[] {
    const m = built.probes.get(id)?.meta;
    if (!m || (m.domain !== "baseband" && m.domain !== "real-if")) return [];
    let band;
    try { band = built.graph.spectrum(512).get(id)?.[0]; } catch { return []; }   // a block without a spectrum model
    if (!band) return [];
    const none = new Float64Array(band.signal.length), total = psdSpectrum([band])[0]!;
    const top = total.dbmPerHz.reduce((a, v) => Math.max(a, v), -Infinity);
    if (!Number.isFinite(top)) return [];
    const parts = (["signal", "distortion", "noise"] as const).flatMap(name => {
        const only = psdSpectrum([{ ...band, signal: none, distortion: none, noise: none, [name]: band[name] }])[0]!;
        return band[name].some(v => v > 0) ? [{ name, freq: only.freq, dbmPerHz: only.dbmPerHz.map(v => Math.max(v, top - 200)) }] : [];
    });
    return [{ id: "split", type: "spectrum", title: "Signal, distortion and noise (computed spectrum)", segments: [total], parts }];
}

/** a terrain path seen from the side: the line of sight, the obstacle and the first Fresnel zone */
function pathViews(built: Built, id: string, opts: Viewer): View[] {
    const b = built.blocks.get(id) as unknown as { params?: Record<string, number | string> } | undefined;
    const p = b?.params, fc = Math.abs(built.probes.get(id)?.meta?.fc ?? 0);
    if (built.doc.nodes.find(n => n.id === id)?.type !== "TerrainPath" || !p || p.model !== "knife-edge" || !fc) return [];
    // the picture shows the geometry, so it needs the right to see it
    if (opts.sees && !["distanceM", "obstacleHeightM", "obstacleDistanceM"].every(n => opts.sees!(`${id}/setting/${n}`))) return [];
    const d = Number(p.distanceM), d1 = Number(p.obstacleDistanceM), tx = Number(p.txHeightM), rx = Number(p.rxHeightM), h = Number(p.obstacleHeightM);
    if (!(d1 > 0 && d1 < d)) return [];
    const sight = (at: number) => tx + (rx - tx) * at / d, wavelength = 299792458 / fc, top = sight(d1) + h;
    const x = Array.from({ length: 101 }, (_, i) => i * d / 100), km = x.map(v => v / 1000);
    const edge = x.map(at => sight(at) - Math.sqrt(wavelength * at * (d - at) / d));
    return [{ id: "path", type: "line", title: "Path from the side: line of sight, first Fresnel zone and obstacle", xlabel: "km", ylabel: "m",
        series: [{ name: "line of sight", x: km, y: x.map(sight) }, { name: "Fresnel zone, lower edge", x: km, y: edge },
            { name: "obstacle", x: [d1 / 1000, d1 / 1000], y: [Math.min(0, top), top], reference: true }] }];
}

/** names the I/Q flaws a block adds on its spectrum: the carrier leaking through and the image */
function markIq(built: Built, id: string, views: View[], spectrum: string, opts: Viewer) {
    const view = views.find(v => v.id === spectrum), b = built.blocks.get(id) as unknown as { params?: Record<string, number> } | undefined;
    const p = b?.params, m = built.probes.get(id)?.meta;
    if (!view || !p || !m) return;
    const seen = (name: string) => !opts.sees || opts.sees(`${id}/setting/${name}`);
    const lines: { hz: number; label: string }[] = [], mixer = built.doc.nodes.find(n => n.id === id)?.type === "Mixer";
    const add = (name: string, hz: number, what: string) => {
        const dbm = p[name];
        if (dbm !== undefined && dbm > -200 && seen(name)) lines.push({ hz, label: `${what}: ${dbm} dBm` });
    };
    // a mixer's local oscillator leaks at its own frequency; every other offset of an I/Q path lands on the carrier
    add("loLeakDbm", mixer ? p.loHz! : m.fc, mixer ? "LO leakage" : "carrier leak");
    add("dcDbm", m.fc, "DC offset, on the carrier");
    const gain = p.iqGainDb ?? 0, phase = p.iqPhaseDeg ?? 0;
    if ((gain || phase) && seen("iqGainDb") && seen("iqPhaseDeg")) {
        const { mu, nu } = iqCoefficients(gain, phase);
        lines.push({ hz: m.fc, label: `I/Q image: mirrored about the carrier, ${db((nu[0] ** 2 + nu[1] ** 2) / (mu[0] ** 2 + mu[1] ** 2)).toFixed(1)} dB` });
    }
    if (lines.length) view.lines = lines;
}

/** how a decoder or a carrier loop worked inside */
function internalViews(built: Built, block: unknown): View[] {
    if (block instanceof Decoder) return decoderViews(block) as View[];
    if (block instanceof CarrierRecovery) {
        const rate = symbolRateOf(built), v = rate ? phaseSpectrum(block, rate) : null;
        return v ? [v as View] : [];
    }
    return [];
}

/** the symbol rate of the graph's signal, from whatever probe knows it */
function symbolRateOf(built: Built): number {
    for (const p of built.probes.values()) if (p.meta?.symbolRate) return p.meta.symbolRate;
    return 0;
}

/** the power after each block on the way to this one (first inputs followed back); needs two blocks with a power */
function levelViews(built: Built, id: string, opts: Viewer): View[] {
    // only a block that has a power of its own: bits further on have none
    if (!powerOf(built, id)) return [];
    const rows: { label: string; value: number }[] = [];
    for (const { id: node, label } of pathTo(built, id)) {
        // a block whose power the viewer may not read is left out
        const w = !opts.sees || opts.sees(`${node}/reading/power`) ? powerOf(built, node) : null;
        if (w && w.watts > 0) rows.push({ label, value: w.dbm });
    }
    return rows.length < 2 ? [] : [{ id: "levels", type: "levels", title: "Level diagram: power after each block", unit: "dBm", rows }];
}

/** an amplifier's output power and added phase against its input power: samples, beside its curve */
function amplifierViews(built: Built, id: string): View[] {
    const b = built.blocks.get(id) as unknown as { curve?: unknown; latencySamples?: number } | undefined;
    const from = inputsOf(built.doc, id)[0]?.from, input = from ? built.probes.get(from) : undefined, output = built.probes.get(id);
    if (!b || typeof b.curve !== "function" || !input?.count || !output?.count) return [];
    const lag = b.latencySamples ?? 0, n = Math.min(2000, input.count, output.count - lag);
    if (n < 16 || input.meta!.Fs !== output.meta!.Fs) return [];
    const a = Probe.amam(input, output, n, lag);
    const scatter = (view: string, title: string, ylabel: string, y: ArrayLike<number>): View =>
        ({ id: view, type: "line", title, xlabel: "input (dBm)", ylabel, series: [], dots: { x: a.pinDbm, y } });
    return [scatter("amam", "AM/AM: output against input power", "output (dBm)", a.poutDbm),
        scatter("ampm", "AM/PM: added phase against input power", "degrees", a.phaseDeg)];
}

type P = NonNullable<ReturnType<Built["probes"]["get"]>>;

function spectrumView(p: P): View {
    return { id: "spectrum", type: "spectrum", title: "Spectrum", segments: p.spectrum({ nfft: 512, segments: 8 }) };
}

function timeView(p: P, passband?: boolean): View {
    const m = p.meta!, n = Math.min(p.count, 240);
    if (passband && m.domain === "baseband") {
        const w = p.passband(n);
        return { id: "time", type: "line", title: "Passband waveform (scaled-down carrier)", xlabel: "us", ylabel: "amplitude",
            series: [{ name: "y", x: w.t.map((t: number) => (t - w.t[0]!) * 1e6), y: w.y }] };
    }
    const t = p.time(n), x = t.t.map((v: number) => (v - t.t[0]!) * 1e6), real = m.domain === "real-if";
    return { id: "time", type: "line", title: m.domain === "symbols" ? "Symbols in time" : "Waveform", xlabel: "us", ylabel: "amplitude",
        series: real ? [{ name: "signal", x, y: t.i }] : [{ name: "I", x, y: t.i }, { name: "Q", x, y: t.q }] };
}

/** the spectrum of the newest samples in short pieces, so that what changes in time can be seen */
function waterfallView(p: P): View {
    const cols = 256, s = p.spectrogram({ nfft: cols, hop: cols, frames: Math.min(128, Math.floor(p.count / cols)) });
    const rows = s.dbmPerHz.length, values = new Float32Array(rows * cols);
    s.dbmPerHz.forEach((row: Float64Array, i: number) => values.set(row, i * cols));
    return { id: "waterfall", type: "waterfall", title: "Waterfall: spectrum against time", freq: s.freq, cols, rows, values,
        spanS: rows * cols / p.meta!.Fs };
}

function waveViews(p: P, _title: string, opts: Options): View[] {
    const m = p.meta!, out: View[] = [spectrumView(p), timeView(p, opts.passband)], sps = m.sps;
    if (m.domain === "baseband" && sps && Number.isInteger(sps) && p.count > 40 * sps) {
        // the sampling phase with the most energy gives the symbol instants
        const x = p.latest(Math.min(p.count, 1500 * sps)), e = new Float64Array(sps);
        for (let k = 0; k < x.size; k++) e[k % sps]! += x.data[2 * k]! ** 2 + x.data[2 * k + 1]! ** 2;
        const phase = e.indexOf(Math.max(...e)), i: number[] = [], q: number[] = [];
        for (let k = phase; k < x.size; k += sps) { i.push(x.data[2 * k]!); q.push(x.data[2 * k + 1]!); }
        const scale = Math.sqrt(i.reduce((a, v, k) => a + v * v + q[k]! * q[k]!, 0) / i.length) || 1;
        out.push({ id: "constellation", type: "scatter", title: "One sample per symbol", x: i.map(v => v / scale), y: q.map(v => v / scale), ideal: [] });
        const traces: { i: Float64Array }[] = [];
        for (let s = phase; s + 2 * sps < x.size && traces.length < 150; s += sps) {
            const row = new Float64Array(2 * sps + 1);
            for (let k = 0; k <= 2 * sps; k++) row[k] = x.data[2 * (s + k)]!;
            traces.push({ i: row });
        }
        out.push({ id: "eye", type: "eye", title: "Eye diagram (I), two symbols", traces, length: 2 * sps + 1 });
        const quadrature = [];
        for (let s = phase; s + 2 * sps < x.size && quadrature.length < 150; s += sps) {
            const row = new Float64Array(2 * sps + 1);
            for (let k = 0; k <= 2 * sps; k++) row[k] = x.data[2 * (s + k) + 1]!;
            quadrature.push({ i: row });
        }
        out.push({ id: "eye q", type: "eye", title: "Eye diagram (Q), two symbols", traces: quadrature, length: 2 * sps + 1 });
    }
    if (p.count >= 4096) {
        out.push(waterfallView(p));
        if (m.domain === "baseband") out.push(ccdfView(p));
    }
    return out;
}

/** what an equalizer has adapted to: its taps, and what the feed-forward ones do across the band; nothing for another block */
function equalizerViews(block: unknown): View[] {
    if (!(block instanceof Equalizer)) return [];
    const h = block.response();
    if (!h) return [];
    const w = Array.from(block.coefficients!), b = Array.from(block.feedbackCoefficients!), center = (w.length / 2) >> 1;
    const taps = (list: number[], from: number) => [0, 1].map(k => {
        const y = list.filter((_, i) => i % 2 === k);
        return { name: k ? "imaginary" : "real", x: y.map((_, i) => from + i), y };
    });
    const line = (id: string, title: string, xlabel: string, ylabel: string, series: unknown[]): View => ({ id, type: "line", title, xlabel, ylabel, series });
    return [
        line("eq taps", "Equalizer taps (0: the center tap)", "tap", "weight", taps(w, -center)),
        ...(b.length ? [line("eq feedback", "Decision-feedback taps", "symbols back", "weight", taps(b, 1))] : []),
        line("eq response", "Equalizer gain across the band", "frequency / symbol rate", "dB", [{ name: "gain", x: h.frequency, y: h.gainDb }]),
        line("eq delay", "Equalizer group delay", "frequency / symbol rate", "symbols", [{ name: "delay", x: h.frequency, y: h.delaySymbols }]),
    ];
}

/** how often the power is more than x dB above its mean, beside what Gaussian noise would do */
function ccdfView(p: P): View {
    const { db: at, prob } = p.ccdf(), log = (v: number) => Math.log10(Math.max(v, 1e-5)), x: number[] = [], y: number[] = [];
    at.forEach((v, k) => { if (prob[k]! > 0) { x.push(v); y.push(log(prob[k]!)); } });
    const top = Math.max(10, x[x.length - 1] ?? 0), noise = Array.from({ length: 101 }, (_, k) => k * top / 100);
    return { id: "ccdf", type: "line", title: "Power peaks: share of time above the mean by x dB (CCDF)", xlabel: "dB above mean power", ylabel: "log10 share",
        series: [{ name: "signal", x, y }, { name: "Gaussian noise", x: noise, y: noise.map(v => log(Math.exp(-(10 ** (v / 10))))) }], yRange: [-5, 1] };
}

/** the points the link format sends, when the graph uses it */
const idealPoints = (built: Built): number[] =>
    built.doc.nodes.some(n => typeOf(n.type)?.usesLink) ? Array.from(built.shared.link.constellation.points) : [];

/** what a block has kept of its own past: loop estimates and errors, gain, errors per frame */
const TRACES: Record<string, [title: string, xlabel: string, ylabel: string]> = {
    "gain (dB)": ["Gain the loop applies", "update", "dB"],
    "estimate (Hz)": ["Coarse frequency estimate", "estimate", "Hz"],
    "sampling offset (samples)": ["Timing offset: where the loop samples", "symbol", "samples"],
    "samples per symbol": ["Samples per symbol the timing loop finds", "symbol", "samples"],
    "phase (deg)": ["Carrier phase the loop applies", "symbol", "degrees"],
    "frequency (Hz)": ["Frequency offset the carrier loop finds", "symbol", "Hz"],
    "phase error (deg)": ["Phase error left at the carrier loop", "symbol", "degrees"],
    "equalizer error": ["Equalizer error as it adapts", "symbol", "error"],
    "corrected": ["Errors the decoder corrected in each frame", "frame", "corrections"],
    "iterations": ["LDPC iterations in each frame", "frame", "iterations"],
    "block error ratio": ["Error ratio of each frame", "frame", "BER"],
    "latency (ms)": ["Latency of each packet received", "packet", "ms"],
    "loss (%)": ["Packet loss so far, against time", "update", "%"],
};
function traceViews(block: unknown): View[] {
    const trace = (block as { trace?: { names?: string[]; get(name: string): Float64Array; start(name: string): number } } | undefined)?.trace;
    return (trace?.names ?? []).flatMap(name => {
        const known = TRACES[name], y = known ? trace!.get(name) : undefined;
        if (!y || y.length < 2) return [];
        const from = trace!.start(name);
        return [{ id: name, type: "line", title: known![0], xlabel: known![1], ylabel: known![2], series: [{ x: Float64Array.from(y, (_, i) => from + i), y }] }];
    });
}

function symbolViews(p: P, title: string, ideal: number[]): View[] {
    const x = p.latest(Math.min(p.count, 600)), i = new Float64Array(x.size), q = new Float64Array(x.size);
    for (let k = 0; k < x.size; k++) { i[k] = x.data[2 * k]!; q[k] = x.data[2 * k + 1]!; }
    const out: View[] = [{ id: "constellation", type: "scatter", title: `${title}: constellation`, x: i, y: q, ideal }, timeView(p)];
    if (p.count >= 512) out.push(spectrumView(p));
    return out;
}

function softViews(p: P, title: string): View[] {
    const x = p.latest(Math.min(p.count, 8192)), v = new Float64Array(x.size);
    let big = 0;
    for (let i = 0; i < x.size; i++) { v[i] = x.data[2 * i]!; big += Math.abs(v[i]!); }
    const lim = 3 * big / (x.size || 1) || 1, nb = 61, hist = new Float64Array(nb), cols = 64, rows = 40;
    for (const a of v) hist[Math.max(0, Math.min(nb - 1, Math.floor((a + lim) / (2 * lim) * nb)))]! += 1 / v.length;
    return [
        { id: "raster", type: "raster", title: `${title}: soft values (shade: confidence)`, cols, rows,
          values: Float64Array.from(v.slice(-cols * rows), a => Math.max(0, Math.min(1, 0.5 - a / lim))) },
        { id: "llr", type: "bars", title: "Distribution of the soft values (positive: 0, negative: 1)", xlabel: "log-likelihood ratio", ylabel: "share",
          x: Array.from({ length: nb }, (_, i) => -lim + (i + 0.5) * 2 * lim / nb), y: Array.from(hist) },
    ];
}

function bitViews(p: P, title: string): View[] {
    const x = p.latest(Math.min(p.count, 16384)), bits = new Uint8Array(x.size), cols = 64, rows = 40;
    for (let i = 0; i < x.size; i++) bits[i] = x.data[2 * i]! > 0.5 ? 1 : 0;
    const out: View[] = [{ id: "raster", type: "raster", title: `${title}: the newest ${Math.min(bits.length, cols * rows)} bits`, cols, rows, values: bits.slice(-cols * rows) }];
    if (bits.length < 512) return out;
    const st = metrics.bitStats(bits, 64, 16), signal = new ndarray(bits.length, { dtype: "cf64" });
    for (let i = 0; i < bits.length; i++) signal.data[2 * i] = bits[i] ? -1 : 1;
    const w = welch(signal, { fs: 1, nperseg: 512 });
    const total = Array.from(st.runs).reduce((a, v) => a + v, 0) || 1, k = Array.from({ length: 16 }, (_, i) => i + 1);
    out.push({ id: "bitspec", type: "line", title: "Spectrum of the bit stream (as +1 / -1)", xlabel: "cycles per bit", ylabel: "dB",
        series: [{ x: w.freq, y: Float64Array.from(w.psd as ArrayLike<number>, db) }], yRange: [-30, 30] });
    out.push({ id: "runs", type: "bars", title: "Run lengths (outline: random data)", xlabel: "identical bits in a row (16 = 16 or more)", ylabel: "share of runs",
        x: k, y: Array.from(st.runs, v => v / total), reference: k.map(i => 0.5 ** (i === 16 ? 15 : i)) });
    out.push({ id: "acf", type: "line", title: "Autocorrelation (random data: 1 at lag 0, otherwise 0)", xlabel: "lag (bits)", ylabel: "correlation",
        series: [{ x: Float64Array.from(st.autocorrelation, (_, i) => i), y: st.autocorrelation }], yRange: [-1.1, 1.1] });
    return out;
}

// ------------------------------------------------------------------ readings

const REFERENCE_TEXT: Record<UnitState, string> = {
    internal: "own oscillator", locked: "locked to 10 MHz", holdover: "10 MHz in holdover", "free-running": "10 MHz free-running",
    "no-reference": "no reference: off frequency", muted: "no reference: output muted",
};
/** a unit's reference state in words. How far off it is, is a true value (see `truths`). */
export const referenceText = (r: UnitReference): string => REFERENCE_TEXT[r.state];

/** a node's readings as [label, value, key] */
export function readings(built: Built, id: string, viewer: Viewer = {}): [string, string, string][] {
    const all = allReadings(built, id), owner = viewer.owner ?? id;
    return viewer.sees ? all.filter(([, , key]) => viewer.sees!(`${owner}/reading/${key}`)) : all;
}

function allReadings(built: Built, id: string): [string, string, string][] {
    const p = built.probes.get(id), b = built.blocks.get(id), out: [string, string, string][] = [];
    const ref = referenceStatus(built, id);
    if (ref) out.push(["Reference", referenceText(ref), "reference"]);
    if (!p || !p.count) return [...out, ["Signal", "nothing yet", "signal"]];
    const m = p.meta!;
    out.push(["Data", m.domain, "data"]);
    const w = powerOf(built, id);
    if (w && w.watts > 0) out.push(["Power", `${w.dbm.toFixed(1)} dBm`, "power"], ["Peak / average", `${w.paprDb.toFixed(1)} dB`, "papr"]);
    else if (w) out.push(["Power", "no signal", "power"]);
    if (m.domain === "baseband" || m.domain === "real-if") {
        out.push(["Sample rate", `${(m.Fs / 1e6).toPrecision(4)} MHz`, "rate"]);
        if (m.fc) out.push(["Center", m.fc >= 1e9 ? `${(m.fc / 1e9).toPrecision(5)} GHz` : `${(m.fc / 1e6).toPrecision(5)} MHz`, "center"]);
        // referred to this point, so behind much gain it is very large: no row of digits that mean nothing
        const t = m.noiseTemp;
        if (t) out.push(["Noise temperature", `${t < 1e6 ? t.toFixed(0) : t.toExponential(2)} K`, "noiseTemp"]);
    }
    const stats = (b as unknown as { stats?: { bits: number; errors: number; blocks: number; badBlocks: number; lost: number } } | undefined)?.stats;
    if (stats && "errors" in stats) {
        out.push(["Bit errors", stats.bits ? `${stats.errors} / ${stats.bits}` : "waiting", "bitErrors"],
            // no errors yet is not an error ratio of zero: 3 / bits is the 95 % upper bound
            ["BER", !stats.bits ? "-" : stats.errors ? (stats.errors / stats.bits).toExponential(2) : `< ${(3 / stats.bits).toExponential(0)}`, "ber"],
            ["Bad frames", `${stats.badBlocks} / ${stats.blocks}`, "badFrames"], ["Lost bits", String(stats.lost), "lost"]);
    }
    const own = (b as unknown as { readings?: () => [string, string, string][] } | undefined)?.readings?.();
    if (own) out.push(...own);
    const lockups = (b as unknown as { adverseEvents?: number } | undefined)?.adverseEvents;
    if (lockups !== undefined) out.push(["Scrambler lock-ups", String(lockups), "lockups"]);
    if ((b as unknown as { merDb?: number } | undefined)?.merDb !== undefined) {
        const mer = measure(built, id, "merDb");
        out.push(["MER", mer === null ? "-" : `${mer.toFixed(1)} dB`, "mer"]);
    }
    return out;
}

/** a short label for a node's output in the overview */
export const summary = (built: Built, id: string): string => {
    const w = powerOf(built, id);
    return w ? `${w.dbm.toFixed(1)} dBm` : "";
};
