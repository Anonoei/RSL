// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import * as block from "@rsl/block";
import * as rf from "@rsl/rf";
import * as satellite from "@rsl/satellite";

const near = (a, b, tol) => Math.abs(a - b) <= tol;

describe("rsl.satellite end-to-end bent-pipe link", () => {
    // Uplink 14.25 GHz -> satellite translates by 2.3 GHz -> downlink 11.95 GHz -> station LNB -> IF 1.2 GHz
    const Rs = 1e6, sps = 8, Fs = Rs * sps;
    const upLook = satellite.geoLook(40, -100, -90), dnLook = satellite.geoLook(35, -105, -90);
    const cfg = {
        hpaGain: 40, txDia: 3, satRxDia: 0.6, satTxDia: 0.6, rxDia: 1.2, gasUp: 0.3, gasDn: 0.2,
        satRxT: 290, stationT: 40, imuxLoss: 1, lna: { gain: 30, nf: 1.5 }, ttfNf: 8, twta: { gain: 90, nf: 5 }, omuxLoss: 1,
        stLna: { gain: 40, nf: 1 }, stConv: { gain: 0, nf: 12 }, pIn: 0,
    };
    const build = (signalDbm, rainDb = 0, satMode = {}) => {
        const g = new block.Graph();
        g.add("tx", new block.ModSource({ modulation: "qpsk", symbolRate: Rs, sps, fc: 14.25e9, powerDbm: signalDbm, seed: 3 }));
        g.add("hpa", new rf.Amplifier({ gainDb: cfg.hpaGain, nfDb: 0 }), ["tx"]);
        g.add("txant", new rf.Antenna({ role: "tx", diameterM: cfg.txDia, tiltDeg: 0 }), ["hpa"]);
        g.add("up", new rf.FreeSpacePath({ distanceM: upLook.rangeM }), ["txant"]);
        g.add("atmUp", new rf.Atmosphere({ gasDb: cfg.gasUp, mediumTempK: 275 }), ["up"]);
        const ids = satellite.addTransponder(g, "sat", "atmUp", {
            translationHz: 2.3e9, uplinkCenterHz: 14.25e9, channelBandwidthHz: 36e6,
            rxAntenna: { diameterM: cfg.satRxDia, antennaTempK: cfg.satRxT }, txAntenna: { diameterM: cfg.satTxDia, tiltDeg: 90 },
            imux: { insertionLossDb: cfg.imuxLoss }, omux: { insertionLossDb: cfg.omuxLoss },
            lna: { model: "linear", gainDb: cfg.lna.gain, nfDb: cfg.lna.nf }, twta: { model: "linear", gainDb: cfg.twta.gain, nfDb: cfg.twta.nf },
            lo: { nfDb: cfg.ttfNf }, ...satMode,
        });
        g.add("dn", new rf.FreeSpacePath({ distanceM: dnLook.rangeM }), [ids.txant]);
        g.add("atmDn", new rf.Atmosphere({ gasDb: cfg.gasDn, rainDb, mediumTempK: 275 }), ["dn"]);
        g.add("rxant", new rf.Antenna({ role: "rx", diameterM: cfg.rxDia, tiltDeg: 90, antennaTempK: cfg.stationT }), ["atmDn"]);
        g.add("slna", new rf.Amplifier({ gainDb: cfg.stLna.gain, nfDb: cfg.stLna.nf }), ["rxant"]);
        g.add("lnb", new rf.Converter({ direction: "down", loHz: 10.75e9, gainDb: cfg.stConv.gain, nfDb: cfg.stConv.nf, phaseNoise: false }), ["slna"]);
        return [g, ids];
    };
    const measure = (g, id, n = 1 << 17) => { const p = g.probe(id, 1 << 18); g.run(n, 8192); return p; };

    const analytic = (rainDb = 0) => {
        const fUp = 14.25e9, fDn = 11.95e9;
        const gTxUp = new rf.Antenna({ role: "tx", diameterM: cfg.txDia }).gainDbi(fUp);
        const gRxSat = new rf.Antenna({ role: "rx", diameterM: cfg.satRxDia }).gainDbi(fUp);
        const gTxSat = new rf.Antenna({ role: "tx", diameterM: cfg.satTxDia }).gainDbi(fDn);
        const gRxSt = new rf.Antenna({ role: "rx", diameterM: cfg.rxDia }).gainDbi(fDn);
        const cSatTerm = cfg.pIn + cfg.hpaGain + gTxUp - rf.fspl(upLook.rangeM, fUp) - cfg.gasUp + gRxSat;          // dBm at the satellite antenna terminals
        const tSat = rf.systemTemp(cfg.satRxT, [
            { kind: "loss", lossDb: cfg.imuxLoss, physTempK: 290 }, { kind: "amp", gainDb: cfg.lna.gain, nfDb: cfg.lna.nf },
            { kind: "amp", gainDb: 0, nfDb: cfg.ttfNf }, { kind: "amp", gainDb: cfg.twta.gain, nfDb: cfg.twta.nf },
            { kind: "loss", lossDb: cfg.omuxLoss, physTempK: 290 },
        ]);
        const k = 10 * Math.log10(rf.K_B) + 30;                                                                      // dBm/Hz/K
        const cnUp = cSatTerm - (k + 10 * Math.log10(tSat) + 10 * Math.log10(Rs));
        const pSatOut = cSatTerm - cfg.imuxLoss + cfg.lna.gain + cfg.twta.gain - cfg.omuxLoss;                       // dBm out of the OMUX
        const absorb = cfg.gasDn + rainDb;
        const cStTerm = pSatOut + gTxSat - rf.fspl(dnLook.rangeM, fDn) - absorb + gRxSt;
        const sky = 275 * (1 - 10 ** (-absorb / 10));                                                                // absorption noise appears as antenna temperature
        const tSt = rf.systemTemp(cfg.stationT + sky, [
            { kind: "amp", gainDb: cfg.stLna.gain, nfDb: cfg.stLna.nf }, { kind: "amp", gainDb: cfg.stConv.gain, nfDb: cfg.stConv.nf },
        ]);
        const cnDn = cStTerm - (k + 10 * Math.log10(tSt) + 10 * Math.log10(Rs));
        return { cnUp, cnDn, cnTot: rf.combineCn(cnUp, cnDn), pSatOut };
    };
    const simulatedCn = (rainDb = 0, satMode = {}) => {
        const [gs] = build(cfg.pIn, rainDb, satMode), ps = measure(gs, "lnb");
        const [gn] = build(-300, rainDb, satMode), pn = measure(gn, "lnb");
        const total = ps.power().watts, noise = pn.power().watts;
        // the tracked noise temperature (updated by every block) must describe the noise that was actually simulated
        const tracked = pn.meta.noiseTemp * rf.K_B * Fs, measured = noise;
        assert.ok(near(10 * Math.log10(tracked / measured), 0, 0.15), `tracked noise ${10 * Math.log10(tracked / measured)} dB off the simulated noise`);
        return { cn: 10 * Math.log10((total - noise) / (noise * Rs / Fs)), meta: ps.meta };
    };

    it('should match the analytic link budget (C/N up, down and total) within 0.5 dB', () => {
        const sim = simulatedCn(), a = analytic();
        assert.ok(near(sim.meta.fc, 1.2e9, 1), `IF at ${sim.meta.fc}`);
        console.log(`  C/N up ${a.cnUp.toFixed(2)}  down ${a.cnDn.toFixed(2)}  total ${a.cnTot.toFixed(2)} dB; simulated ${sim.cn.toFixed(2)} dB`);
        assert.ok(near(sim.cn, a.cnTot, 0.5), `simulated ${sim.cn} vs analytic ${a.cnTot}`);
    });
    it('should degrade with a downlink rain fade the way the budget predicts (loss plus sky noise)', () => {
        const clear = simulatedCn(0).cn, wet = simulatedCn(4).cn;
        assert.ok(near(wet, analytic(4).cnTot, 0.5), `${wet} vs ${analytic(4).cnTot}`);
        assert.ok(clear - wet > 3, `rain fade should cost more than the 4 dB of loss on the downlink alone... ${clear - wet}`);
    });
    it('should drive the satellite TWTA to its set operating point with an ALC (nonlinear transponder)', () => {
        const mode = { alcTargetDbm: -6, twta: { model: "saleh", satInDbm: 0, psatDbm: 40, nfDb: 5 } };
        const [g, ids] = build(cfg.pIn, 0, mode);
        const p = g.probe(ids.twta, 1 << 17); g.run(1 << 17, 8192);
        const twta = g.block(ids.twta), want = twta.curve()(Math.sqrt(10 ** ((-6 - 30) / 10)))[0] ** 2;
        assert.ok(near(p.power(8192).dbm, 10 * Math.log10(want) + 30, 0.7), `${p.power(8192).dbm} vs ${10 * Math.log10(want) + 30}`);
        assert.ok(p.power(8192).dbm < 40.01 && p.power(8192).dbm > 30, "TWTA output below saturation");
    });
});

