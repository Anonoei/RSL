// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The plain data the plots draw; the models of the pages make it. */

export type Numbers = ArrayLike<number> & Iterable<number>;
/** the levels of a segment, which the analyzer also walks with forEach */
export type Levels = number[] | Float32Array | Float64Array;
export interface Point { x: number; y: number }
/** one band of a spectrum: frequencies in Hz and levels in dBm/Hz */
export interface Segment { freq: Numbers; dbmPerHz: Levels; label?: string; inverted?: boolean; name?: string }

interface Titled { id?: string; title: string; xlabel?: string; ylabel?: string; ystep?: number; noPin?: boolean }
export interface LineView extends Titled {
    type: "line";
    series: { x: Numbers; y: Numbers; name?: string; reference?: boolean }[];
    dots?: { x: Numbers; y: Numbers };
    dotSize?: number;
    xRange?: [number, number];
    yRange?: [number, number];
    labels?: { x: number; y: number; text: string; left?: boolean }[];
}
export interface SpectrumView extends Titled {
    type: "spectrum";
    segments: Segment[];
    base?: number;
    yRange?: [number, number];
    outlines?: { lo: number; hi: number; label: string }[];
    parts?: (Segment & { name: string })[];
    behind?: Segment & { name: string };
    lines?: { hz: number; label: string }[];
    /** added by the analyzer: its markers, and what it holds */
    marks?: number[];
    held?: { count: number; max: Segment[]; mean: Segment[] } | null;
}
export interface BarsView extends Titled { type: "bars"; x: Numbers; y: Numbers; reference?: Numbers }
export interface ScatterView extends Titled {
    type: "scatter"; x: Numbers; y: Numbers; ideal: Numbers; regions?: boolean;
    path?: { x: Numbers; y: Numbers }; marked?: { x: Numbers; y: Numbers };
}
export interface DensityView extends Titled { type: "density"; x: Numbers; y: Numbers; ideal: Numbers }
export interface RasterView extends Titled { type: "raster"; values: Numbers; rows: number; cols: number }
export interface EyeView extends Titled { type: "eye"; traces: { i: Numbers }[]; length: number }
export interface WaterfallView extends Titled { type: "waterfall"; freq: Numbers; rows: number; cols: number; values: Numbers; spanS: number; level?: string }
export interface BandsView extends Titled {
    type: "bands"; rows: { label: string; spans: { from: number; to: number; label: string; kind: number }[] }[];
    axis?: string; counts?: boolean;
}
export interface LevelsView extends Titled { type: "levels"; rows: { label: string; value: number }[]; unit: string }

export type View = LineView | SpectrumView | BarsView | ScatterView | DensityView | RasterView | EyeView | WaterfallView | BandsView | LevelsView;

/** a canvas of a plot, with what is kept on it between draws */
export interface PlotCanvas extends HTMLCanvasElement {
    shown?: [View, (View | null)?];
    pending?: number;
    /** the level at the top of a spectrum's scale */
    scale?: { title: string; top: number };
    /** the frequency at a horizontal position of a spectrum, or null outside it */
    frequencyAt?: (px: number) => number | null;
}
