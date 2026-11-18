// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * Operating the controller as an operator does: logging in at a level, choosing the operating mode, reading and
 * acknowledging alarms, running the built-in test, and the faults an instructor can put on the station. By default
 * nothing here gets in the way (everybody is a supervisor, the mode is automatic, there are no faults); a lesson turns
 * it on.
 */
import { AXES, AxisName } from "./mechanics/pedestal";
import type { Simulator } from "./sim";

export type Level = "none" | "operator" | "supervisor";
export type Mode = "standby" | "manual" | "auto" | "stow";
export const MODES: Mode[] = ["standby", "manual", "auto", "stow"];
export type FaultKind = "az-drive" | "el-drive" | "pol-drive" | "beacon-receiver" | "tx-interlock";
export const FAULTS: Record<FaultKind, { label: string; needs: Level; fix: string }> = {
    "az-drive": { label: "Azimuth drive trip", needs: "supervisor", fix: "reset the azimuth drive" },
    "el-drive": { label: "Elevation drive trip", needs: "supervisor", fix: "reset the elevation drive" },
    "pol-drive": { label: "Polarization drive trip", needs: "supervisor", fix: "reset the polarization drive" },
    "beacon-receiver": { label: "Beacon receiver offline", needs: "operator", fix: "restart the beacon receiver" },
    "tx-interlock": { label: "Transmit interlock fault", needs: "supervisor", fix: "reset the interlock" },
};

/** the access codes (the same on every station: this is practice, not security) */
export const ACCESS_CODES: Record<Exclude<Level, "none">, string> = { operator: "1234", supervisor: "4321" };
const RANK: Record<Level, number> = { none: 0, operator: 1, supervisor: 2 };
/** wrong codes in a row that lock the console, and for how long (simulated seconds) */
export const MAX_ATTEMPTS = 3, LOCKOUT_S = 60;
/** a restart of the beacon receiver takes this long (s) */
export const RESTART_S = 20;
/** the wind setting from which the controller warns that the antenna should be stowed */
export const WIND_WARNING = 4;

export type Action = "drive" | "routine" | "transmit";

export interface Alarm { id: string; severity: "warning" | "alarm"; text: string; sinceS: number; acked: boolean }
export interface TestLine { name: string; ok: boolean; detail: string }

export class Operations {
    /** the console asks for a login before anything can be done */
    accessRequired = false;
    private current: Level = "supervisor";
    mode: Mode = "auto";
    private faults = new Map<FaultKind, number>();
    private restartAt: number | null = null;
    private wrong = 0;
    private lockedUntil = 0;
    private since = new Map<string, number>();
    private acked = new Set<string>();
    /** the controller itself is moving the antenna (to stow), whatever the mode says */
    private internal = false;

    constructor(private sim: Simulator) {}

    // ---- access
    get level(): Level { return this.accessRequired ? this.current : "supervisor"; }
    /** require a login from now on, starting logged out */
    requireAccess(on = true) { this.accessRequired = on; this.current = on ? "none" : "supervisor"; this.wrong = 0; }
    can(level: Exclude<Level, "none">): boolean { return RANK[this.level] >= RANK[level]; }
    get lockedOut(): boolean { return this.sim.timeS < this.lockedUntil; }

    /** enter an access code; says what happened */
    login(code: string): string {
        const say = (t: string) => { this.sim.acu.say(t); return t; };
        if (!this.accessRequired) return "no login is needed";
        if (this.lockedOut) return say(`console locked: try again in ${Math.ceil(this.lockedUntil - this.sim.timeS)} s`);
        const level = (Object.keys(ACCESS_CODES) as Exclude<Level, "none">[]).find(l => ACCESS_CODES[l] === code.trim());
        if (!level) {
            if (++this.wrong >= MAX_ATTEMPTS) { this.wrong = 0; this.lockedUntil = this.sim.timeS + LOCKOUT_S; return say(`wrong code: console locked for ${LOCKOUT_S} s`); }
            return say(`wrong code (${this.wrong} of ${MAX_ATTEMPTS})`);
        }
        this.wrong = 0;
        this.current = level;
        return say(`logged in as ${level}`);
    }
    logout() { if (this.accessRequired && this.current !== "none") { this.current = "none"; this.sim.acu.say("logged out"); } }

    /** take over another station's console state (the antenna was changed, the operator was not) */
    adopt(other: Operations) {
        this.accessRequired = other.accessRequired; this.current = other.current; this.mode = other.mode;
        for (const k of other.activeFaults) this.inject(k);
    }

    // ---- what is allowed
    /** why a command is refused, or null if it can go ahead */
    refuse(action: Action, axis?: AxisName): string | null {
        if (this.internal) return null;
        if (this.accessRequired && this.current === "none") return "log in first";
        if (action === "transmit") {
            if (this.mode === "standby") return "the controller is in standby";
            if (this.mode === "stow") return "the antenna is stowed";
            return null;
        }
        if (this.mode === "standby") return "drives are off (standby): select manual or auto";
        if (this.mode === "stow") return "the antenna is stowed: only a supervisor can leave stow";
        if (action === "routine" && this.mode === "manual") return "manual mode: select auto for routines";
        if (axis && this.faulted(`${axis}-drive` as FaultKind)) return `${axis} drive fault: reset the drive (supervisor)`;
        if (action === "routine") { const bad = AXES.find(a => this.faulted(`${a}-drive` as FaultKind)); if (bad) return `${bad} drive fault: reset the drive (supervisor)`; }
        return null;
    }
    /** why the transmitter may not radiate because of the console, or null */
    transmitBlock(): string | null {
        if (this.faulted("tx-interlock")) return "transmit interlock fault";
        return this.refuse("transmit");
    }

    /** choose the operating mode; leaving stow takes a supervisor */
    setMode(mode: Mode): string | null {
        if (this.accessRequired && this.current === "none") return this.say("log in first");
        if (mode === this.mode) return null;
        if (this.mode === "stow" && !this.can("supervisor")) return this.say("only a supervisor can leave stow");
        const acu = this.sim.acu;
        this.mode = mode;
        if (mode === "standby" || mode === "stow") { acu.abort(); this.sim.inhibit(`mode ${mode}`); }
        if (mode === "stow") this.stow();
        this.say(`mode: ${mode}`);
        return null;
    }
    private stow() {
        const ped = this.sim.pedestal, mid = (ped.az.spec.minDeg + ped.az.spec.maxDeg) / 2;
        this.internal = true;
        try { this.sim.acu.goto({ az: mid, el: ped.el.spec.maxDeg, pol: 0 }); } finally { this.internal = false; }
    }
    get stowed(): boolean { return this.mode === "stow" && !this.sim.pedestal.moving && !this.sim.acu.busy; }

    // ---- faults (an instructor puts them on; the remedies are the operator's)
    faulted(kind: FaultKind): boolean { return this.faults.has(kind); }
    get activeFaults(): FaultKind[] { return [...this.faults.keys()]; }
    inject(kind: FaultKind) {
        if (this.faults.has(kind)) return;
        this.faults.set(kind, this.sim.timeS);
        const drive = /^(az|el|pol)-drive$/.exec(kind);
        if (drive) {
            const axis = drive[1] as AxisName;
            this.sim.acu.abort();
            this.sim.pedestal[axis].stop();
            this.sim.pedestal[axis].faulted = true;
            this.sim.inhibit(`${FAULTS[kind].label.toLowerCase()}`);
        }
        if (kind === "beacon-receiver" || kind === "tx-interlock") this.sim.touch();
        this.sim.acu.say(`ALARM: ${FAULTS[kind].label}`);
    }
    /** an instructor takes a fault off (a repair); the alarm it raised stays until acknowledged */
    clear(kind: FaultKind) {
        if (!this.faults.delete(kind)) return;
        const drive = /^(az|el|pol)-drive$/.exec(kind);
        if (drive) this.sim.pedestal[drive[1] as AxisName].faulted = false;
        if (kind === "beacon-receiver") this.restartAt = null;
        this.sim.touch();
    }
    clearAll() { for (const k of this.activeFaults) this.clear(k); }

    /** the operator's remedies */
    resetDrive(axis: AxisName): string {
        if (!this.can("supervisor")) return this.say("resetting a drive takes a supervisor");
        if (!this.faulted(`${axis}-drive` as FaultKind)) return this.say(`${axis} drive: nothing to reset`);
        this.clear(`${axis}-drive` as FaultKind);
        return this.say(`${axis} drive reset`);
    }
    resetInterlock(): string {
        if (!this.can("supervisor")) return this.say("resetting the interlock takes a supervisor");
        if (!this.faulted("tx-interlock")) return this.say("interlock: nothing to reset");
        this.clear("tx-interlock");
        return this.say("transmit interlock reset");
    }
    restartBeaconReceiver(): string {
        if (!this.can("operator")) return this.say("log in first");
        if (this.restartAt !== null) return this.say("the receiver is restarting");
        this.restartAt = this.sim.timeS + RESTART_S;
        return this.say(`beacon receiver restarting (${RESTART_S} s)`);
    }
    get restarting(): boolean { return this.restartAt !== null; }

    // ---- alarms
    /** what is wrong now: faults, an inhibited transmitter, axes at their limits, high wind */
    alarms(): Alarm[] {
        const now = this.sim.timeS, out: Omit<Alarm, "sinceS" | "acked">[] = [];
        for (const k of this.activeFaults) out.push({ id: `fault:${k}`, severity: "alarm", text: FAULTS[k].label });
        if (this.restartAt !== null) out.push({ id: "restart", severity: "warning", text: "Beacon receiver restarting" });
        if (this.sim.alarm) out.push({ id: "tx-inhibit", severity: "alarm", text: `Transmit inhibit: ${this.sim.alarm}` });
        for (const a of AXES) if (this.sim.pedestal[a].atLimit) out.push({ id: `limit:${a}`, severity: "warning", text: `${a} at its travel limit` });
        if (this.sim.pedestal.wind >= WIND_WARNING && this.mode !== "stow") out.push({ id: "wind", severity: "warning", text: "High wind: stow the antenna" });
        const ids = new Set(out.map(a => a.id));
        for (const id of [...this.since.keys()]) if (!ids.has(id)) { this.since.delete(id); this.acked.delete(id); }
        return out.map(a => {
            if (!this.since.has(a.id)) this.since.set(a.id, now);
            return { ...a, sinceS: this.since.get(a.id)!, acked: this.acked.has(a.id) };
        });
    }
    /** acknowledge an alarm: it stays listed while its cause is there, but stops calling for attention */
    ack(id: string): string {
        if (this.accessRequired && this.current === "none") return this.say("log in first");
        if (!this.alarms().some(a => a.id === id)) return "";
        this.acked.add(id);
        return this.say(`alarm acknowledged: ${id.replace(/^(fault|limit):/, "")}`);
    }
    /** alarms that have not been acknowledged */
    get unacknowledged(): number { return this.alarms().filter(a => !a.acked).length; }

    // ---- the built-in test
    selfTest(): TestLine[] {
        if (this.accessRequired && this.current === "none") { this.say("log in first"); return []; }
        const lines: TestLine[] = [];
        for (const a of AXES) {
            const k = `${a}-drive` as FaultKind, bad = this.faulted(k);
            lines.push({ name: `${a} drive`, ok: !bad, detail: bad ? `tripped: ${FAULTS[k].fix} (supervisor)` : "ok" });
        }
        const rx = this.faulted("beacon-receiver");
        lines.push({ name: "beacon receiver", ok: !rx, detail: rx ? `no signal path: ${FAULTS["beacon-receiver"].fix}` : this.restartAt !== null ? "restarting" : "ok" });
        const il = this.faulted("tx-interlock");
        lines.push({ name: "transmit interlock", ok: !il, detail: il ? `fault: ${FAULTS["tx-interlock"].fix} (supervisor)` : "ok" });
        lines.push({ name: "encoders", ok: true, detail: "ok" });
        this.sim.acu.say(`self-test: ${lines.every(l => l.ok) ? "all ok" : lines.filter(l => !l.ok).map(l => l.name).join(", ") + " failed"}`);
        return lines;
    }

    /** advance the clock (called by the simulator at every step) */
    step() {
        if (this.restartAt !== null && this.sim.timeS >= this.restartAt) {
            this.restartAt = null;
            if (this.faults.delete("beacon-receiver")) this.sim.touch();
            this.sim.acu.say("beacon receiver back");
        }
    }

    private say(text: string): string { this.sim.acu.say(text); return text; }
}
