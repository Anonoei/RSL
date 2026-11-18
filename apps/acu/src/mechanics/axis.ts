// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * One motorized axis: speed and acceleration limits, soft limits, a minimum jog pulse, gear backlash and an encoder
 * on the motor side (so backlash is invisible to the controller).
 */
import { AxisSpec } from "../scenario/station";
import { clamp } from "../util";

export type Speed = "slow" | "fast";
type Command =
    | { type: "idle" }
    | { type: "jog"; dir: 1 | -1; speed: Speed; elapsed: number; release: boolean }
    | { type: "target"; target: number; speed: Speed };

const SUBSTEP = 0.01;

export class Axis {
    /** motor-side position referred to the axis, deg */
    motor: number;
    /** actual position of the driven load, deg (lags the motor inside the backlash) */
    load: number;
    velocity = 0;
    atLimit = false;
    /** the drive has tripped: it holds still and takes no command until it is reset */
    faulted = false;
    private cmd: Command = { type: "idle" };

    constructor(readonly spec: AxisSpec, start: number) {
        this.motor = start;
        this.load = start - spec.backlashDeg / 2;
    }

    /** take over another axis's position (motor and load), at rest */
    adopt(other: Axis) {
        this.motor = other.motor; this.load = other.load; this.velocity = 0; this.cmd = { type: "idle" };
    }

    /** what the controller reads */
    get encoder(): number { return Math.round(this.motor / this.spec.encoderDeg) * this.spec.encoderDeg; }
    get moving(): boolean { return this.cmd.type !== "idle" || this.velocity !== 0; }

    jog(dir: 1 | -1, speed: Speed) {
        const c = this.cmd;
        if (c.type === "jog" && c.dir === dir) { c.speed = speed; c.release = false; return; }
        this.cmd = { type: "jog", dir, speed, elapsed: 0, release: false };
    }
    /** drive to an encoder reading */
    moveTo(target: number, speed: Speed = "fast") {
        this.cmd = { type: "target", target: clamp(target, this.spec.minDeg, this.spec.maxDeg), speed };
    }
    /** end a jog (after the minimum pulse) or abandon a move; the motor decelerates and so coasts a little */
    stop() {
        if (this.cmd.type === "jog") this.cmd.release = true;
        else this.cmd = { type: "idle" };
    }

    step(dt: number) {
        for (let left = dt; left > 1e-12; left -= SUBSTEP) this.substep(Math.min(SUBSTEP, left));
    }

    private substep(h: number) {
        if (this.faulted) { this.velocity = 0; this.cmd = { type: "idle" }; return; }
        const s = this.spec, c = this.cmd;
        let want = 0;
        if (c.type === "jog") {
            c.elapsed += h;
            if (c.release && c.elapsed >= s.minPulseS) this.cmd = { type: "idle" };
            else want = c.dir * (c.speed === "fast" ? s.fastDegS : s.slowDegS);
        } else if (c.type === "target") {
            const err = c.target - this.motor, v = c.speed === "fast" ? s.fastDegS : s.slowDegS;
            // fastest speed from which the axis can still stop on the target, allowing for the time step
            const ah = s.accelDegS2 * h, brake = Math.sqrt(ah * ah + 2 * s.accelDegS2 * Math.abs(err)) - ah;
            want = Math.sign(err) * Math.min(v, brake, Math.abs(err) / h);
        }
        const dv = s.accelDegS2 * h, previous = this.velocity, from = this.motor;
        this.velocity += clamp(want - this.velocity, -dv, dv);
        this.motor += this.velocity * h;
        if (c.type === "target" && Math.abs(c.target - this.motor) < s.encoderDeg / 4 && Math.abs(previous) <= dv) {
            this.motor = c.target; this.velocity = 0; this.cmd = { type: "idle" };
        }
        this.atLimit = false;
        if (this.motor <= s.minDeg || this.motor >= s.maxDeg) {
            const into = this.motor <= s.minDeg ? this.velocity < 0 : this.velocity > 0;
            this.motor = clamp(this.motor, s.minDeg, s.maxDeg);
            this.atLimit = true;
            if (into) { this.velocity = 0; if (this.cmd.type === "jog") this.cmd = { type: "idle" }; }
        }
        // play operator: the load only moves once the gears are in contact, and not at all while the motor is still
        if (this.motor !== from) this.load = clamp(this.load, this.motor - s.backlashDeg / 2, this.motor + s.backlashDeg / 2);
    }
}
