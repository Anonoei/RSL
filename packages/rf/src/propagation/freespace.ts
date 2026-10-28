// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, withMeta, bandKey, PsdBand, scalePsd, shiftPsd } from "@rsl/block";
import { needCarrier } from "../core/util";
import * as dsp from "@rsl/dsp";
import { fspl } from "../analysis/linkbudget";

const C = 299792458;

/**
 * Free-space propagation: path loss at each band's center frequency, propagation delay (metadata) and optional
 * Doppler shift from a constant range rate (positive = receding, lowers the frequency).
 */
export class FreeSpacePath extends Stage {
    static override params = [
        { name: "distanceM", level: "basic" as const, label: "Distance", type: "number" as const, default: 38000e3, unit: "m", min: 1 },
        { name: "rangeRateMps", level: "basic" as const, label: "Range rate", type: "number" as const, default: 0, unit: "m/s" },
    ];
    private ncos = new Map<string, dsp.NCO>();
    reset() { this.ncos.clear(); }
    lossDb(freqHz: number) { return fspl(this.num("distanceM"), freqHz); }
    process1(f: Frame): Frame {
        const m = f.meta;
        needCarrier("FreeSpacePath", m.fc);
        let data = f.data.mul(10 ** (-this.lossDb(m.fc) / 20)).astype(f.data.dtype.complex ? f.data.dtype : "cf32");
        const v = this.num("rangeRateMps");
        if (v !== 0) {
            const delta = -m.fc * v / C, df = m.inverted ? -delta : delta;      // shift of the absolute frequency, then of the samples
            let nco = this.ncos.get(bandKey(m));
            if (!nco) { nco = new dsp.NCO(); this.ncos.set(bandKey(m), nco); }
            data = nco.mix(data, df, m.Fs).astype("cf32");
        }
        const L = 10 ** (this.lossDb(m.fc) / 10);
        return { data, meta: withMeta(m, { delay: m.delay + this.num("distanceM") / C, noiseTemp: m.noiseTemp / L }) };
    }
    override psd1(b: PsdBand): PsdBand {
        const m = b.meta;
        needCarrier("FreeSpacePath", m.fc);
        const L = 10 ** (this.lossDb(m.fc) / 10);
        const delta = -m.fc * this.num("rangeRateMps") / C;
        const meta = withMeta(m, { delay: m.delay + this.num("distanceM") / C, noiseTemp: m.noiseTemp / L });
        return scalePsd(shiftPsd(b, m.inverted ? -delta : delta), 1 / L, meta);
    }
    describe(): Description {
        return { name: "Free-space path", summary: "Spreading loss, propagation delay and Doppler.", equations: ["L = 20 log10(4 pi d f / c)", "f_rx = f_tx (1 - v/c)", "tau = d / c"] };
    }
}

