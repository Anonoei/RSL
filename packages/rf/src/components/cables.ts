// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Coaxial cable types from manufacturer data (typical attenuation at VSWR 1.0, room temperature).
 * Every number has its source in docs/REFERENCES.md, "Cables".
 */

export interface CableType {
    name: string;
    description: string;
    impedanceOhm: number;
    /** velocity of propagation as a fraction of c */
    velocityFactor: number;
    /** dB per 100 ft = k1 sqrt(f_MHz) + k2 f_MHz */
    formula?: [k1: number, k2: number];
    /** published [f_MHz, dB per 100 ft] points, used when there is no formula */
    table?: Array<[number, number]>;
    /** highest frequency covered by the published data used here, Hz */
    dataMaxHz: number;
}

const coax = (name: string, description: string, impedanceOhm: number, velocityFactor: number, dataMaxMhz: number,
    data: { formula: [number, number] } | { table: Array<[number, number]> }): CableType =>
    ({ name, description, impedanceOhm, velocityFactor, dataMaxHz: dataMaxMhz * 1e6, ...data });

export const CABLES: Record<string, CableType> = Object.fromEntries([
    coax("RG-58", "Belden 8240, 20 AWG, solid PE", 50, 0.66, 1000, { table: [[1, 0.3], [10, 1.1], [50, 2.5], [100, 3.8], [200, 5.6], [400, 8.4], [700, 11.7], [900, 13.7], [1000, 14.5]] }),
    coax("RG-213", "Belden 8267, 13 AWG, solid PE", 50, 0.66, 4000, { table: [[1, 0.17], [10, 0.55], [50, 1.3], [100, 1.9], [200, 2.7], [400, 4.1], [700, 6.5], [900, 7.6], [1000, 8.0], [4000, 21.5]] }),
    coax("RG-6", "Belden 1694A, 18 AWG, low-loss video", 75, 0.82, 6000, { table: [[1, 0.24], [10, 0.71], [100, 1.95], [270, 3.17], [540, 4.5], [750, 5.4], [1000, 6.3], [1500, 7.8], [2000, 9.2], [3000, 11.5], [4500, 14.5], [6000, 17.7]] }),
    coax("RG-11", "Belden 7731A, 14 AWG, low-loss video", 75, 0.84, 6000, { table: [[1, 0.16], [10, 0.46], [100, 1.28], [540, 2.87], [750, 3.45], [1000, 4.3], [1500, 5.5], [2000, 6.4], [2250, 6.9], [3000, 8.2], [4500, 9.56], [6000, 11.53]] }),
    coax("LMR-195", "Times Microwave LMR-195", 50, 0.80, 8000, { formula: [0.356859, 0.000470] }),
    coax("LMR-240", "Times Microwave LMR-240", 50, 0.83, 8000, { formula: [0.242080, 0.000330] }),
    coax("LMR-400", "Times Microwave LMR-400", 50, 0.84, 8000, { formula: [0.122290, 0.000260] }),
    coax("LMR-600", "Times Microwave LMR-600", 50, 0.87, 8000, { formula: [0.075550, 0.000260] }),
    coax("LMR-900", "Times Microwave LMR-900", 50, 0.87, 5800, { formula: [0.051770, 0.000160] }),
    // solved for k1 and k2 from the 894 and 2000 MHz points; agrees with the whole published table to 8.8 GHz
    coax("LDF4-50A", "CommScope HELIAX 1/2 in foam", 50, 0.88, 8800, { formula: [0.064163, 0.000191] }),
].map(c => [c.name, c]));

/**
 * Attenuation of a cable type, dB per 100 ft. Tables are interpolated linearly in log-log coordinates; above the
 * last point the loss continues along the slope of the last interval, below the first as sqrt(f).
 */
export function cableDbPer100ft(type: CableType, freqHz: number): number {
    const f = Math.abs(freqHz) / 1e6;
    if (type.formula) return type.formula[0] * Math.sqrt(f) + type.formula[1] * f;
    const t = type.table!;
    if (f <= t[0]![0]) return t[0]![1] * Math.sqrt(f / t[0]![0]);
    let i = 1;
    while (i < t.length - 1 && t[i]![0] < f) i++;
    const [f0, a0] = t[i - 1]!, [f1, a1] = t[i]!;
    return a0 * (f / f0) ** (Math.log(a1 / a0) / Math.log(f1 / f0));
}
