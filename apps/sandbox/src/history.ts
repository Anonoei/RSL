// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/** Undo and redo over snapshots (strings) of whatever is being edited. */
export class History {
    private past: string[] = [];
    private future: string[] = [];
    private now = "";
    constructor(private limit = 100) {}
    /** starts over from `state` */
    reset(state: string) { this.past = []; this.future = []; this.now = state; }
    /** takes `state` as the newest; false if nothing changed */
    record(state: string): boolean {
        if (state === this.now) return false;
        this.past.push(this.now);
        if (this.past.length > this.limit) this.past.shift();
        this.now = state; this.future = [];
        return true;
    }
    /** the state before this one, or null */
    undo(): string | null {
        const s = this.past.pop();
        if (s === undefined) return null;
        this.future.push(this.now);
        return (this.now = s);
    }
    redo(): string | null {
        const s = this.future.pop();
        if (s === undefined) return null;
        this.past.push(this.now);
        return (this.now = s);
    }
    get canUndo() { return this.past.length > 0; }
    get canRedo() { return this.future.length > 0; }
}
