// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// One digital link, every stage of it probed, and the data for each view.
import type { Blocks, Reading, Sees, Settings, Stage, Stat, Value, Values, View } from "./types";

type Unit = "mod" | "buc" | "if_buc" | "lnb" | "demod";
type Series = { name?: string; x: ArrayLike<number>; y: ArrayLike<number> }[];
export interface ViewOptions { sees?: Sees; passband?: boolean | undefined }
import * as block from "@rsl/block";
import * as dsp from "@rsl/dsp";
import * as modem from "@rsl/modem";
import { ndarray } from "@rsl/ndarray";
import * as rf from "@rsl/rf";
import * as T from "./teaching";
import { controlList, valuesFor } from "./controls";
import { CAPACITY, DATA_RATE, IF_HZ, IF_STAGES, isReference, live, OFFSETS, OUTPUTS, PA_REF_DBM, RELOCK_STEPS, SETTLE_STEPS, STAGES, SYMBOL_RATE, SYNC_STAGES, UNITS, WARM_STEPS } from "./tables";

/** who sees what: a student under no choices of an instructor's, and the instructor */
const NOTHING_CHOSEN = { hide: [], show: [] };
export const STUDENT: Sees = (item) => block.sees(NOTHING_CHOSEN, item), EVERYTHING: Sees = () => true;
const short = (v: number) => Number(v.toPrecision(3));
const hertz = (v: number) => Math.abs(v) >= 1e6 ? `${short(v / 1e6)} MHz` : Math.abs(v) >= 1e3 ? `${short(v / 1e3)} kHz` : `${short(v)} Hz`;

/**
 * `lock` lists what cannot be changed once the link is set up: stage ids (all their controls) and control ids.
 * With `override` the locks are only recorded, and everything can still be changed.
 */
export function create(settings: Settings = {}, { lock = [] as string[], override = false } = {}) {
    const locked = new Set(lock);
    const controls = controlList();
    const values = valuesFor(settings, controls);
    let g: block.Graph, link: modem.LinkFormat, blocks: Blocks, probes: Record<string, block.Probe>, stages: Stage[];
    let steps = 0, sent = 0, owed = 0;
    // synced: frame sync at the last step; relock: bits to send until the error counts restart; changes: settings changed
    let station: block.ReferenceStation, synced = false, relock: number | null = null, changes = 0;

    const paParams = () => ({
        model: values["pa.model"] === "none" ? "linear" : values["pa.model"], gainDb: 0, nfDb: 0, smoothness: 2,
        satInDbm: PA_REF_DBM + values["pa.ibo"], psatDbm: PA_REF_DBM + values["pa.ibo"],
        linearizer: values["pa.model"] !== "none" && values["pa.linearizer"],
    });
    const own = (target: string): Values => Object.fromEntries([...controls.values()].filter(c => c.target === target).map(c => [c.name, values[c.id]]));
    /** the noise is set against the amplifier's saturated output, so that backing off costs signal-to-noise ratio */
    const noiseRefDbm = () => PA_REF_DBM + (values["pa.model"] === "none" ? 0 : values["pa.ibo"]);
    const output = () => OUTPUTS[values["tx.path"]] ?? null;
    const realIf = () => !!output();
    /** the node whose waveform feeds the power amplifier: the up-converter, whichever kind the output has */
    const txNode = () => output()?.outHz ? "if_buc" : "buc";
    /** the units in the path: the L-band output's up-converter takes the place of the plain one */
    const units = () => UNITS.map(([id, label]): [Unit, string] => [(id === "buc" && output()?.outHz ? "if_buc" : id) as Unit, label!]);
    /** a node picked by name */
    const node = (id: string): any => (blocks as unknown as Record<string, unknown>)[id];

    function build() {
        link = new modem.LinkFormat(own("link"));
        const sps = values["shp.sps"];
        const holdSymbols = realIf() || values["rate.hold"] === "symbol rate";
        const bitRate = holdSymbols ? SYMBOL_RATE * link.bitsPerSymbol * link.efficiency : DATA_RATE;
        const scr = own("scr"), dsc = own("dsc"), mf = own("mf"), shp = own("shp");
        if (values["dsc.match"]) Object.assign(dsc, scr);
        if (values["mf.match"]) Object.assign(mf, { shape: shp.shape, beta: shp.beta, bt: shp.bt });
        // the rest of the nodes follow below
        blocks = {
            src: new modem.BitSource({ ...own("src"), bitRate }),
            scr: new modem.Scrambler(link, scr), enc: new modem.Encoder(link), il: new modem.Interleaver(link, own("il")),
            frm: new modem.Framer(link), pace: new modem.Pacer(link), map: new modem.SymbolMapper(link, own("map")),
            shp: new modem.PulseShaper({ ...shp, powerDbm: PA_REF_DBM, fc: realIf() ? 0 : IF_HZ }),
            mod: new block.ModulatorReference(own("mod")),
        } as Blocks;
        if (realIf()) {
            const bw = values["if.filterMHz"] * 1e6, { ifHz, factor, outHz } = output()!;
            // filter lengths grow with the sample rate, so that their resolution in Hz does not (the base: 240 MS/s)
            const taps = (n: number) => Math.round(n * SYMBOL_RATE * sps * factor / 240e6) | 1;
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
            filt: new block.BandFilter({ ...own("filt"), centerHz: !realIf() ? IF_HZ : output()!.outHz ?? output()!.ifHz, insertionLossDb: 0, taps: 127 }),
            chan: new modem.Impairments({ ...own("chan"), noiseRef: "level", refDbm: noiseRefDbm() }),
            lnb: new block.LnbReference(own("lnb")), demod: new block.DemodulatorReference(own("demod")),
            agc: new modem.RxAgc(), mf: new modem.MatchedFilter(mf), tim: new modem.TimingRecovery(own("tim")), eq: new modem.Equalizer(link, own("eq")),
            fa: new modem.FrequencyAcquisition(link, own("fa")), car: new modem.CarrierRecovery(link, own("car")),
            fs: new modem.FrameSync(link, own("fs")), dem: new modem.Demapper(link, own("dem"), values["map.differential"]),
            dil: new modem.Deinterleaver(link, own("dil")), dec: new modem.Decoder(link, own("dec")), dsc: new modem.Descrambler(link, dsc),
        });
        station = new block.ReferenceStation(Object.fromEntries(["source", "gpsAntenna", "holdoverHours"].map(n => [n, values[`ref.${n}`]])));
        for (const [id] of units()) blocks[id]!.station = station;
        g = new block.Graph();
        let prev: string | null = null;
        for (const [id, b] of Object.entries(blocks) as [string, block.Block][]) { g.add(id, b, id === "pace" ? ["src", prev!] : prev ? [prev] : []); prev = id; }
        blocks.ber = new modem.BerMeter({ blockBits: link.infoBits });
        g.add("ber", blocks.ber, ["src", "dsc"]);
        probes = Object.fromEntries(g.ids().map(id => [id, g.probe(id, CAPACITY)]));
        stages = STAGES.flatMap(([id, side, label, node]): Stage[] => {
            if (id === "buc" && output()?.outHz) return [];
            const s: Stage = { id, side, label, node: id === "txpath" ? txNode() : node! };
            const extra = IF_STAGES.filter(([i]) => i !== "if_buc" || output()?.outHz).map(([i, sd, l, n]) => ({ id: i, side: sd, label: l, node: n }));
            return id === "txpath" && realIf() ? [s, ...extra] : [s];
        });
        steps = 0; sent = 0; owed = 0; synced = false; relock = null; changes++;
    }

    /** source bits per processing step: about 1500 symbols (fewer through the sampled IF, which is 12 times the work) */
    const chunk = () => Math.max(256, Math.round((realIf() ? 800 : 1500) * link.bitsPerSymbol * link.efficiency));
    const send = (bits: number) => {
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
    const bitRate = () => blocks.src.params.bitRate as number;
    /** run `seconds` of modem time; a part of a bit is carried over to the next call */
    function advance(seconds: number) {
        owed += seconds * bitRate();
        while (owed >= 1) { const n = Math.min(Math.floor(owed), chunk()); send(n); owed -= n; }
    }

    /** whether a stage as a whole, or a single control, is locked */
    const isLocked = (id: string) => locked.has(id) || locked.has(controls.get(id)?.stage ?? "");

    function set(id: string, v: Value) {
        const c = controls.get(id);
        if (!c) throw new Error(`unknown setting '${id}'`);
        if (!override && isLocked(id)) throw new Error(`setting '${id}' is locked`);
        values[id] = v;
        if (!live(id)) { build(); return true; }
        // the carrier history adds the coarse estimate to the loop's: start it again when that changes
        if (id === "fa.enabled") blocks.car.trace.clear();
        if (isReference(id)) {
            const [group, name] = id.split(".");
            if (group === "ref") station.set(name!, v);
            else if (group === "if") blocks.if_buc?.set(name!, v);
            else node(group!)?.set(name, v);
        } else if (c.stage === "pa") {
            for (const [k, x] of Object.entries(paParams())) blocks.pa.set(k, x);
            if (c.target === "pa") blocks.pa.set(c.name, id === "pa.linearizer" ? paParams().linearizer : v);
            blocks.chan.set("refDbm", noiseRefDbm());
        } else node(c.target!).set(c.name, v);
        blocks.ber.clearStats(); changes++;
        relock = Math.max(relock ?? 0, SETTLE_STEPS * chunk());
        return false;
    }

    // ------------------------------------------------------------ view data
    /** the probe of a node that is known to be there */
    const probe = (id: string) => probes[id]!;
    const meta = (id: string) => probe(id).meta!;
    const has = (node: string) => !!probes[node] && probes[node].count > 0;
    const db = (v: number) => 10 * Math.log10(Math.max(v, 1e-30));

    function bitViews(node: string, label: string) {
        const p = probes[node], n = p.count, x = p.latest(Math.min(n, 16384)), bits = new Uint8Array(x.size);
        for (let i = 0; i < x.size; i++) bits[i] = x.data[2 * i] > 0.5 ? 1 : 0;
        const st = dsp.metrics.bitStats(bits, 64, 16), cols = 64, rows = 40;
        const out: View[] = [{ id: "raster", type: "raster", title: `${label}: the newest ${Math.min(bits.length, cols * rows)} bits`, cols, rows, values: bits.slice(-cols * rows) }];
        if (bits.length >= 512) {
            const signal = new ndarray(bits.length, { dtype: "cf64" });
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

    function softViews(node: string, label: string) {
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
    function scatterOf(i: ArrayLike<number>, q: ArrayLike<number>, title: string): View { return { id: "constellation", type: "scatter", title, x: i, y: q, ideal: ideal() }; }

    function spectrumView(node: string) {
        const segs = probe(node).spectrum({ nfft: 512, segments: 8 });
        return { id: "spectrum", type: "spectrum", title: "Spectrum", segments: segs };
    }
    function timeView(node: string, passband?: boolean) {
        const p = probe(node), m = meta(node), n = Math.min(p.count, 240);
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
    function waterfallView(node: string) {
        const p = probes[node], cols = 256, rows = Math.min(128, Math.floor(p.count / cols));
        const s = p.spectrogram({ nfft: cols, hop: cols, frames: rows }), values = new Float32Array(s.dbmPerHz.length * cols);
        s.dbmPerHz.forEach((row, i) => values.set(row, i * cols));
        return { id: "waterfall", type: "waterfall", title: "Waterfall: spectrum against time", freq: s.freq, cols, rows: s.dbmPerHz.length, values,
            spanS: s.dbmPerHz.length * cols / meta(node).Fs };
    }

    function symbolViews(node: string, label: string) {
        const p = probes[node], x = p.latest(Math.min(p.count, 600)), i = new Float64Array(x.size), q = new Float64Array(x.size);
        for (let k = 0; k < x.size; k++) { i[k] = x.data[2 * k]; q[k] = x.data[2 * k + 1]; }
        const out: View[] = [scatterOf(i, q, `${label}: constellation`), timeView(node)];
        if (p.count >= 512) out.push(spectrumView(node));
        return out;
    }

    function waveViews(node: string, label: string, opts: ViewOptions) {
        const p = probe(node), m = meta(node), out: View[] = [spectrumView(node), timeView(node, opts.passband)];
        const sps = m.sps;
        if (m.domain === "baseband" && sps && Number.isInteger(sps) && p.count > 40 * sps) {
            // symbol instants: the sampling phase with the largest mean power
            const x = p.latest(Math.min(p.count, 1500 * sps)), e = new Float64Array(sps);
            for (let k = 0; k < x.size; k++) e[k % sps] += x.data[2 * k] ** 2 + x.data[2 * k + 1] ** 2;
            const phase = e.indexOf(Math.max(...e)), i: number[] = [], q: number[] = [];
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
    function markIq(view: View | undefined, unit: string) {
        if (!showTruth || view?.type !== "spectrum") return;
        const fc = meta(unit).fc ?? 0, lines = [], leak = values[unit === "mod" ? "mod.loLeakDbm" : "demod.dcDbm"];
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
        // in the order the signal takes: the page lists the sampled IF's stages after the modem output they make up
        const named = new Map(stages.filter(s => !["reference", "txpath"].includes(s.id)).map(s => [s.node, s.label]));
        const rows = Object.keys(blocks).filter(id => named.has(id) && has(id) && ["baseband", "real-if"].includes(meta(id).domain))
            .map(id => ({ label: named.get(id)!, value: meta(id).delay * 1e6 }));
        return { id: "delay", type: "levels", title: "Delay through the chain: filters and propagation", unit: "us", rows };
    }

    /** the matched filter at one sampling instant: each input sample times its tap, and the sum */
    function filterStep(sps: number) {
        const taps = Array.from(blocks.mf.taps(sps)), n = taps.length, x = newest("agc", 40 * sps + n), count = x.length / 2 - n;
        const at = (k: number) => taps.reduce((a, t, j) => a + t * x[2 * (k + j)], 0);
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
    function evmSymbols(symbols: ArrayLike<number> & Iterable<number>, points: ArrayLike<number>) {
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
        const w = Array.from(eq.coefficients as ArrayLike<number>), b = Array.from(eq.feedbackCoefficients as ArrayLike<number>), center = (w.length / 2) >> 1;
        const part = (v: number[], k: number) => v.filter((_, i) => i % 2 === k), at = (v: number[], from: number) => v.map((_, i) => from + i);
        const taps = (v: number[], from: number, name: string) => [0, 1].map((k) => ({ name: `${name}${k ? "imaginary" : "real"}`, x: at(part(v, k), from), y: part(v, k) }));
        const line = (id: string, title: string, xlabel: string, ylabel: string, series: Series, more: object = {}) => ({ id, type: "line", title, xlabel, ylabel, series, ...more });
        const out = [
            line("eq taps", "Equalizer taps (0: the center tap)", "tap", "weight", taps(w, -center, "")),
            line("eq response", "Equalizer gain across the band", "frequency / symbol rate", "dB", [{ name: "gain", x: h.frequency, y: h.gainDb }]),
            line("eq delay", "Equalizer group delay", "frequency / symbol rate", "symbols", [{ name: "delay", x: h.frequency, y: h.delaySymbols }]),
        ];
        if (b.length) out.splice(1, 0, line("eq feedback", "Decision-feedback taps", "symbols back", "weight", taps(b, 1, "")));
        return out;
    }

    /** the newest `n` samples a node put out, as [i, q, ...] */
    const newest = (node: string, n: number) => probe(node).latest(Math.min(probe(node).count, n)).data!;

    /** views that show how this stage does its work */
    function teachingViews(stageId: string) {
        const points = link.constellation.points, sps: number = values["shp.sps"], out: View[] = [];
        const symbols = (node: string) => has(node) && probe(node).count >= 100 ? newest(node, 2000) : null;
        const wave = (node: string) => has(node) && meta(node).sps === sps && probe(node).count >= 100 * sps ? newest(node, 800 * sps) : null;
        if (stageId === "shaper" && has("map") && has("shp")) {
            if (probe("map").count >= 8) out.push(T.pulseBuild(newest("map", 8), blocks.shp.taps(), sps));
            const w = wave("shp");
            if (w) out.push(T.transitions(w, sps, points));
        }
        if (stageId === "mf" && wave("mf")) out.push(T.transitions(wave("mf")!, sps, points));
        if (stageId === "mf" && has("agc") && probe("agc").count >= 100 * sps) {
            // switched off there is no filter to show at work
            if (blocks.mf.params.enabled) out.push(filterStep(sps));
            out.push(delayView());
        }
        if (stageId === "timing" && wave("mf")) out.push(T.timingCurve(wave("mf")!, sps));
        const s = ["carrier", "demapper"].includes(stageId) && symbols("car");
        if (s) out.push(T.decisions(s, points), T.noiseHistogram(s, points));
        if (s && stageId === "carrier") out.push(T.phaseCurve(s, points), evmSymbols(s, points));
        if (stageId === "pa" && has("pa")) {
            const curve = blocks.pa.curve();
            out.push(T.twoTone(curve, PA_REF_DBM - 25, PA_REF_DBM + 9, PA_REF_DBM - values["pa.ibo"]));
        }
        if (["pa", "channel", "lnb", "buc", "if_buc"].includes(stageId)) {
            const chain = stages.filter(s => s.node && has(s.node) && !["reference", "txpath"].includes(s.id) && ["baseband", "real-if"].includes(meta(s.node).domain));
            const at = chain.map(s => ({ label: s.label, fc: meta(s.node).domain === "real-if" ? output()!.ifHz : meta(s.node).fc ?? 0 }));
            const width = symbolRate() * (1 + values["shp.beta"]);
            if (new Set(at.map(s => Math.round(s.fc / 1e6))).size > 1) out.push(T.frequencyPlan(at.map(s => ({ ...s, width }))));
        }
        if (["buc", "lnb", "mod", "demod"].includes(stageId))
            out.push(T.phaseNoise({ "DRO (low-cost LNB)": block.DRO_PHASE_NOISE, "synthesizer": block.PLL_PHASE_NOISE, "10 MHz OCXO": block.OCXO_10MHZ }));
        if (stageId === "scrambler" && has("src") && has("scr") && values["scr.type"] !== "none" && probe("scr").count >= 48) {
            const bits = (node: string) => Array.from(newest(node, 48).filter((_, k) => k % 2 === 0), v => v > 0.5 ? 1 : 0);
            out.push(T.scrambling(bits("src"), bits("scr")));
        }
        if (["shaper", "pa"].includes(stageId)) {
            const node = stageId === "pa" ? "pa" : "shp";
            if (has(node) && probe(node).count >= 4096 && meta(node).domain === "baseband") out.push(T.ccdf(probe(node).ccdf()));
        }
        if (s && stageId === "carrier") out.push(T.persistence(symbols("car")!, points), T.merHistory(newest("car", 8000), points));
        if (stageId === "framesync" && has("car") && probe("car").count >= 2 * link.frameSymbols)
            out.push(T.syncPeak(newest("car", Math.min(3 * link.frameSymbols, 6000)), link.syncReference().data, values["fs.threshold"] ?? 0.65));
        if (stageId === "ber" && has("ber") && probe("ber").count >= 2048)
            out.push(...T.errors(newest("ber", 32768).filter((_, k) => k % 2 === 0)));
        if (stageId === "framer") out.push(T.frame({ info: link.infoBits, message: link.messageBits, code: link.codeBits,
            channel: link.channelBits, sync: link.frameBits - link.channelBits }));
        if (stageId === "ber") {
            const uncoded = ([["BPSK", "bpsk", 1], ["QPSK", "qpsk", 2], ["8PSK", "8psk", 3], ["16QAM", "16qam", 4], ["64QAM", "64qam", 6]] as [string, string, number][])
                .map(([name, id, bits]) => ({ name, bits, ber: (e: number) => dsp.metrics.theoryBer(id, e) }));
            if (values["chan.noise"]) out.push(T.efficiency(uncoded, { ebn0Db: ebn0Db(), bits: link.bitsPerSymbol * link.efficiency }));
        }
        return out;
    }

    /** how far the eye of a two-level I is open at the sampling instants, as a share of the spacing of the levels */
    function openingText(traces: { i: Float64Array }[], sps: number) {
        const points = Array.from(link.constellation.points).filter((_, k) => k % 2 === 0);
        if (new Set(points.map((v) => Math.abs(v).toFixed(6))).size !== 1) return "";
        const v = traces.flatMap((t) => [t.i[0]!, t.i[sps]!]), up = v.filter((a) => a > 0), down = v.filter((a) => a < 0);
        if (!up.length || !down.length) return "";
        const mean = v.reduce((a, b) => a + Math.abs(b), 0) / v.length, height = (Math.min(...up) - Math.max(...down)) / (2 * mean);
        // the width: how far either side of the middle instant the traces keep to their side
        const keeps = (k: number) => traces.every((t) => (t.i[sps + k]! > 0) === (t.i[sps]! > 0));
        let early = 0, late = 0;
        while (early < sps / 2 && keeps(-early - 1)) early++;
        while (late < sps / 2 && keeps(late + 1)) late++;
        return `, ${Math.round(100 * height)} % open` + (height > 0 ? `, ${Math.min(100, Math.round(100 * (early + late) / sps))} % of a symbol wide` : "");
    }

    function traceViews(id: string): View[] {
        const t: modem.Trace | undefined = node(id).trace;
        if (!t) return [];
        if (SYNC_VIEWS[id]) return SYNC_VIEWS[id]();
        // what has a name of its own: [title, x axis, y axis]
        const known: Record<string, [string, string, string]> = { "corrected": ["Errors the decoder corrected in each frame", "frame", "corrections"],
            "iterations": ["LDPC iterations in each frame", "frame", "iterations"] };
        return t.names.map(name => {
            const y = t.get(name), [title, xlabel, ylabel] = known[name] ?? [`Loop history: ${name}`, "update", name];
            return { id: `trace ${name}`, type: "line", title, xlabel, ylabel, series: [{ x: axis(t, name, y.length), y }] };
        });
    }

    // ------------------------------------------------------------ synchronizers: estimates against the truth
    /** the offsets the channel applies */
    const applied = () => {
        let hz: number = values["chan.freqOffset"] * symbolRate(), ppm: number = values["chan.clockPpm"];
        for (const [id] of units()) {
            const s = blocks[id]!.status() as unknown as { offsetHz: number; clockPpm: number; ppm: number };
            if (id !== "if_buc") { hz += s.offsetHz; ppm += s.clockPpm; }
            else if (Math.abs(s.ppm) >= block.NEGLIGIBLE_PPM) hz += (blocks[id]!.params.loHz as number) * s.ppm * 1e-6;
        }
        return { hz, deg: values["chan.phaseDeg"], ppm };
    };
    const symbolRate = () => bitRate() / link.infoBits * link.frameSymbols;
    const mean = (y: Float64Array) => y.reduce((a, v) => a + v, 0) / (y.length || 1);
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
    const axis = (t: modem.Trace, name: string, length: number) => Float64Array.from({ length }, (_, i) => t.start(name) + i);
    /** a straight line of the given slope, placed through the newest quarter of the data (where the loop has settled) */
    function truthLine(x: Float64Array, y: Float64Array, slope: number) {
        const from = Math.floor(0.75 * y.length);
        let c = 0;
        for (let i = from; i < y.length; i++) c += y[i] - slope * x[i];
        c /= y.length - from;
        return { name: "actual slope", reference: true, x: [x[0], x[x.length - 1]], y: [c + slope * x[0], c + slope * x[x.length - 1]] };
    }
    const level = (x: ArrayLike<number>, v: number) => ({ name: "actual", reference: true, x: [x[0]!, x[x.length - 1]!], y: [v, v] });
    /** running mean over the last `n` values */
    function smooth(y: Float64Array, n: number) {
        let s = 0;
        return Float64Array.from(y, (v, i) => { s += v - (i >= n ? y[i - n] : 0); return s / Math.min(i + 1, n); });
    }
    // each run's loop history starts when its own loop did, so the pinned run is not laid over these
    const lineView = (id: string, title: string, ylabel: string, series: { reference?: boolean; [k: string]: unknown }[], more: object = {}) => ({ id, type: "line", title, xlabel: "symbols since the loop was switched on", ylabel,
        series: series.filter(s => showTruth || !s.reference), noPin: true, ...more });
    /** whether the views being made may show what the channel really does (an instructor's), not only the receiver's view */
    let showTruth = false;
    /** a title's note of the true value, for those who may see it */
    const actual = (text: string) => showTruth ? text : "";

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
    const SYNC_VIEWS: Record<string, () => View[]> = { tim: timingViews, car: carrierViews, fa: acquisitionViews };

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
    const belowReference = (): number => has("pa") ? noiseRefDbm() - probe("pa").power().dbm : 0;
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
    function analyzed(node: string, title: string) {
        const p = probe(node), sps = meta(node).sps!, h = blocks.shp.taps();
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
        function fit(phase: number) {
            let i: number[] = [], q: number[] = [];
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
        let best = fit(0);
        for (let phase = 1; phase < sps; phase++) { const f = fit(phase); if (f.error < best.error) best = f; }
        return scatterOf(best.i, best.q, title);
    }
    /** spectrum and constellation where the transmitter ends, the spectrum on the channel, and both at the receiver */
    function overview({ sees = STUDENT }: ViewOptions = {}) {
        const out: View[] = [];
        const add = (id: string, column: string, view: View | null) => { if (view) out.push({ ...view, id, column }); };
        const spectrum = (node: string, title: string) => has(node) ? { ...spectrumView(node), title } : null;
        add("tx spectrum", "tx", spectrum("pa", "Output spectrum"));
        add("tx constellation", "tx", has("pa") ? analyzed("pa", "Output constellation (analyzer)") : null);
        add("channel spectrum", "channel", spectrum("chan", "Spectrum into the receiver"));
        // with what goes into the filter behind it: the flat noise that the filter cuts its own shape out of
        const filtered = spectrum("mf", "Spectrum after the matched filter");
        const input = filtered && has("agc") && blocks.mf.params.enabled ? spectrumView("agc").segments[0] : undefined;
        add("rx spectrum", "rx", filtered && { ...filtered, ...(input && { behind: { ...input, name: "filter input" } }) });
        if (has("car")) {
            const x = probe("car").latest(Math.min(probe("car").count, 600)), i = new Float64Array(x.size), q = new Float64Array(x.size);
            for (let k = 0; k < x.size; k++) { i[k] = x.data[2 * k]; q[k] = x.data[2 * k + 1]; }
            add("rx constellation", "rx", scatterOf(i, q, "Constellation after carrier recovery"));
        }
        return out.filter(v => sees(`@link/plot/${v.id}`));
    }

    /** the plots for one stage that the viewer sees; each has an id, so a pinned run can be laid over the live one */
    function views(stageId: string, { sees = STUDENT, passband }: ViewOptions = {}) {
        showTruth = sees(`${stageId}/truth/actual`);
        return stageViews(stageId, { passband }).filter(v => sees(`${stageId}/plot/${v.id}`));
    }
    function stageViews(stageId: string, opts: ViewOptions): View[] {
        const stage = stages.find(s => s.id === stageId);
        if (!stage) throw new Error(`no stage '${stageId}'`);
        const at = stage.node;
        if (stageId === "ber") return berViews().concat(teachingViews(stageId));
        // the reference shows what it does: where the signal leaves the transmitter, and where the receiver finds it
        if (stageId === "reference") {
            return [["pa", "transmitted spectrum", "Transmitted spectrum"], ["demod", "spectrum", "Spectrum at the receiver"]]
                .filter(([n]) => has(n!)).map(([n, id, title]) => ({ ...spectrumView(n!), id: id!, title: title! }));
        }
        if (!has(at)) return [];
        const m = meta(at);
        const out: View[] = m.domain === "bits" ? bitViews(at, stage.label)
            : m.domain === "soft" ? softViews(at, stage.label)
            : m.domain === "symbols" ? symbolViews(at, stage.label)
            : waveViews(at, stage.label, opts);
        if (stageId === "pa") out.splice(1, 0, ...paViews());
        if (at === "eq") out.push(...equalizerViews());
        if (at === "mod" || at === "demod") markIq(out[0], at);
        if (at === "dec") out.push(...modem.decoderViews(blocks.dec));
        if (stageId === "carrier") {
            const noise = modem.phaseSpectrum(blocks.car, symbolRate());
            if (noise) out.push(noise);
        }
        return out.concat(teachingViews(stageId), traceViews(at));
    }

    /** a steady phase can be compared with the setting (to within the constellation's symmetry); a turning one cannot */
    function phaseText(real: { deg: number; hz: number }, est: { deg: number | null }) {
        const set = `${real.deg.toFixed(0)} /`;
        if (est.deg === null) return `${set} - deg`;
        if (real.hz) return `${set} turning`;
        const step = 360 / dsp.symmetry(link.constellation), near = est.deg + step * Math.round((real.deg - est.deg) / step);
        return `${set} ${near.toFixed(0)}° mod ${step}`;
    }

    const STATION_TEXT: Record<string, string> = { "gps-locked": "locked to GPS", holdover: "holdover (no GPS)", "free-running": "free-running", none: "off" };
    const UNIT_TEXT: Record<string, string> = { internal: "own oscillator", locked: "locked", holdover: "holdover", "free-running": "locked, source free-running",
        "no-reference": "NO REFERENCE", muted: "MUTED: no reference" };
    /** the state of the station source and of every unit that takes it, as [label, value, key] */
    function reference(): Reading[] {
        return [["10 MHz source", STATION_TEXT[station.status().state]!, "ref.source"],
            ...units().map(([id, label]): Reading => [label, UNIT_TEXT[blocks[id]!.status().state]!, `ref.${id}`])];
    }

    /** the whole link's readings and set offsets that the viewer sees, as [label, value, group, item] */
    function stats({ sees = STUDENT }: ViewOptions = {}): Stat[] {
        const b = blocks.ber.stats, f = blocks.fs.stats, rate = bitRate();
        const Rs = symbolRate(), beta = values["shp.beta"], real = applied(), est = estimates();
        const against = (truth: number, got: number | null, unit: string, digits: number) => `${truth.toFixed(digits)} / ${got === null ? "-" : got.toFixed(digits)} ${unit}`;
        // large counts are shortened so that they fit beside the pinned run's
        const count = (n: number) => n < 1e4 ? String(n) : n < 1e6 ? `${(n / 1e3).toFixed(n < 1e5 ? 1 : 0)}k` : `${(n / 1e6).toFixed(2)}M`;
        const errors: Reading[] = [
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
        const got = (v: number | null, unit: string, digits: number) => v === null ? "-" : `${v.toFixed(digits)} ${unit}`;
        const hz = est.hz === null ? null : est.hz / 1e3;
        // an offset the viewer may know both of reads "set / receiver"; otherwise whichever of the two is theirs
        const offset = (key: string, label: string, set: string, estimate: string, both: () => string): Stat | null => {
            const reading = `@link/reading/${key}`, truth = `@link/truth/${key}`;
            if (sees(reading) && sees(truth)) return [label, both(), "Offsets: set / receiver", reading];
            if (sees(reading)) return [label, estimate, "Receiver estimates", reading];
            return sees(truth) ? [label, set, "Set offsets", truth] : null;
        };
        const estimated = [
            offset("frequency", "Frequency offset", got(real.hz / 1e3, "kHz", 1), got(hz, "kHz", 1), () => against(real.hz / 1e3, hz, "kHz", 1)),
            offset("phase", "Phase offset", got(real.deg, "deg", 0), got(est.deg, "deg", 0), () => phaseText(real, est)),
            offset("clock", "Clock offset", got(real.ppm, "ppm", 0), got(est.ppm, "ppm", 0), () => against(real.ppm, est.ppm, "ppm", 0)),
        ].filter((r): r is Stat => !!r);
        const left: Reading[] = [
            ["Phase error left", est.errorDeg === null ? "-" : `${est.errorDeg.toFixed(1)} deg rms`, "phaseError"],
            ["Timing offset", est.samples === null ? "-" : `${est.samples.toFixed(1)} samples`, "timing"],
            ["Rotation fixed", `${f.rotationDeg.toFixed(0)} deg`, "rotation"],
        ];
        // the receiver's other rows share the offsets' heading only while every offset shown reads "set / receiver"
        const heading = estimated.length && estimated.every(r => r[2] === "Offsets: set / receiver") ? "Offsets: set / receiver" : "Receiver estimates";
        const facts: Reading[] = [
            ["Modem time", `${(1e3 * sent / rate).toFixed(3)} ms`, "time"],
            ["Eb/N0", values["chan.noise"] ? `${ebn0Db().toFixed(1)} dB` : "no noise", "ebn0"],
            ["Data rate", `${(rate / 1e6).toFixed(3)} Mbit/s`, "dataRate"],
            ["Symbol rate", `${(Rs / 1e6).toFixed(3)} Msym/s`, "symbolRate"],
            ["Bandwidth", ["rrc", "rc"].includes(values["shp.shape"]) ? `${(Rs * (1 + beta) / 1e6).toFixed(2)} MHz` : "not band limited", "bandwidth"],
            ["Overhead", `${(100 * (1 - link.efficiency)).toFixed(0)} %`, "overhead"],
        ];
        const rows = (group: string, list: Reading[]) => list.map(([label, value, key]): Stat => [label, value, group, `@link/reading/${key}`]).filter(r => sees(r[3]));
        return [...rows("Errors", errors), ...estimated, ...rows(heading, left), ...rows("Link", facts), ...rows("Reference", reference())];
    }

    /** the level and rate of the signal that leaves each stage carrying one, as [label, value, item] */
    function stageReadings({ sees = STUDENT }: ViewOptions = {}) {
        const seen = new Set<string>(), out: Reading[] = [];
        for (const s of stages) {
            if (!has(s.node) || seen.has(s.node) || !probe(s.node).count) continue;
            seen.add(s.node);
            const m = meta(s.node);
            if (m.domain !== "baseband" && m.domain !== "real-if") continue;
            const dbm = probe(s.node).power().dbm;
            out.push([s.label, `${Number.isFinite(dbm) ? dbm.toFixed(1) : "-"} dBm, ${short(m.Fs / 1e6)} MS/s`, `${s.id}/reading/power`]);
        }
        return out.filter((r) => sees(r[2]));
    }

    // ------------------------------------------------------------ what students see
    /** the true values of a stage that the viewer sees, as [label, value, item]; a stage's plots carry their own */
    function truths(stageId: string, { sees = STUDENT }: ViewOptions = {}) {
        const stage = stages.find(s => s.id === stageId), out: Reading[] = [];
        if (stageId === "reference") out.push(["10 MHz error", `${short(station.status().ppm)} ppm`, "reference/truth/error"]);
        // "Modem output" shows the up-converter's signal: its error belongs to the up-converter's own stage
        else if (stage && stageId !== "txpath") {
            const b = [node(stage.node), node(stage.id)].find(x => x?.oscillatorError);
            if (b) {
                const e = b.oscillatorError();
                out.push(["Frequency error", e ? `${short(e.ppm)} ppm (${hertz(e.hz)})` : "-", `${stageId}/truth/frequency`]);
            }
        }
        return out.filter(r => sees(r[2]));
    }
    /** controls that matter for a stage in the current settings, and that the viewer sees */
    const controlsFor = (stageId: string, { sees = STUDENT }: ViewOptions = {}) => [...controls.values()].filter(c => c.stage === stageId
        && sees(`${stageId}/setting/${c.id}`)
        && !(c.stage === "descrambler" && values["dsc.match"] && (c.id === "dsc.type" || c.id === "dsc.perFrame"))
        && !(c.stage === "mf" && values["mf.match"] && (c.id === "mf.shape" || c.id === "mf.beta"))
        && !(c.id.startsWith("if.") && !realIf()));
    /** the settings that switch a stage off, other than its own "enabled" */
    const SWITCHES: Record<string, [string, Value]> = { scrambler: ["scr.type", "none"], encoder: ["link.code", "none"], pa: ["pa.model", "none"], interleaver: ["link.interleaveDepth", 1] };
    /** whether a stage is switched off, as far as the viewer may know: not if the setting that does it is hidden */
    function isOff(stageId: string, { sees = STUDENT }: ViewOptions = {}) {
        const stage = stages.find(s => s.id === stageId), b = node(stage?.node ?? "");
        const known = (id: string) => sees(`${controls.get(id)?.stage ?? stageId}/setting/${id}`);
        if (b && b.params.enabled === false && known(`${stage!.node}.enabled`)) return true;
        const [id, off] = SWITCHES[stageId] ?? [];
        return !!id && values[id] === off && known(id);
    }
    /** every item of a stage, or of the whole link ("@link"), for the instructor to choose from */
    function items(owner: string) {
        const out = new Map<string, { item: string; kind: string; label: string }>();
        const add = (item: string, label: string) => { if (!out.has(item)) out.set(item, { item, kind: item.split("/")[1]!, label }); };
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
    function meets(c: any, goal: block.Goal, errorWindow: block.ErrorWindow) {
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
        if (c.kind === "refLocked") return node(c.unit)?.status().state === "locked";
        if (c.kind === "segments") return has(c.node) ? spectrumView(c.node).segments.length === c.count : null;
        return false;
    }
    /** follows a goal as the link runs: {update(): {state, heldS}, reset()}; any change of a setting starts it again */
    function tracker(goal: block.Goal) {
        let seen = 0, t!: block.GoalTracker;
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
    const paceFor = (goal: block.Goal | null | undefined) => (goal?.minBits ?? 0) / bitRate() / 30;

    build();
    return {
        values, controls, set, run, advance, estimates, views, overview, stats, tracker, paceFor, reference,
        get ebn0Db() { return ebn0Db(); },
        locked: isLocked,
        /** locks or unlocks a stage or a control */
        setLock: (id: string, on: boolean) => { if (on) locked.add(id); else locked.delete(id); },
        get locks() { return [...locked]; },
        /** modem time simulated so far, and that of one full processing step, in seconds */
        get time() { return sent / bitRate(); }, get stepSeconds() { return chunk() / bitRate(); },
        get stages() { return stages; }, get graph() { return g; }, get link() { return link; },
        get blocks() { return blocks; }, get probes() { return probes; }, get steps() { return steps; },
        describe: (stageId: string) => {
            if (stageId === "reference") return { summary: "The station's 10 MHz source, normally disciplined by GPS. The modulator, up-converter, LNB and demodulator make their frequencies from it. A unit without it runs on its own oscillator or mutes." };
            const s = stages.find(x => x.id === stageId);
            return s && node(s.node) ? (node(s.node) as block.Block).describe!() : null;
        },
        controlsFor, truths, isOff, items, stageReadings,
    };
}
