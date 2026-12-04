// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as block from "@rsl/block";
import * as sat from "../dist/rsl.satellite.esm.js";

const power = (f) => { let p = 0; for (const v of f.data.data) p += v * v; return 2 * p / f.data.data.length; };
const dbm = (w) => 10 * Math.log10(w) + 30;
const tone = (offsetHz, powerDbm) => ({ kind: "tone", offsetHz, widthHz: 1, powerDbm });
const quiet = { count: 0, noiseDb: -80 };
const run = (t, up) => t.process(up ? [up] : [], 8192)[0];

describe("TransponderBlock", () => {
    it('should show only its noise pedestal, across the channel, with no signals on it', () => {
        const band = new sat.TransponderBlock({ count: 0 }).psd([], 1024)[0], at = (hz) => band.signal[512 + Math.round(hz / 40e6 * 1024)] + band.noise[512 + Math.round(hz / 40e6 * 1024)] + band.distortion[512 + Math.round(hz / 40e6 * 1024)];
        assert.ok(at(0) > 10 * at(19.8e6), `${at(0)} ${at(19.8e6)}`);
        assert.ok(dbm(power(run(new sat.TransponderBlock({ count: 0 })))) < 40);
    });
    it('should put its signals out on the downlink, below saturation', () => {
        const t = new sat.TransponderBlock(), out = run(t);
        assert.equal(out.meta.fc, 11.8e9);
        assert.ok(dbm(power(out)) < 50 && dbm(power(out)) > 35, `${dbm(power(out))}`);
    });
    it('should relay an uplink, and compress it when other signals drive the tube', () => {
        const up = () => new block.Band({ Fs: 40e6, fc: 14.1e9, count: 0 }, [tone(5e6, -20)]).process([], 8192);
        const level = (list) => {
            const t = new sat.TransponderBlock(quiet, list), band = t.psd([up().map(f => new block.Band({ Fs: 40e6, fc: 14.1e9, count: 0 }, [tone(5e6, -20)]).psd([], 1024)[0])], 1024)[0];
            assert.equal(band.meta.fc, 11.8e9);
            return dbm(block.psdPower(band));
        };
        const alone = dbm(power(run(new sat.TransponderBlock(quiet), up())));
        assert.ok(alone > 30 && alone < 40, `${alone}`);
        assert.ok(Math.abs(level([]) - alone) < 1.5, `${level([])} against ${alone}`);
        assert.ok(level([tone(-8e6, 0)]) > alone);
    });
    it('should refuse an uplink at another rate or frequency', () => {
        const from = (p) => new block.Band({ Fs: 40e6, fc: 14.1e9, count: 1, ...p }).process([], 256);
        assert.throws(() => run(new sat.TransponderBlock(), from({ Fs: 1e6 })), /sampled/);
        assert.throws(() => run(new sat.TransponderBlock(), from({ fc: 1e9 })), /has to be at/);
    });
});
