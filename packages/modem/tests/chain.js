// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import * as block from "@rsl/block";
import * as modem from "@rsl/modem";

/** a complete transmit and receive chain on one shared frame format */
export function chain(opts = {}) {
    const L = new modem.LinkFormat(opts.link);
    const g = new block.Graph();
    const b = {
        src: new modem.BitSource(opts.source),
        scr: new modem.Scrambler(L, opts.scrambler), enc: new modem.Encoder(L), il: new modem.Interleaver(L),
        frm: new modem.Framer(L), map: new modem.SymbolMapper(L, opts.mapper), shp: new modem.PulseShaper(opts.shaper),
        ch: new modem.Impairments({ noise: false, ...opts.channel }),
        agc: new modem.RxAgc(), mf: new modem.MatchedFilter(opts.filter), tim: new modem.TimingRecovery(opts.timing),
        fa: new modem.FrequencyAcquisition(L, opts.acq), car: new modem.CarrierRecovery(L, opts.carrier),
        fs: new modem.FrameSync(L, opts.frameSync), dem: new modem.Demapper(L, {}, opts.mapper?.differential),
        dil: new modem.Deinterleaver(L), dec: new modem.Decoder(L), dsc: new modem.Descrambler(L, opts.scrambler),
        ber: new modem.BerMeter({ blockBits: L.infoBits }),
    };
    const ids = Object.keys(b);
    g.add("src", b.src);
    for (let i = 1; i < ids.length - 1; i++) g.add(ids[i], b[ids[i]], [ids[i - 1]]);
    g.add("ber", b.ber, ["src", "dsc"]);
    return { g, L, b };
}
