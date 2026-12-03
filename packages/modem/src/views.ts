// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Plot data showing how a decoder worked, in the shapes that `rsl.ui.plots.view` draws. */
import { coding, welch } from "@rsl/dsp";
import { ndarray } from "@rsl/ndarray";
import type { Decoder } from "./coding";
import type { CarrierRecovery } from "./sync";

export interface DecoderView { id: string; type: string; title: string; [k: string]: unknown }

/** the CRC-16 register after each of `bits`, most significant stage first, one row per bit */
function crcSteps(bits: Uint8Array): DecoderView {
    const rows = Math.min(48, bits.length), values = new Uint8Array(16 * rows);
    let c = 0xffff;
    for (let i = 0; i < rows; i++) {
        const top = ((c >> 15) ^ bits[i]!) & 1;
        c = (c << 1) & 0xffff;
        if (top) c ^= 0x1021;
        for (let k = 0; k < 16; k++) values[16 * i + k] = (c >> (15 - k)) & 1;
    }
    return { id: "crc steps", type: "raster", title: `CRC-16 register (columns) as the first ${rows} bits go in (rows)`, cols: 16, rows, values };
}

export function decoderViews(decoder: Decoder): DecoderView[] {
    const last = decoder.last, out: DecoderView[] = [];
    if (!last) return out;
    const iterations = decoder.trace.get("iterations");
    if (last.unsatisfied && iterations.length) {
        const top = Math.max(10, ...iterations), count = new Array<number>(top + 1).fill(0);
        for (const v of iterations) count[v]! += 1 / iterations.length;
        out.push({ id: "ldpc iterations", type: "bars", title: "LDPC iterations needed per frame", xlabel: "iterations", ylabel: "share of frames",
            x: count.map((_, i) => i), y: count });
        out.push({ id: "ldpc convergence", type: "line", title: "Newest frame: parity checks still failing", xlabel: "iteration", ylabel: "checks",
            series: [{ x: last.unsatisfied.map((_, i) => i), y: last.unsatisfied }] });
    }
    if (last.code.startsWith("conv ")) {
        const paths = coding.viterbiSurvivors(last.llr, last.messageBits, last.code.slice(5) as "1/2", 64);
        const x = Array.from(paths[0]!, (_, i) => i);
        out.push({ id: "survivors", type: "line", title: "Viterbi: the best path into each of the 64 states (further back they merge)",
            xlabel: "step", ylabel: "state", series: paths.map(p => ({ x, y: Array.from(p) })) });
    }
    if (last.crc && last.bits.length) out.push(crcSteps(last.bits));
    return out;
}

/** the spectrum of the phase a carrier loop applies, its slope (the frequency offset) removed: what is left jitters */
export function phaseSpectrum(carrier: CarrierRecovery, symbolRate: number): DecoderView | null {
    const phase = carrier.trace.get("phase (deg)"), n = phase.length;
    if (n < 1024) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sx += i; sy += phase[i]!; sxx += i * i; sxy += i * phase[i]!; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx), at = (sy - slope * sx) / n, left = new ndarray(n, { dtype: "cf64" });
    for (let i = 0; i < n; i++) left.data[2 * i] = (phase[i]! - at - slope * i) * Math.PI / 180;
    const w = welch(left, { fs: symbolRate, nperseg: 512 }), x: number[] = [], y: number[] = [];
    Array.from(w.freq).forEach((f, i) => {
        if (f > 0) { x.push(Math.log10(f)); y.push(10 * Math.log10(Math.max((w.psd as ArrayLike<number>)[i]!, 1e-20))); }
    });
    return { id: "link phase noise", type: "line", title: "Phase noise of the link, as the carrier loop sees it", xlabel: "log10 offset (Hz)",
        ylabel: "dB rad²/Hz", series: [{ x, y }] };
}
