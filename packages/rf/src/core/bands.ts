// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Band names by frequency. Sources: docs/REFERENCES.md, "Frequency bands". */

export interface Band { name: string; /** exclusive */ lowHz: number; /** inclusive */ highHz: number }

const band = (name: string, lowHz: number, highHz: number): Band => ({ name, lowHz, highHz });

/** ITU-R V.431 bands (lower limit exclusive, upper limit inclusive) */
export const ITU_BANDS: readonly Band[] = [
    band("ULF", 300, 3e3), band("VLF", 3e3, 30e3), band("LF", 30e3, 300e3),
    band("MF", 300e3, 3e6), band("HF", 3e6, 30e6), band("VHF", 30e6, 300e6), band("UHF", 300e6, 3e9),
    band("SHF", 3e9, 30e9), band("EHF", 30e9, 300e9),
];

/** radar letter designations (IEEE 521), as commonly used for satellite and microwave links */
export const LETTER_BANDS: readonly Band[] = [
    band("L", 1e9, 2e9), band("S", 2e9, 4e9), band("C", 4e9, 8e9), band("X", 8e9, 12e9), band("Ku", 12e9, 18e9),
    band("K", 18e9, 27e9), band("Ka", 27e9, 40e9), band("V", 40e9, 75e9), band("W", 75e9, 110e9),
];

const find = (list: readonly Band[], f: number) => list.find(b => f > b.lowHz && f <= b.highHz)?.name;

/** the ITU name and, above 1 GHz, the letter designation of a frequency */
export function bandsOf(freqHz: number): { itu: string | undefined; letter: string | undefined } {
    return { itu: find(ITU_BANDS, freqHz), letter: find(LETTER_BANDS, freqHz) };
}
