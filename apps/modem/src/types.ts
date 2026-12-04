// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import type { Goal, Level, ParamSpec } from "@rsl/block";
import type * as block from "@rsl/block";
import type * as modem from "@rsl/modem";
import type * as rf from "@rsl/rf";

/** what a setting can hold */
export type Value = number | boolean | string;
export type Values = Record<string, any>;
export type Settings = Record<string, Value>;

/** one control of the page: a block's parameter, or one of the page's own */
export interface Control extends Omit<ParamSpec, "name" | "label"> {
    id: string;
    stage: string;
    /** the node or "link" whose parameter it is; null for the page's own */
    target: string | null;
    name: string;
    label: string;
}
export type Controls = Map<string, Control>;

/** a plot as `rsl.ui` draws it */
export type View = { id: string; type: string; title: string; [k: string]: any };

export interface Stage { id: string; side: string; label: string; node: string }

/** whether the viewer sees an item ("owner/kind/name") */
export type Sees = (item: string) => boolean;
/** [label, value, item] */
export type Reading = [string, string, string];
/** [label, value, group, item] */
export type Stat = [string, string, string, string];

export interface Lesson {
    id: string;
    title: string;
    task: string;
    background?: string;
    hints?: string[];
    level?: Level;
    detail?: Level;
    maxLevel?: Level;
    levels?: Record<string, Level>;
    stage?: string;
    base?: Settings;
    live?: Settings;
    a?: Settings | null;
    lock?: string[];
    highlight?: string[];
    goal?: Goal;
}

/** where a page stands, for what it shows at its level */
export interface Context {
    level?: Level;
    lesson?: Partial<Lesson>;
    values?: Values;
    locks?: string[];
    highlight?: string[];
    show?: string[];
    selected?: string | undefined;
}

/** the nodes of the link by id; which of the IF ones are there depends on the modem output */
export interface Blocks {
    src: modem.BitSource; scr: modem.Scrambler; enc: modem.Encoder; il: modem.Interleaver; frm: modem.Framer; pace: modem.Pacer;
    map: modem.SymbolMapper; shp: modem.PulseShaper; mod: block.ModulatorReference;
    if_up?: rf.Interpolator; if_duc?: rf.Duc; if_dac?: rf.Dac; if_filter?: rf.IfFilter; if_ddc?: rf.Ddc; if_dec?: rf.Decimator;
    if_buc?: rf.Converter; buc?: block.BucReference;
    pa: rf.Amplifier; filt: block.BandFilter; chan: modem.Impairments; lnb: block.LnbReference; demod: block.DemodulatorReference;
    agc: modem.RxAgc; mf: modem.MatchedFilter; tim: modem.TimingRecovery; eq: modem.Equalizer; fa: modem.FrequencyAcquisition;
    car: modem.CarrierRecovery; fs: modem.FrameSync; dem: modem.Demapper; dil: modem.Deinterleaver; dec: modem.Decoder;
    dsc: modem.Descrambler; ber: modem.BerMeter;
}

/** what the page asks a frame for; it is posted to a worker */
export interface Request {
    see: block.Visibility;
    privileged: boolean;
    context: Context;
    stage: string;
    passband?: boolean;
    overview?: boolean;
    readings?: boolean;
    cards: string[];
    owners?: string[] | null;
}
