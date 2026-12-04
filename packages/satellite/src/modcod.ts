// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Modulation and coding. Thresholds are the ideal Es/N0 for quasi-error-free DVB-S2 (normal frames, AWGN) from
 * ETSI EN 302 307-1 V1.4.1, Table 13.
 */
export interface ModCod {
    name: string;
    modulation: "QPSK" | "8PSK" | "16APSK";
    codeRate: string;
    esn0Db: number;
    /** 16APSK outer to inner ring radius, which depends on the code rate (EN 302 307-1, Table 9) */
    ringRatio?: number;
}

const m = (modulation: ModCod["modulation"], codeRate: string, esn0Db: number, ringRatio?: number): ModCod =>
    ({ name: `${modulation} ${codeRate}`, modulation, codeRate, esn0Db, ...(ringRatio ? { ringRatio } : {}) });

export const MODCODS: ModCod[] = [
    m("QPSK", "1/4", -2.35), m("QPSK", "1/2", 1.00), m("QPSK", "3/4", 4.03), m("QPSK", "8/9", 6.20),
    m("8PSK", "3/5", 5.50), m("8PSK", "2/3", 6.62), m("8PSK", "3/4", 7.91), m("8PSK", "8/9", 10.69),
    m("16APSK", "2/3", 8.97, 3.15), m("16APSK", "3/4", 10.21, 2.85), m("16APSK", "5/6", 11.61, 2.70),
];
export const modcod = (name: string): ModCod => {
    const x = MODCODS.find(c => c.name === name);
    if (!x) throw new Error(`unknown modcod ${name}`);
    return x;
};
