// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { Block, Description, Frame, Scene, withMeta } from "@rsl/block";
import { ndarray } from "@rsl/ndarray";
import type { LinkFormat } from "./link";

/**
 * Releases the framed bits at the channel rate. The framing stages work a frame at a time, which in slow motion would
 * make the signal arrive in jumps; this holds one frame back and hands it on steadily. Inputs: [source, framer].
 */
export class Pacer extends Block {
    static override minIn = 2;
    static override maxIn = 2;
    static override accepts = ["bits"] as never;
    private queue: number[] = [];
    private sourced = 0;
    private sent = 0;
    private meta: Frame["meta"] | null = null;
    constructor(readonly link: LinkFormat) { super(); }
    override reset() { this.queue = []; this.sourced = 0; this.sent = 0; this.meta = null; }
    process([source, framed]: Scene[]): Scene {
        const L = this.link;
        for (const f of source!) this.sourced += f.data.size;
        for (const f of framed!) { for (const b of f.data.data as Uint8Array) this.queue.push(b); this.meta = f.meta; }
        const due = Math.floor(Math.max(0, this.sourced - L.infoBits) * L.frameBits / L.infoBits);
        const n = Math.min(due - this.sent, this.queue.length);
        if (n <= 0) return [];
        const data = new ndarray(n, { dtype: "uint8" });
        (data.data as Uint8Array).set(this.queue.splice(0, n));
        const meta = withMeta(this.meta!, { pos: this.sent });
        this.sent += n;
        return [{ data, meta }];
    }
    describe(): Description { return { name: "Pacer", summary: "Hands the framed bits on at the channel rate." }; }
}
