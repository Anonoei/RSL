// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Stage, Description, Frame, Meta, withMeta, bandKey, PsdBand, scalePsd, addNoise } from "@rsl/block";
import { K_B, NoiseSource, withNoise, needCarrier } from "../core/util";
import { Jones } from "./polarization";

/** what an antenna does toward one direction */
export interface Toward {
    /** power gain (linear) */
    gain: number;
    /** polarization of the transmitted wave */
    pol: Jones;
    /** power gain including the mismatch to an incoming wave of polarization `wave` */
    coupling: (wave: Jones) => number;
}

/**
 * Common behaviour of antennas. As a transmitter it multiplies by sqrt(gain) so the signal is expressed as EIRP and
 * stamps the wave's polarization; as a receiver it applies gain and the polarization mismatch loss, and adds the
 * antenna noise temperature at its terminals. Subclasses declare the parameters `role` ("tx" or "rx") and `seed`.
 */
export abstract class AntennaBase extends Stage {
    private src = new NoiseSource();
    reset() { this.src.reset(); }

    /** gain and polarization toward the peer, from the pointing parameters */
    abstract toward(freqHz: number): Toward;
    /** receive noise temperature at the terminals, K, given the sky temperature the path reports */
    protected abstract receiveTempK(freqHz: number, skyK: number): number;
    abstract describe(): Description;
    /** whether the receive noise estimate at this frequency lies outside its model's range */
    protected extrapolated(_freqHz: number): boolean { return false; }

    /** the effect of the antenna on one band: power gain, added noise density (W/Hz) and the new metadata */
    private transfer(m: Meta): { gain: number; noise: number; meta: Meta } {
        needCarrier(this.constructor.name, m.fc);
        const t = this.toward(m.fc);
        if (this.params.role === "tx") {
            return { gain: t.gain, noise: 0, meta: withMeta(m, { pol: t.pol, noiseTemp: m.noiseTemp * t.gain }) };
        }
        const gain = m.pol ? t.coupling(m.pol) : t.gain;
        const sky = (m.tags.skyTempK as number | undefined) ?? 0, T = this.receiveTempK(m.fc, sky);
        const meta = withMeta(m, { noiseTemp: m.noiseTemp * gain + T });
        delete (meta as { pol?: Jones }).pol;
        delete meta.tags.skyTempK;
        if (this.extrapolated(m.fc)) meta.tags.approx = true;
        return { gain, noise: K_B * T, meta };
    }

    process1(f: Frame): Frame {
        const t = this.transfer(f.meta);
        const scaled = f.data.mul(Math.sqrt(t.gain)).astype(f.data.dtype);
        const data = t.noise > 0 ? withNoise(scaled, t.noise * f.meta.Fs, this.src.get(this.num("seed"), bandKey(f.meta))) : scaled;
        return { data, meta: t.meta };
    }
    override psd1(b: PsdBand): PsdBand {
        const t = this.transfer(b.meta);
        return addNoise(scalePsd(b, t.gain, t.meta), t.noise);
    }
}
