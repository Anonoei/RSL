// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Named parts that link files can refer to instead of spelling out: antennas, sites, bands and faults. Each is data, with
 * the settings it stands for (the content files hold them); a link file may add or override settings on whatever it refers to.
 */
import type { Params } from "./registry";

export interface CatalogBlock { type: string; label: string; params: Params; extra?: Params }

/** antennas by name ("antenna:dish-1.2m" in a link file) */
export const ANTENNAS: Record<string, CatalogBlock> = {};

export interface Site { name: string; latDeg: number; lonDeg: number; heightM: number }
/** places by name ("sites" in a link file): a link between two of them is as long as they are far apart */
export const SITES: Record<string, Site> = {};

export interface Band { name: string; fromHz: number; toHz: number }
/** bands by name ("band" in a link file): the carrier has to be inside */
export const BANDS: Record<string, Band> = {};

/** a fault: the part of the link it is on (by role), the setting it changes and the value it gives it */
export interface Fault { role: "tx" | "txant" | "path" | "rxant" | "lna" | "relay"; param: string; value: number | boolean | string; note: string }
/** faults by name ("faults" in a link file), for the instructor to put on a link */
export const FAULTS: Record<string, Fault> = {};
