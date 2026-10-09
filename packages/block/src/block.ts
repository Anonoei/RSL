// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import type { Level } from "./visibility";
import type { Domain, Frame, Scene } from "./meta";
import { toScene } from "./scene";
import type { PsdBand, PsdScene } from "./psd";

export interface ParamSpec {
    name: string;
    label: string;
    type: "number" | "int" | "bool" | "enum";
    default: number | boolean | string;
    unit?: string;
    min?: number;
    max?: number;
    step?: number;
    options?: string[];
    /** how much a person has to know for this to be worth showing; unmarked is "basic" */
    level?: Level;
}

export interface Description {
    name: string;
    summary: string;
    equations?: string[];
    references?: string[];
}

export type Params = Record<string, number | boolean | string>;

/** throw unless `value` is valid for the parameter */
export function checkParam(spec: ParamSpec, value: number | boolean | string): void {
    const name = spec.name;
    if (spec.type === "bool") {
        if (typeof value !== "boolean") throw new Error(`${name}: expected boolean`);
    } else if (spec.type === "enum") {
        if (!spec.options!.includes(String(value))) throw new Error(`${name}: must be one of ${spec.options}`);
    } else {
        if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${name}: expected a finite number`);
        if (spec.type === "int" && !Number.isInteger(value)) throw new Error(`${name}: expected an integer`);
        if (spec.min !== undefined && value < spec.min) throw new Error(`${name}: ${value} is below minimum ${spec.min}`);
        if (spec.max !== undefined && value > spec.max) throw new Error(`${name}: ${value} is above maximum ${spec.max}`);
    }
}

/**
 * A processing element. Blocks are stateful: `process` is called once per chunk and the
 * output must not depend on how the stream was cut into chunks. Parameter changes made with
 * `set` take effect at the next chunk.
 */
export abstract class Block {
    /** declarative parameter schema, so a UI can build controls */
    static params: ParamSpec[] = [];
    /** minimum / maximum number of inputs (sources: 0, combiners: more than 1) */
    static minIn = 1;
    static maxIn = 1;
    /** the kinds of data a `Stage` takes; RF blocks work on waveforms */
    static accepts: Domain[] = ["baseband", "real-if"];

    params: Params = {};

    constructor(params: Params = {}) {
        const specs = this.specs();
        for (const s of specs) this.params[s.name] = s.default;
        for (const [k, v] of Object.entries(params)) this.set(k, v);
    }

    specs(): ParamSpec[] { return (this.constructor as typeof Block).params; }

    /** validate and set a parameter */
    set(name: string, value: number | boolean | string): this {
        const spec = this.specs().find(s => s.name === name);
        if (!spec) throw new Error(`${this.constructor.name}: unknown parameter '${name}'`);
        checkParam(spec, value);
        this.params[name] = value;
        this.onParam(name);
        return this;
    }
    get(name: string) { return this.params[name]!; }
    protected num(name: string) { return this.params[name] as number; }

    /** hook: a parameter changed (rebuild caches here) */
    protected onParam(_name: string): void {}

    /** throw unless this block takes the kind of data in `domain` */
    protected checkInput(domain: Domain): void {
        const accepts = (this.constructor as typeof Block).accepts;
        if (!accepts.includes(domain)) throw new Error(`${this.constructor.name} takes ${accepts.join(" or ")} input, not ${domain}`);
    }

    /** clear all streaming state */
    reset(): void {}

    abstract describe(): Description;

    /** produce the output for one chunk. Sources get no inputs and must produce `n` samples. */
    abstract process(inputs: Scene[], n: number): Scene | Frame;

    /**
     * The analytic counterpart of `process`: output spectra for input spectra, on `bins` frequency bins. It must not
     * disturb streaming state.
     */
    psd(_inputs: PsdScene[], _bins: number): PsdScene {
        throw new Error(`${this.constructor.name} has no analytic spectrum model`);
    }
}

/** single-input block */
export abstract class Stage extends Block {
    /** process one band; may return one band, several, or null to drop it */
    abstract process1(frame: Frame): Frame | Frame[] | null;
    process(inputs: Scene[]): Scene {
        return inputs[0]!.flatMap(f => { this.checkInput(f.meta.domain); return toScene(this.process1(f)); });
    }
    /** analytic counterpart of `process1` */
    psd1(_band: PsdBand): PsdBand | PsdBand[] | null {
        throw new Error(`${this.constructor.name} has no analytic spectrum model`);
    }
    override psd(inputs: PsdScene[], _bins: number): PsdScene {
        return inputs[0]!.flatMap(b => { this.checkInput(b.meta.domain); const o = this.psd1(b); return o === null ? [] : Array.isArray(o) ? o : [o]; });
    }
}

/** no inputs: generates `n` samples per call */
export abstract class Source extends Block {
    static override minIn = 0;
    static override maxIn = 0;
    abstract generate(n: number): Frame;
    process(_inputs: Scene[], n: number): Scene { return [this.generate(n)]; }
}
