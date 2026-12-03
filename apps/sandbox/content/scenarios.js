// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// The sandbox's scenarios: a graph, the task that goes with it, and what a student may change.
rsl.content.add({
  "scenarios": [
    {
      "id": "link",
      "doc": {
        "version": 1,
        "title": "Bent-pipe satellite link",
        "shared": {"link":{}},
        "groups": [
          {"id":"tx","label":"Transmit"},
          {"id":"uplink","label":"Uplink path"},
          {"id":"sat","label":"Satellite transponder"},
          {"id":"downlink","label":"Downlink path"},
          {"id":"rx","label":"Receive"}
        ],
        "nodes": [
          {
            "id": "tx",
            "type": "ModSource",
            "params": {"modulation":"qpsk","symbolRate":1000000,"sps":8,"spanSymbols":16,"fc":1200000000,"powerDbm":-2,"seed":3},
            "group": "tx",
            "label": "Modulator"
          },
          {"id":"buc","type":"Converter","params":{"direction":"up","loHz":13050000000,"gainDb":0,"nfDb":10,"phaseNoise":false},"group":"tx","label":"Up-converter"},
          {"id":"hpa","type":"Amplifier","params":{"model":"rapp","gainDb":40,"psatDbm":46,"smoothness":2,"nfDb":0},"group":"tx","label":"Ground HPA"},
          {"id":"txant","type":"Antenna","params":{"role":"tx","diameterM":3,"tiltDeg":0},"group":"tx","label":"Ground dish"},
          {"id":"up","type":"FreeSpacePath","params":{"distanceM":37577388.2054},"group":"uplink","label":"Free space"},
          {"id":"atmUp","type":"Atmosphere","params":{"gasDb":0.3},"group":"uplink","label":"Atmosphere"},
          {"id":"satrx","type":"Antenna","params":{"role":"rx","diameterM":0.3,"antennaTempK":290},"group":"sat","label":"Receive dish"},
          {"id":"rxfilt","type":"BandFilter","params":{"centerHz":14250000000,"bandwidthHz":500000000,"insertionLossDb":1,"order":4,"physTempK":290},"group":"sat","label":"Receive band filter"},
          {"id":"lna","type":"Amplifier","params":{"model":"cubic","gainDb":30,"nfDb":1.5,"p1dbDbm":20},"group":"sat","label":"LNA"},
          {
            "id": "ttf",
            "type": "Converter",
            "params": {"direction":"down","loHz":2300000000,"nfDb":8,"gainDb":0,"phaseNoise":false},
            "group": "sat",
            "label": "Translation (14.25 to 11.95 GHz)"
          },
          {"id":"imux","type":"BandFilter","params":{"centerHz":11950000000,"bandwidthHz":39600000,"insertionLossDb":1,"order":4,"physTempK":290},"group":"sat","label":"Input multiplexer (IMUX)"},
          {"id":"alc","type":"Agc","params":{"targetDbm":-9,"rate":0.002},"group":"sat","label":"ALC"},
          {"id":"twta","type":"Amplifier","params":{"model":"saleh","gainDb":40,"satInDbm":0,"psatDbm":50,"nfDb":5},"group":"sat","label":"TWTA"},
          {
            "id": "omux",
            "type": "BandFilter",
            "params": {"centerHz":11950000000,"bandwidthHz":39600000,"insertionLossDb":1,"order":4,"physTempK":290},
            "group": "sat",
            "label": "Output filter (OMUX)"
          },
          {"id":"sattx","type":"Antenna","params":{"role":"tx","diameterM":0.35,"tiltDeg":90},"group":"sat","label":"Transmit dish"},
          {"id":"dn","type":"FreeSpacePath","params":{"distanceM":37314402.9126},"group":"downlink","label":"Free space"},
          {"id":"atmDn","type":"Atmosphere","params":{"gasDb":0.2},"group":"downlink","label":"Atmosphere"},
          {"id":"rxant","type":"Antenna","params":{"role":"rx","diameterM":1.2,"tiltDeg":90,"antennaTempK":40},"group":"rx","label":"Ground dish"},
          {"id":"lnb","type":"Lnb","params":{"loHz":10750000000,"gainDb":55,"nfDb":1,"phaseNoise":false},"group":"rx","label":"LNB"},
          {"id":"cable","type":"Cable","params":{"type":"LMR-400","lengthFt":100},"group":"rx","label":"IF cable"},
          {"id":"mf","type":"FIRBlock","params":{},"group":"rx","extra":{"shape":"rrc","beta":0.35,"span":16,"sps":8},"label":"Matched filter"}
        ],
        "edges": [
          {"from":"tx","to":"buc","port":0},{"from":"buc","to":"hpa","port":0},
          {"from":"hpa","to":"txant","port":0},
          {"from":"txant","to":"up","port":0},
          {"from":"up","to":"atmUp","port":0},
          {"from":"atmUp","to":"satrx","port":0},
          {"from":"satrx","to":"rxfilt","port":0},
          {"from":"rxfilt","to":"lna","port":0},
          {"from":"lna","to":"ttf","port":0},
          {"from":"ttf","to":"imux","port":0},
          {"from":"imux","to":"alc","port":0},
          {"from":"alc","to":"twta","port":0},
          {"from":"twta","to":"omux","port":0},
          {"from":"omux","to":"sattx","port":0},
          {"from":"sattx","to":"dn","port":0},
          {"from":"dn","to":"atmDn","port":0},
          {"from":"atmDn","to":"rxant","port":0},
          {"from":"rxant","to":"lnb","port":0},
          {"from":"lnb","to":"cable","port":0},
          {"from":"cable","to":"mf","port":0}
        ]
      },
      "lesson": {
        "title": "Satellite link (bent pipe)",
        "task": "Follow one carrier from the ground transmitter, up through the satellite and down to the receiver. Then change the drive of the ground amplifier and see where the link first suffers.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. The chain is: modulator, power amplifier, dish, uplink, transponder, downlink and receiver.",
        "hints": [
          "Click the satellite's TWTA: its input and output show the compression.",
          "Raise the ground amplifier's gain and watch the matched filter's constellation.",
          "To add rain on the uplink, set the rain attenuation of the atmosphere block."
        ]
      },
      "policy": {"structure":"params","palette":null,"lock":[],"hide":[],"show":[],"highlight":["twta"],"level":"basic"}
    },
    {
      "id": "transmit",
      "doc": {
        "version": 1,
        "title": "Transmit path",
        "shared": {"link":{}},
        "groups": [{"id":"tx","label":"Transmit"}],
        "nodes": [
          {
            "id": "tx",
            "type": "ModSource",
            "params": {"modulation":"qpsk","symbolRate":1000000,"sps":8,"spanSymbols":16,"fc":1200000000,"powerDbm":-2,"seed":3},
            "group": "tx",
            "label": "Modulator"
          },
          {"id":"buc","type":"Converter","params":{"direction":"up","loHz":13050000000,"gainDb":0,"nfDb":10,"phaseNoise":false},"group":"tx","label":"Up-converter"},
          {"id":"hpa","type":"Amplifier","params":{"model":"rapp","gainDb":40,"psatDbm":46,"smoothness":2,"nfDb":0},"group":"tx","label":"Ground HPA"},
          {"id":"txant","type":"Antenna","params":{"role":"tx","diameterM":3,"tiltDeg":0},"group":"tx","label":"Ground dish"}
        ],
        "edges": [{"from":"tx","to":"buc","port":0},{"from":"buc","to":"hpa","port":0},{"from":"hpa","to":"txant","port":0}]
      },
      "lesson": {
        "title": "The transmit path",
        "task": "Find the transmitter's output power at the dish, and raise the amplifier's drive until the spectrum shows regrowth beside the carrier.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. A power amplifier driven near saturation compresses the signal, and compression spreads the spectrum.",
        "hints": [
          "Compare the spectrum into and out of the amplifier.",
          "Raise the amplifier's gain, or the modulator's power, to drive it harder.",
          "The peak-to-average ratio falls as the amplifier compresses."
        ],
        "goal": {"conditions":[{"kind":"metric","node":"hpa","metric":"paprDb","op":"<","value":2.5}],"holdS":0.003}
      },
      "policy": {"structure":"params","palette":null,"lock":[],"hide":[],"show":[],"highlight":["hpa"],"level":"basic"}
    },
    {
      "id": "uplink",
      "doc": {
        "version": 1,
        "title": "Satellite uplink",
        "shared": {"link":{}},
        "groups": [{"id":"tx","label":"Transmit"},{"id":"uplink","label":"Uplink path"},{"id":"sat","label":"Satellite transponder"}],
        "nodes": [
          {
            "id": "tx",
            "type": "ModSource",
            "params": {"modulation":"qpsk","symbolRate":1000000,"sps":8,"spanSymbols":16,"fc":1200000000,"powerDbm":-2,"seed":3},
            "group": "tx",
            "label": "Modulator"
          },
          {"id":"buc","type":"Converter","params":{"direction":"up","loHz":13050000000,"gainDb":0,"nfDb":10,"phaseNoise":false},"group":"tx","label":"Up-converter"},
          {"id":"hpa","type":"Amplifier","params":{"model":"rapp","gainDb":40,"psatDbm":46,"smoothness":2,"nfDb":0},"group":"tx","label":"Ground HPA"},
          {"id":"txant","type":"Antenna","params":{"role":"tx","diameterM":3,"tiltDeg":0},"group":"tx","label":"Ground dish"},
          {"id":"up","type":"FreeSpacePath","params":{"distanceM":37577388.2054},"group":"uplink","label":"Free space"},
          {"id":"atmUp","type":"Atmosphere","params":{"gasDb":0.3},"group":"uplink","label":"Atmosphere"},
          {"id":"satrx","type":"Antenna","params":{"role":"rx","diameterM":0.3,"antennaTempK":290},"group":"sat","label":"Receive dish"},
          {"id":"rxfilt","type":"BandFilter","params":{"centerHz":14250000000,"bandwidthHz":500000000,"insertionLossDb":1,"order":4,"physTempK":290},"group":"sat","label":"Receive band filter"},
          {"id":"lna","type":"Amplifier","params":{"model":"cubic","gainDb":30,"nfDb":1.5,"p1dbDbm":20},"group":"sat","label":"LNA"},
          {
            "id": "ttf",
            "type": "Converter",
            "params": {"direction":"down","loHz":2300000000,"nfDb":8,"gainDb":0,"phaseNoise":false},
            "group": "sat",
            "label": "Translation (14.25 to 11.95 GHz)"
          },
          {"id":"imux","type":"BandFilter","params":{"centerHz":11950000000,"bandwidthHz":39600000,"insertionLossDb":1,"order":4,"physTempK":290},"group":"sat","label":"Input multiplexer (IMUX)"},
          {"id":"alc","type":"Agc","params":{"targetDbm":-9,"rate":0.002},"group":"sat","label":"ALC"},
          {"id":"twta","type":"Amplifier","params":{"model":"saleh","gainDb":40,"satInDbm":0,"psatDbm":50,"nfDb":5},"group":"sat","label":"TWTA"},
          {
            "id": "omux",
            "type": "BandFilter",
            "params": {"centerHz":11950000000,"bandwidthHz":39600000,"insertionLossDb":1,"order":4,"physTempK":290},
            "group": "sat",
            "label": "Output filter (OMUX)"
          },
          {"id":"sattx","type":"Antenna","params":{"role":"tx","diameterM":0.35,"tiltDeg":90},"group":"sat","label":"Transmit dish"}
        ],
        "edges": [
          {"from":"tx","to":"buc","port":0},{"from":"buc","to":"hpa","port":0},
          {"from":"hpa","to":"txant","port":0},
          {"from":"txant","to":"up","port":0},
          {"from":"up","to":"atmUp","port":0},
          {"from":"atmUp","to":"satrx","port":0},
          {"from":"satrx","to":"rxfilt","port":0},
          {"from":"rxfilt","to":"lna","port":0},
          {"from":"lna","to":"ttf","port":0},
          {"from":"ttf","to":"imux","port":0},
          {"from":"imux","to":"alc","port":0},
          {"from":"alc","to":"twta","port":0},
          {"from":"twta","to":"omux","port":0},
          {"from":"omux","to":"sattx","port":0}
        ]
      },
      "lesson": {
        "title": "The satellite uplink",
        "task": "Follow the carrier from the ground dish to the satellite's transmit dish. Where does it lose the most power, and where does the transponder add its noise?",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. The path loss to the satellite is about 207 dB. The dishes at both ends and the satellite's amplifiers make up for it.",
        "hints": [
          "Compare the power at the ground dish with the power at the satellite's receive dish.",
          "Compare the noise floor before and after the satellite's LNA.",
          "The translation block moves the signal from 14.25 to 11.95 GHz. Watch the frequency axis."
        ]
      },
      "policy": {"structure":"params","palette":null,"lock":[],"hide":[],"show":[],"highlight":["up","lna","twta"],"level":"basic"}
    },
    {
      "id": "receive",
      "doc": {
        "version": 1,
        "title": "Receive path",
        "shared": {"link":{}},
        "groups": [{"id":"in","label":"Signal arriving"},{"id":"rx","label":"Receive"}],
        "nodes": [
          {
            "id": "src",
            "type": "ModSource",
            "params": {"modulation":"qpsk","symbolRate":1000000,"sps":8,"spanSymbols":16,"fc":11950000000,"powerDbm":-100,"seed":3},
            "group": "in",
            "label": "Signal at the dish"
          },
          {"id":"rxant","type":"Antenna","params":{"role":"rx","diameterM":1.2,"tiltDeg":90,"antennaTempK":40},"group":"rx","label":"Ground dish"},
          {"id":"lnb","type":"Lnb","params":{"loHz":10750000000,"gainDb":55,"nfDb":1,"phaseNoise":false},"group":"rx","label":"LNB"},
          {"id":"cable","type":"Cable","params":{"type":"LMR-400","lengthFt":100},"group":"rx","label":"IF cable"},
          {"id":"mf","type":"FIRBlock","params":{},"group":"rx","extra":{"shape":"rrc","beta":0.35,"span":16,"sps":8},"label":"Matched filter"}
        ],
        "edges": [
          {"from":"src","to":"rxant","port":0},
          {"from":"rxant","to":"lnb","port":0},
          {"from":"lnb","to":"cable","port":0},
          {"from":"cable","to":"mf","port":0}
        ]
      },
      "lesson": {
        "title": "The receive path",
        "task": "A weak satellite signal arrives at the dish. Follow it through the dish, the LNB and the cable. Note where the noise is added.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. The first amplifier sets most of the noise of the whole chain (the Friis formula).",
        "hints": [
          "Compare the noise floor before and after the LNB.",
          "Raise the LNB's noise figure and watch the matched filter's output.",
          "The LNB amplifies the signal and moves it down to L band, which the cable can carry."
        ]
      },
      "policy": {"structure":"params","palette":null,"lock":[],"hide":[],"show":[],"highlight":["lnb"],"level":"basic"}
    },
    {
      "id": "modem",
      "doc": {
        "version": 1,
        "title": "Modem link",
        "shared": {"link":{}},
        "groups": [{"id":"tx","label":"Transmit"},{"id":"channel","label":"Channel"},{"id":"rx","label":"Receive"}],
        "nodes": [
          {"id":"src","type":"BitSource","params":{"pattern":"random","bitRate":9653679.65368},"group":"tx","label":"Data"},
          {"id":"scr","type":"Scrambler","params":{"type":"additive dvb"},"group":"tx","label":"Scrambler"},
          {"id":"enc","type":"Encoder","params":{},"group":"tx","label":"FEC encoder"},
          {"id":"il","type":"Interleaver","params":{},"group":"tx","label":"Interleaver"},
          {"id":"frm","type":"Framer","params":{},"group":"tx","label":"Framer"},
          {"id":"pace","type":"Pacer","params":{},"group":"tx","label":"Pacer"},
          {"id":"map","type":"SymbolMapper","params":{},"group":"tx","label":"Symbol mapper"},
          {"id":"shp","type":"PulseShaper","params":{"sps":8,"powerDbm":30,"fc":70000000},"group":"tx","label":"Pulse shaper"},
          {
            "id": "pa",
            "type": "Amplifier",
            "params": {"model":"linear","gainDb":0,"nfDb":0,"smoothness":2,"satInDbm":36,"psatDbm":36},
            "group": "tx",
            "label": "Power amplifier"
          },
          {
            "id": "filt",
            "type": "BandFilter",
            "params": {"centerHz":70000000,"bandwidthHz":60000000,"insertionLossDb":0,"taps":127},
            "group": "channel",
            "label": "Channel filter"
          },
          {"id":"chan","type":"Impairments","params":{"esn0Db":12,"noiseRef":"level","refDbm":36},"group":"channel","label":"Channel"},
          {"id":"agc","type":"RxAgc","params":{},"group":"rx","label":"AGC"},
          {"id":"mf","type":"MatchedFilter","params":{},"group":"rx","label":"Matched filter"},
          {"id":"tim","type":"TimingRecovery","params":{},"group":"rx","label":"Timing recovery"},
          {"id":"eq","type":"Equalizer","params":{"enabled":false},"group":"rx","label":"Equalizer"},
          {"id":"fa","type":"FrequencyAcquisition","params":{},"group":"rx","label":"Frequency acquisition"},
          {"id":"car","type":"CarrierRecovery","params":{},"group":"rx","label":"Carrier recovery"},
          {"id":"fs","type":"FrameSync","params":{},"group":"rx","label":"Frame sync"},
          {"id":"dem","type":"Demapper","params":{},"group":"rx","extra":{"differential":false},"label":"Demapper"},
          {"id":"dil","type":"Deinterleaver","params":{},"group":"rx","label":"De-interleaver"},
          {"id":"dec","type":"Decoder","params":{},"group":"rx","label":"FEC decoder"},
          {"id":"dsc","type":"Descrambler","params":{"type":"additive dvb"},"group":"rx","label":"Descrambler"},
          {"id":"ber","type":"BerMeter","params":{"blockBits":1784},"label":"Bit errors"}
        ],
        "edges": [
          {"from":"src","to":"scr","port":0},
          {"from":"scr","to":"enc","port":0},
          {"from":"enc","to":"il","port":0},
          {"from":"il","to":"frm","port":0},
          {"from":"src","to":"pace","port":0},
          {"from":"frm","to":"pace","port":1},
          {"from":"pace","to":"map","port":0},
          {"from":"map","to":"shp","port":0},
          {"from":"shp","to":"pa","port":0},
          {"from":"pa","to":"filt","port":0},
          {"from":"filt","to":"chan","port":0},
          {"from":"chan","to":"agc","port":0},
          {"from":"agc","to":"mf","port":0},
          {"from":"mf","to":"tim","port":0},
          {"from":"tim","to":"eq","port":0},
          {"from":"eq","to":"fa","port":0},
          {"from":"fa","to":"car","port":0},
          {"from":"car","to":"fs","port":0},
          {"from":"fs","to":"dem","port":0},
          {"from":"dem","to":"dil","port":0},
          {"from":"dil","to":"dec","port":0},
          {"from":"dec","to":"dsc","port":0},
          {"from":"src","to":"ber","port":0},
          {"from":"dsc","to":"ber","port":1}
        ],
        "io": {"inputs":["src"],"outputs":["dsc","ber"]},
        "run": {"chunk":2896,"warm":14,"capacity":32768}
      },
      "lesson": {
        "title": "Modem link",
        "task": "The channel is noisy and every frame has errors. Es/N0 is 12 dB with the amplifier at saturation, and the amplifier runs 6 dB below that. Use the link's forward error correction to get the bit errors at the receiver to 0, without changing the channel.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. All modem blocks share the link settings, such as modulation, code and frame size, so choosing a code changes both the encoder and the decoder.",
        "hints": [
          "Click the error meter and watch the bit error ratio and the bad frames.",
          "Choose a code in the link settings, found under any modem block.",
          "Compare the codes. Some repair scattered errors but not long runs of them."
        ],
        "goal": {
          "conditions": [
            {"kind":"errorRate","node":"ber","max":0},
            {"kind":"sync","node":"fs"},
            {"kind":"source","node":"ber","port":0,"from":"src"},
            {"kind":"source","node":"ber","port":1,"from":"dsc"},
            {"kind":"path","from":"src","to":"dsc","through":["chan","filt"]},
            {"kind":"setting","target":"shp.powerDbm","in":[30]},
            {"kind":"setting","target":"pa.gainDb","in":[0]}
          ],
          "holdS": 0.001,
          "minBits": 400000
        }
      },
      "policy": {"structure":"params","palette":null,"lock":["chan","shp.powerDbm","pa.gainDb"],"hide":[],"show":[],"highlight":["enc","dec","ber"],"level":"basic"}
    },
    {
      "id": "dvbs2",
      "doc": {
        "version": 1,
        "title": "DVB-S2 code rates",
        "shared": {"link":{"code":"dvbs2 short 1/4"}},
        "groups": [{"id":"tx","label":"Transmit"},{"id":"channel","label":"Channel"},{"id":"rx","label":"Receive"}],
        "nodes": [
          {"id":"src","type":"BitSource","params":{"pattern":"random","bitRate":9653679.65368},"group":"tx","label":"Data"},
          {"id":"scr","type":"Scrambler","params":{"type":"additive dvb"},"group":"tx","label":"Scrambler"},
          {"id":"enc","type":"Encoder","params":{},"group":"tx","label":"FEC encoder"},
          {"id":"il","type":"Interleaver","params":{},"group":"tx","label":"Interleaver"},
          {"id":"frm","type":"Framer","params":{},"group":"tx","label":"Framer"},
          {"id":"pace","type":"Pacer","params":{},"group":"tx","label":"Pacer"},
          {"id":"map","type":"SymbolMapper","params":{},"group":"tx","label":"Symbol mapper"},
          {"id":"shp","type":"PulseShaper","params":{"sps":8,"powerDbm":30,"fc":70000000},"group":"tx","label":"Pulse shaper"},
          {
            "id": "pa",
            "type": "Amplifier",
            "params": {"model":"linear","gainDb":0,"nfDb":0,"smoothness":2,"satInDbm":36,"psatDbm":36},
            "group": "tx",
            "label": "Power amplifier"
          },
          {
            "id": "filt",
            "type": "BandFilter",
            "params": {"centerHz":70000000,"bandwidthHz":60000000,"insertionLossDb":0,"taps":127},
            "group": "channel",
            "label": "Channel filter"
          },
          {"id":"chan","type":"Impairments","params":{"esn0Db":12,"noiseRef":"level","refDbm":36},"group":"channel","label":"Channel"},
          {"id":"agc","type":"RxAgc","params":{},"group":"rx","label":"AGC"},
          {"id":"mf","type":"MatchedFilter","params":{},"group":"rx","label":"Matched filter"},
          {"id":"tim","type":"TimingRecovery","params":{},"group":"rx","label":"Timing recovery"},
          {"id":"eq","type":"Equalizer","params":{"enabled":false},"group":"rx","label":"Equalizer"},
          {"id":"fa","type":"FrequencyAcquisition","params":{},"group":"rx","label":"Frequency acquisition"},
          {"id":"car","type":"CarrierRecovery","params":{},"group":"rx","label":"Carrier recovery"},
          {"id":"fs","type":"FrameSync","params":{},"group":"rx","label":"Frame sync"},
          {"id":"dem","type":"Demapper","params":{},"group":"rx","extra":{"differential":false},"label":"Demapper"},
          {"id":"dil","type":"Deinterleaver","params":{},"group":"rx","label":"De-interleaver"},
          {"id":"dec","type":"Decoder","params":{},"group":"rx","label":"FEC decoder"},
          {"id":"dsc","type":"Descrambler","params":{"type":"additive dvb"},"group":"rx","label":"Descrambler"},
          {"id":"ber","type":"BerMeter","params":{"blockBits":1784},"label":"Bit errors"}
        ],
        "edges": [
          {"from":"src","to":"scr","port":0},
          {"from":"scr","to":"enc","port":0},
          {"from":"enc","to":"il","port":0},
          {"from":"il","to":"frm","port":0},
          {"from":"src","to":"pace","port":0},
          {"from":"frm","to":"pace","port":1},
          {"from":"pace","to":"map","port":0},
          {"from":"map","to":"shp","port":0},
          {"from":"shp","to":"pa","port":0},
          {"from":"pa","to":"filt","port":0},
          {"from":"filt","to":"chan","port":0},
          {"from":"chan","to":"agc","port":0},
          {"from":"agc","to":"mf","port":0},
          {"from":"mf","to":"tim","port":0},
          {"from":"tim","to":"eq","port":0},
          {"from":"eq","to":"fa","port":0},
          {"from":"fa","to":"car","port":0},
          {"from":"car","to":"fs","port":0},
          {"from":"fs","to":"dem","port":0},
          {"from":"dem","to":"dil","port":0},
          {"from":"dil","to":"dec","port":0},
          {"from":"dec","to":"dsc","port":0},
          {"from":"src","to":"ber","port":0},
          {"from":"dsc","to":"ber","port":1}
        ],
        "io": {"inputs":["src"],"outputs":["dsc","ber"]},
        "run": {"chunk":2896,"warm":14,"capacity":32768}
      },
      "lesson": {
        "title": "DVB-S2 code rates",
        "task": "The link carries DVB-S2 short frames at the lowest code rate (1/4), which is safe but wastes most of the channel. Choose a code rate that carries at least three quarters of the channel bits as data, and still gives no bit errors at the receiver. The noise is fixed.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. DVB-S2 codes every frame twice. The inner LDPC code repairs most of the errors, using soft values passed between the bits and their parity checks. The outer BCH code repairs the few that remain. The rate is the share of data in the coded frame: a higher rate carries more but corrects less. Each rate has a signal-to-noise threshold. Just below it the decoder fails abruptly, which is why the error curve is called a waterfall.",
        "hints": [
          "Click the FEC decoder: the number of failed frames tells whether the code copes.",
          "Raise the rate step by step; at some rate the failed frames start.",
          "The link settings (under any modem block) hold the code; the rates run from 1/4 to 8/9."
        ],
        "goal": {
          "conditions": [
            {"kind":"errorRate","node":"ber","max":0},
            {"kind":"sync","node":"fs"},
            {"kind":"source","node":"ber","port":0,"from":"src"},
            {"kind":"source","node":"ber","port":1,"from":"dsc"},
            {"kind":"path","from":"src","to":"dsc","through":["chan","filt"]},
            {"kind":"setting","target":"shp.powerDbm","in":[30]},
            {"kind":"setting","target":"pa.gainDb","in":[0]},
            {"kind":"setting","target":"link.code","in":["dvbs2 short 3/4","dvbs2 short 4/5","dvbs2 short 5/6"]}
          ],
          "holdS": 0.001,
          "minBits": 400000
        }
      },
      "policy": {"structure":"params","palette":null,"lock":["chan","shp.powerDbm","pa.gainDb"],"hide":[],"show":[],"highlight":["dec","ber"],"level":"basic"}
    },
    {
      "id": "reference",
      "doc": {
        "version": 1,
        "title": "Station reference",
        "shared": {"link":{},"reference":{"source":"gpsdo","gpsAntenna":true}},
        "groups": [{"id":"tx","label":"Transmit"},{"id":"channel","label":"Channel"},{"id":"rx","label":"Receive"}],
        "nodes": [
          {"id":"src","type":"BitSource","params":{"pattern":"random","bitRate":9653679.65368},"group":"tx","label":"Data"},
          {"id":"scr","type":"Scrambler","params":{"type":"additive dvb"},"group":"tx","label":"Scrambler"},
          {"id":"enc","type":"Encoder","params":{},"group":"tx","label":"FEC encoder"},
          {"id":"il","type":"Interleaver","params":{},"group":"tx","label":"Interleaver"},
          {"id":"frm","type":"Framer","params":{},"group":"tx","label":"Framer"},
          {"id":"pace","type":"Pacer","params":{},"group":"tx","label":"Pacer"},
          {"id":"map","type":"SymbolMapper","params":{},"group":"tx","label":"Symbol mapper"},
          {"id":"shp","type":"PulseShaper","params":{"sps":8,"powerDbm":30,"fc":70000000},"group":"tx","label":"Pulse shaper"},
          {
            "id": "pa",
            "type": "Amplifier",
            "params": {"model":"linear","gainDb":0,"nfDb":0,"smoothness":2,"satInDbm":36,"psatDbm":36},
            "group": "tx",
            "label": "Power amplifier"
          },
          {"id":"mod","type":"ModulatorReference","params":{},"group":"tx","label":"Modulator"},
          {"id":"buc","type":"BucReference","params":{},"group":"tx","label":"Up-converter (BUC)"},
          {
            "id": "filt",
            "type": "BandFilter",
            "params": {"centerHz":70000000,"bandwidthHz":60000000,"insertionLossDb":0,"taps":127},
            "group": "channel",
            "label": "Channel filter"
          },
          {"id":"chan","type":"Impairments","params":{"esn0Db":26,"noiseRef":"level","refDbm":36},"group":"channel","label":"Channel"},
          {"id":"lnb","type":"LnbReference","params":{"reference":"unconnected"},"group":"rx","label":"LNB"},
          {"id":"demod","type":"DemodulatorReference","params":{},"group":"rx","label":"Demodulator"},
          {"id":"agc","type":"RxAgc","params":{},"group":"rx","label":"AGC"},
          {"id":"mf","type":"MatchedFilter","params":{},"group":"rx","label":"Matched filter"},
          {"id":"tim","type":"TimingRecovery","params":{},"group":"rx","label":"Timing recovery"},
          {"id":"eq","type":"Equalizer","params":{"enabled":false},"group":"rx","label":"Equalizer"},
          {"id":"fa","type":"FrequencyAcquisition","params":{"enabled":false},"group":"rx","label":"Frequency acquisition"},
          {"id":"car","type":"CarrierRecovery","params":{},"group":"rx","label":"Carrier recovery"},
          {"id":"fs","type":"FrameSync","params":{},"group":"rx","label":"Frame sync"},
          {"id":"dem","type":"Demapper","params":{},"group":"rx","extra":{"differential":false},"label":"Demapper"},
          {"id":"dil","type":"Deinterleaver","params":{},"group":"rx","label":"De-interleaver"},
          {"id":"dec","type":"Decoder","params":{},"group":"rx","label":"FEC decoder"},
          {"id":"dsc","type":"Descrambler","params":{"type":"additive dvb"},"group":"rx","label":"Descrambler"},
          {"id":"ber","type":"BerMeter","params":{"blockBits":1784},"label":"Bit errors"}
        ],
        "edges": [
          {"from":"src","to":"scr","port":0},
          {"from":"scr","to":"enc","port":0},
          {"from":"enc","to":"il","port":0},
          {"from":"il","to":"frm","port":0},
          {"from":"src","to":"pace","port":0},
          {"from":"frm","to":"pace","port":1},
          {"from":"pace","to":"map","port":0},
          {"from":"map","to":"shp","port":0},
          {"from":"shp","to":"mod","port":0},
          {"from":"mod","to":"buc","port":0},
          {"from":"buc","to":"pa","port":0},
          {"from":"pa","to":"filt","port":0},
          {"from":"filt","to":"chan","port":0},
          {"from":"chan","to":"lnb","port":0},
          {"from":"lnb","to":"demod","port":0},
          {"from":"demod","to":"agc","port":0},
          {"from":"agc","to":"mf","port":0},
          {"from":"mf","to":"tim","port":0},
          {"from":"tim","to":"eq","port":0},
          {"from":"eq","to":"fa","port":0},
          {"from":"fa","to":"car","port":0},
          {"from":"car","to":"fs","port":0},
          {"from":"fs","to":"dem","port":0},
          {"from":"dem","to":"dil","port":0},
          {"from":"dil","to":"dec","port":0},
          {"from":"dec","to":"dsc","port":0},
          {"from":"src","to":"ber","port":0},
          {"from":"dsc","to":"ber","port":1}
        ],
        "io": {"inputs":["src"],"outputs":["dsc","ber"]},
        "run": {"chunk":2896,"warm":14,"capacity":32768}
      },
      "lesson": {
        "title": "Station reference",
        "task": "The channel is clean, yet no data gets through. One unit has lost its 10 MHz reference. Find it and reconnect it, so that the bit errors stay at 0.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. The modulator, up-converter, LNB and demodulator make their frequencies from the station's 10 MHz, which a GPS-disciplined oscillator provides. A unit without it runs on its own oscillator or mutes. With nothing selected, you can change the station reference itself, for example by disconnecting the GPS antenna.",
        "hints": [
          "Each block that uses the reference shows its state. Look for one that is not locked.",
          "Compare the spectrum into and out of that unit to see how far its signal has moved.",
          "Select the LNB and set its 10 MHz reference to external."
        ],
        "goal": {
          "conditions": [
            {"kind":"errorRate","node":"ber","max":0},
            {"kind":"sync","node":"fs"},
            {"kind":"source","node":"ber","port":0,"from":"src"},
            {"kind":"source","node":"ber","port":1,"from":"dsc"},
            {"kind":"path","from":"src","to":"dsc","through":["mod","buc","lnb","demod","chan"]},
            {"kind":"setting","target":"shp.powerDbm","in":[30]},
            {"kind":"setting","target":"pa.gainDb","in":[0]},
            {"kind":"refLocked","node":"mod"},
            {"kind":"refLocked","node":"buc"},
            {"kind":"refLocked","node":"lnb"},
            {"kind":"refLocked","node":"demod"}
          ],
          "holdS": 0.001,
          "minBits": 400000
        }
      },
      "policy": {
        "structure": "params",
        "palette": null,
        "lock": ["chan","fa","shp.powerDbm","pa.gainDb","lnb.freeRunPpm","lnb.oscillatorHz","demod.freeRunPpm","demod.oscillatorHz"],
        "hide": [],
        "show": [],
        "highlight": ["mod","buc","lnb","demod"],
        "level": "advanced"
      }
    },
    {
      "id": "wiring",
      "doc": {
        "version": 1,
        "title": "Station wiring",
        "shared": {"link":{}},
        "groups": [{"id":"tx","label":"Transmit"},{"id":"channel","label":"Channel"},{"id":"rx","label":"Receive"}],
        "nodes": [
          {"id":"src","type":"BitSource","params":{"pattern":"random","bitRate":9653679.65368},"x":40,"y":50,"group":"tx","label":"Data"},
          {"id":"scr","type":"Scrambler","params":{"type":"additive dvb"},"x":240,"y":50,"group":"tx","label":"Scrambler"},
          {"id":"enc","type":"Encoder","params":{},"x":440,"y":50,"group":"tx","label":"FEC encoder"},
          {"id":"il","type":"Interleaver","params":{},"x":640,"y":50,"group":"tx","label":"Interleaver"},
          {"id":"frm","type":"Framer","params":{},"x":840,"y":50,"group":"tx","label":"Framer"},
          {"id":"pace","type":"Pacer","params":{},"x":40,"y":134,"group":"tx","label":"Pacer"},
          {"id":"map","type":"SymbolMapper","params":{},"x":240,"y":134,"group":"tx","label":"Symbol mapper"},
          {"id":"shp","type":"PulseShaper","params":{"sps":8,"powerDbm":30,"fc":70000000},"x":440,"y":134,"group":"tx","label":"Pulse shaper"},
          {
            "id": "pa",
            "type": "Amplifier",
            "params": {"model":"linear","gainDb":0,"nfDb":0,"smoothness":2,"satInDbm":36,"psatDbm":36},
            "x": 40,
            "y": 218,
            "group": "tx",
            "label": "Power amplifier"
          },
          {"id":"mod","type":"ModulatorReference","params":{},"x":640,"y":134,"group":"tx","label":"Modulator"},
          {"id":"buc","type":"BucReference","params":{},"x":840,"y":134,"group":"tx","label":"Up-converter (BUC)"},
          {
            "id": "filt",
            "type": "BandFilter",
            "params": {"centerHz":70000000,"bandwidthHz":60000000,"insertionLossDb":0,"taps":127},
            "x": 40,
            "y": 344,
            "group": "channel",
            "label": "Channel filter"
          },
          {"id":"chan","type":"Impairments","params":{"esn0Db":26,"noiseRef":"level","refDbm":36},"x":240,"y":344,"group":"channel","label":"Channel"},
          {"id":"lnb","type":"LnbReference","params":{"reference":"unconnected"},"x":40,"y":470,"group":"rx","label":"LNB"},
          {"id":"demod","type":"DemodulatorReference","params":{},"x":240,"y":470,"group":"rx","label":"Demodulator"},
          {"id":"agc","type":"RxAgc","params":{},"x":440,"y":470,"group":"rx","label":"AGC"},
          {"id":"mf","type":"MatchedFilter","params":{},"x":640,"y":470,"group":"rx","label":"Matched filter"},
          {"id":"tim","type":"TimingRecovery","params":{},"x":840,"y":470,"group":"rx","label":"Timing recovery"},
          {"id":"eq","type":"Equalizer","params":{"enabled":false},"x":40,"y":554,"group":"rx","label":"Equalizer"},
          {"id":"fa","type":"FrequencyAcquisition","params":{"enabled":false},"x":240,"y":554,"group":"rx","label":"Frequency acquisition"},
          {"id":"car","type":"CarrierRecovery","params":{},"x":440,"y":554,"group":"rx","label":"Carrier recovery"},
          {"id":"fs","type":"FrameSync","params":{},"x":640,"y":554,"group":"rx","label":"Frame sync"},
          {"id":"dem","type":"Demapper","params":{},"x":840,"y":554,"group":"rx","extra":{"differential":false},"label":"Demapper"},
          {"id":"dil","type":"Deinterleaver","params":{},"x":40,"y":638,"group":"rx","label":"De-interleaver"},
          {"id":"dec","type":"Decoder","params":{},"x":240,"y":638,"group":"rx","label":"FEC decoder"},
          {"id":"dsc","type":"Descrambler","params":{"type":"additive dvb"},"x":440,"y":638,"group":"rx","label":"Descrambler"},
          {"id":"ber","type":"BerMeter","params":{"blockBits":1784},"x":40,"y":764,"label":"Bit errors"},
          {"id":"ref","type":"ReferenceSource","params":{},"x":0,"y":-130,"label":"10 MHz source"},
          {"id":"dist","type":"ReferenceDistribution","params":{},"x":260,"y":-130,"label":"10 MHz distribution"}
        ],
        "edges": [
          {"from":"src","to":"scr","port":0},
          {"from":"scr","to":"enc","port":0},
          {"from":"enc","to":"il","port":0},
          {"from":"il","to":"frm","port":0},
          {"from":"src","to":"pace","port":0},
          {"from":"frm","to":"pace","port":1},
          {"from":"pace","to":"map","port":0},
          {"from":"map","to":"shp","port":0},
          {"from":"shp","to":"mod","port":0},
          {"from":"mod","to":"buc","port":0},
          {"from":"buc","to":"pa","port":0},
          {"from":"pa","to":"filt","port":0},
          {"from":"filt","to":"chan","port":0},
          {"from":"chan","to":"lnb","port":0},
          {"from":"lnb","to":"demod","port":0},
          {"from":"demod","to":"agc","port":0},
          {"from":"agc","to":"mf","port":0},
          {"from":"mf","to":"tim","port":0},
          {"from":"tim","to":"eq","port":0},
          {"from":"eq","to":"fa","port":0},
          {"from":"fa","to":"car","port":0},
          {"from":"car","to":"fs","port":0},
          {"from":"fs","to":"dem","port":0},
          {"from":"dem","to":"dil","port":0},
          {"from":"dil","to":"dec","port":0},
          {"from":"dec","to":"dsc","port":0},
          {"from":"src","to":"ber","port":0},
          {"from":"dsc","to":"ber","port":1}
        ],
        "io": {"inputs":["src"],"outputs":["dsc","ber"]},
        "run": {"chunk":2896,"warm":14,"capacity":32768},
        "osc": [
          {"from":"ref","to":"dist","input":"ref"},
          {"from":"dist","to":"mod","input":"ref"},
          {"from":"dist","to":"buc","input":"ref"},
          {"from":"dist","to":"demod","input":"ref"}
        ]
      },
      "lesson": {
        "title": "Station wiring",
        "task": "The channel is clean, yet no data gets through. The station's 10 MHz is distributed by wire, and one unit is not connected to it. Wire it, so that the bit errors stay at 0.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. The 10 MHz source feeds a distribution amplifier. Each unit that needs the reference has a green diamond input at the top of its block. A unit with no wire there runs on its own oscillator or mutes.",
        "hints": [
          "Each unit that uses the reference shows its state. Look for one that is not locked.",
          "Drag from the distribution amplifier's green output to that unit's green input."
        ],
        "goal": {
          "conditions": [
            {"kind":"errorRate","node":"ber","max":0},
            {"kind":"sync","node":"fs"},
            {"kind":"source","node":"ber","port":0,"from":"src"},
            {"kind":"source","node":"ber","port":1,"from":"dsc"},
            {"kind":"path","from":"src","to":"dsc","through":["mod","buc","lnb","demod","chan"]},
            {"kind":"setting","target":"shp.powerDbm","in":[30]},
            {"kind":"setting","target":"pa.gainDb","in":[0]},
            {"kind":"refLocked","node":"mod"},
            {"kind":"refLocked","node":"buc"},
            {"kind":"refLocked","node":"lnb"},
            {"kind":"refLocked","node":"demod"}
          ],
          "holdS": 0.001,
          "minBits": 400000
        }
      },
      "policy": {
        "structure": "free",
        "palette": null,
        "lock": ["chan","fa","shp.powerDbm","pa.gainDb","lnb.freeRunPpm","lnb.oscillatorHz","demod.freeRunPpm","demod.oscillatorHz","lnb.reference"],
        "hide": [],
        "show": [],
        "highlight": ["mod","buc","lnb","demod"],
        "level": "advanced"
      }
    },
    {
      "id": "blackbox",
      "doc": {
        "version": 1,
        "title": "Black box",
        "shared": {"link":{},"reference":{"source":"gpsdo","gpsAntenna":true}},
        "groups": [{"id":"lnb1","label":"Low-noise block (LNB)","sealed":true,"collapsed":true}],
        "nodes": [
          {
            "id": "rx",
            "type": "ModSource",
            "params": {"modulation":"qpsk","symbolRate":1000000,"fc":12000000000,"powerDbm":-80,"seed":3},
            "x": 0,
            "y": 0,
            "label": "Received carrier"
          },
          {"id":"lnb1_lna","type":"Lna","params":{},"x":200,"y":0,"group":"lnb1","label":"Low-noise amplifier"},
          {
            "id": "lnb1_filt",
            "type": "BandFilter",
            "params": {"centerHz":12000000000,"bandwidthHz":500000000,"insertionLossDb":0.5},
            "x": 390,
            "y": 0,
            "group": "lnb1",
            "label": "RF filter"
          },
          {
            "id": "lnb1_down",
            "type": "Converter",
            "params": {"direction":"down","loHz":10750000000,"gainDb":0,"nfDb":8,"reference":"unconnected"},
            "x": 580,
            "y": 0,
            "group": "lnb1",
            "label": "Down-converter"
          }
        ],
        "edges": [{"from":"lnb1_lna","to":"lnb1_filt","port":0},{"from":"lnb1_filt","to":"lnb1_down","port":0},{"from":"rx","to":"lnb1_lna","port":0}]
      },
      "lesson": {
        "title": "Black box",
        "task": "The box is a sealed LNB, and its output carrier is at the wrong frequency. The only thing you can change is its 10 MHz reference. Get the output to 1.25 GHz.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. A black box hides its insides, like a unit in a rack. You judge it by its connections and by the settings and lamps on its front. The LNB brings 12 GHz down to 1.25 GHz with a local oscillator of 10.75 GHz, which it makes from the station's 10 MHz. Without the reference its oscillator runs on its own and the carrier comes out off frequency.",
        "hints": ["Click the box to find the 10 MHz reference setting.","The lamp on the box shows whether it is locked."],
        "goal": {"holdS":0.005,"conditions":[{"kind":"refLocked","node":"lnb1_down"}]}
      },
      "policy": {
        "structure": "params",
        "palette": null,
        "lock": [],
        "hide": ["lnb1_lna","lnb1_filt","lnb1_down"],
        "show": ["lnb1_down/setting/reference","lnb1_down/reading/reference"],
        "highlight": ["lnb1_down"],
        "level": "basic"
      }
    },
    {
      "id": "interference",
      "doc": {
        "version": 1,
        "title": "Interference",
        "shared": {"link":{}},
        "groups": [{"id":"tx","label":"Transmit"},{"id":"channel","label":"Channel"},{"id":"rx","label":"Receive"}],
        "nodes": [
          {"id":"src","type":"PacketSource","params":{"bitRate":9653679.65368,"payloadBytes":32},"group":"tx","label":"Packets"},
          {"id":"scr","type":"Scrambler","params":{"type":"additive dvb"},"group":"tx","label":"Scrambler"},
          {"id":"enc","type":"Encoder","params":{},"group":"tx","label":"FEC encoder"},
          {"id":"il","type":"Interleaver","params":{},"group":"tx","label":"Interleaver"},
          {"id":"frm","type":"Framer","params":{},"group":"tx","label":"Framer"},
          {"id":"pace","type":"Pacer","params":{},"group":"tx","label":"Pacer"},
          {"id":"map","type":"SymbolMapper","params":{},"group":"tx","label":"Symbol mapper"},
          {"id":"shp","type":"PulseShaper","params":{"sps":8,"powerDbm":30,"fc":70000000},"group":"tx","label":"Pulse shaper"},
          {
            "id": "pa",
            "type": "Amplifier",
            "params": {"model":"linear","gainDb":0,"nfDb":0,"smoothness":2,"satInDbm":36,"psatDbm":36},
            "group": "tx",
            "label": "Power amplifier"
          },
          {
            "id": "filt",
            "type": "BandFilter",
            "params": {"centerHz":70000000,"bandwidthHz":60000000,"insertionLossDb":0,"taps":127},
            "group": "channel",
            "label": "Channel filter"
          },
          {"id":"chan","type":"Impairments","params":{"esn0Db":30,"noiseRef":"level","refDbm":36},"group":"channel","label":"Channel"},
          {"id":"agc","type":"RxAgc","params":{},"group":"rx","label":"AGC"},
          {"id":"mf","type":"MatchedFilter","params":{},"group":"rx","label":"Matched filter"},
          {"id":"tim","type":"TimingRecovery","params":{},"group":"rx","label":"Timing recovery"},
          {"id":"eq","type":"Equalizer","params":{"enabled":false},"group":"rx","label":"Equalizer"},
          {"id":"fa","type":"FrequencyAcquisition","params":{},"group":"rx","label":"Frequency acquisition"},
          {"id":"car","type":"CarrierRecovery","params":{},"group":"rx","label":"Carrier recovery"},
          {"id":"fs","type":"FrameSync","params":{},"group":"rx","label":"Frame sync"},
          {"id":"dem","type":"Demapper","params":{},"group":"rx","extra":{"differential":false},"label":"Demapper"},
          {"id":"dil","type":"Deinterleaver","params":{},"group":"rx","label":"De-interleaver"},
          {"id":"dec","type":"Decoder","params":{},"group":"rx","label":"FEC decoder"},
          {"id":"dsc","type":"Descrambler","params":{"type":"additive dvb"},"group":"rx","label":"Descrambler"},
          {"id":"ber","type":"BerMeter","params":{"blockBits":1784},"label":"Bit errors"},
          {
            "id": "jam",
            "type": "Interference",
            "params": {"kind":"pulsed","offset":0,"powerDbm":33,"pulseRateHz":20000,"duty":0.05},
            "label": "Jammer",
            "group": "rx"
          },
          {"id":"pkt","type":"PacketMeter","params":{"payloadBytes":32},"label":"Packets"}
        ],
        "edges": [
          {"from":"src","to":"scr","port":0},
          {"from":"scr","to":"enc","port":0},
          {"from":"enc","to":"il","port":0},
          {"from":"il","to":"frm","port":0},
          {"from":"src","to":"pace","port":0},
          {"from":"frm","to":"pace","port":1},
          {"from":"pace","to":"map","port":0},
          {"from":"map","to":"shp","port":0},
          {"from":"shp","to":"pa","port":0},
          {"from":"pa","to":"filt","port":0},
          {"from":"filt","to":"chan","port":0},
          {"from":"agc","to":"mf","port":0},
          {"from":"mf","to":"tim","port":0},
          {"from":"tim","to":"eq","port":0},
          {"from":"eq","to":"fa","port":0},
          {"from":"fa","to":"car","port":0},
          {"from":"car","to":"fs","port":0},
          {"from":"fs","to":"dem","port":0},
          {"from":"dem","to":"dil","port":0},
          {"from":"dil","to":"dec","port":0},
          {"from":"dec","to":"dsc","port":0},
          {"from":"src","to":"ber","port":0},
          {"from":"dsc","to":"ber","port":1},
          {"from":"chan","to":"jam","port":0},
          {"from":"jam","to":"agc","port":0},
          {"from":"src","to":"pkt","port":0},
          {"from":"dsc","to":"pkt","port":1}
        ],
        "io": {"inputs":["src"],"outputs":["dsc","ber","pkt"]},
        "run": {"chunk":2896,"warm":14,"capacity":32768}
      },
      "lesson": {
        "title": "Interference",
        "task": "Numbered packets cross the link while a pulsed jammer is on. Most packets arrive damaged. Make the link survive it, so that fewer than 1 packet in 100 is lost or damaged.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. The jammer sends short bursts repeatedly. Each burst destroys a few symbols in a row, and one wrong bit spoils a whole packet. Forward error correction can repair a few wrong bits in a frame, but not a burst. An interleaver reorders the bits of each frame before sending them. When the receiver restores the order, the errors of a burst end up far apart.",
        "hints": [
          "Check how many packets the packet meter counts as damaged and as lost.",
          "Turn on forward error correction in the link format.",
          "Error correction alone is not enough for a burst: raise the interleaver depth too."
        ],
        "goal": {
          "holdS": 0.008,
          "conditions": [
            {"kind":"packetLoss","node":"pkt","max":0.01,"minPackets":100},
            {"kind":"sync","node":"fs"},
            {"kind":"source","node":"pkt","port":0,"from":"src"},
            {"kind":"source","node":"pkt","port":1,"from":"dsc"},
            {"kind":"path","from":"src","to":"dsc","through":["chan","jam"]},
            {"kind":"setting","target":"shp.powerDbm","in":[30]},
            {"kind":"setting","target":"pa.gainDb","in":[0]}
          ]
        }
      },
      "policy": {"structure":"params","palette":null,"lock":["jam","chan","shp.powerDbm","pa.gainDb","fa"],"hide":[],"show":[],"highlight":["pkt","jam"],"level":"basic"}
    },
    {
      "id": "framing",
      "doc": {
        "version": 1,
        "title": "Framing",
        "shared": {"link":{}},
        "groups": [{"id":"tx","label":"Transmit"},{"id":"channel","label":"Channel"},{"id":"rx","label":"Receive"}],
        "nodes": [
          {
            "id": "src",
            "type": "Encapsulator",
            "params": {"bitRate":9653679.65368,"payloadBytes":32,"fcs":"crc32","stuffing":true,"gapFlags":2},
            "group": "tx",
            "label": "Encapsulator"
          },
          {"id":"scr","type":"Scrambler","params":{"type":"additive dvb"},"group":"tx","label":"Scrambler"},
          {"id":"enc","type":"Encoder","params":{},"group":"tx","label":"FEC encoder"},
          {"id":"il","type":"Interleaver","params":{},"group":"tx","label":"Interleaver"},
          {"id":"frm","type":"Framer","params":{},"group":"tx","label":"Framer"},
          {"id":"pace","type":"Pacer","params":{},"group":"tx","label":"Pacer"},
          {"id":"map","type":"SymbolMapper","params":{},"group":"tx","label":"Symbol mapper"},
          {"id":"shp","type":"PulseShaper","params":{"sps":8,"powerDbm":30,"fc":70000000},"group":"tx","label":"Pulse shaper"},
          {
            "id": "pa",
            "type": "Amplifier",
            "params": {"model":"linear","gainDb":0,"nfDb":0,"smoothness":2,"satInDbm":36,"psatDbm":36},
            "group": "tx",
            "label": "Power amplifier"
          },
          {
            "id": "filt",
            "type": "BandFilter",
            "params": {"centerHz":70000000,"bandwidthHz":60000000,"insertionLossDb":0,"taps":127},
            "group": "channel",
            "label": "Channel filter"
          },
          {"id":"chan","type":"Impairments","params":{"esn0Db":40,"noiseRef":"level","refDbm":36},"group":"channel","label":"Channel"},
          {"id":"agc","type":"RxAgc","params":{},"group":"rx","label":"AGC"},
          {"id":"mf","type":"MatchedFilter","params":{},"group":"rx","label":"Matched filter"},
          {"id":"tim","type":"TimingRecovery","params":{},"group":"rx","label":"Timing recovery"},
          {"id":"eq","type":"Equalizer","params":{"enabled":false},"group":"rx","label":"Equalizer"},
          {"id":"fa","type":"FrequencyAcquisition","params":{},"group":"rx","label":"Frequency acquisition"},
          {"id":"car","type":"CarrierRecovery","params":{},"group":"rx","label":"Carrier recovery"},
          {"id":"fs","type":"FrameSync","params":{},"group":"rx","label":"Frame sync"},
          {"id":"dem","type":"Demapper","params":{},"group":"rx","extra":{"differential":false},"label":"Demapper"},
          {"id":"dil","type":"Deinterleaver","params":{},"group":"rx","label":"De-interleaver"},
          {"id":"dec","type":"Decoder","params":{},"group":"rx","label":"FEC decoder"},
          {"id":"dsc","type":"Descrambler","params":{"type":"additive dvb"},"group":"rx","label":"Descrambler"},
          {"id":"ber","type":"BerMeter","params":{"blockBits":1784},"label":"Bit errors"},
          {"id":"dfr","type":"Deframer","params":{"payloadBytes":32,"fcs":"crc16","stuffing":false,"gapFlags":2},"label":"Deframer"}
        ],
        "edges": [
          {"from":"src","to":"scr","port":0},
          {"from":"scr","to":"enc","port":0},
          {"from":"enc","to":"il","port":0},
          {"from":"il","to":"frm","port":0},
          {"from":"src","to":"pace","port":0},
          {"from":"frm","to":"pace","port":1},
          {"from":"pace","to":"map","port":0},
          {"from":"map","to":"shp","port":0},
          {"from":"shp","to":"pa","port":0},
          {"from":"pa","to":"filt","port":0},
          {"from":"filt","to":"chan","port":0},
          {"from":"chan","to":"agc","port":0},
          {"from":"agc","to":"mf","port":0},
          {"from":"mf","to":"tim","port":0},
          {"from":"tim","to":"eq","port":0},
          {"from":"eq","to":"fa","port":0},
          {"from":"fa","to":"car","port":0},
          {"from":"car","to":"fs","port":0},
          {"from":"fs","to":"dem","port":0},
          {"from":"dem","to":"dil","port":0},
          {"from":"dil","to":"dec","port":0},
          {"from":"dec","to":"dsc","port":0},
          {"from":"src","to":"ber","port":0},
          {"from":"dsc","to":"ber","port":1},
          {"from":"src","to":"dfr","port":0},
          {"from":"dsc","to":"dfr","port":1}
        ],
        "io": {"inputs":["src"],"outputs":["dsc","ber","dfr"]},
        "run": {"chunk":2896,"warm":14,"capacity":32768}
      },
      "lesson": {
        "title": "Framing",
        "task": "The link is clean, but the deframer finds frames and none of them is good. Set the deframer up like the encapsulator, so that fewer than 1 frame in 100 is lost or damaged.",
        "background": "Click a block to see what goes into it and what comes out. From Advanced, Whole graph shows what goes in and what comes out. The encapsulator wraps each packet in an HDLC frame of flag, address, control, sequence number, payload and frame check sequence. Wherever five 1s in a row occur it adds a 0, so that the flag (six 1s) can never appear inside a frame. The deframer has to undo exactly that, with the same check sequence.",
        "hints": [
          "Check how many of the frames that the deframer finds pass the frame check.",
          "A different frame check sequence (CRC-16 or CRC-32) makes every frame fail.",
          "With bit stuffing off, the deframer leaves the added 0s in the data. Match the encapsulator's setting."
        ],
        "goal": {
          "holdS": 0.008,
          "conditions": [
            {"kind":"packetLoss","node":"dfr","max":0.01,"minPackets":100},
            {"kind":"sync","node":"fs"},
            {"kind":"source","node":"dfr","port":0,"from":"src"},
            {"kind":"source","node":"dfr","port":1,"from":"dsc"},
            {"kind":"path","from":"src","to":"dsc","through":["chan"]}
          ]
        }
      },
      "policy": {"structure":"params","palette":null,"lock":["src","chan","shp.powerDbm","pa.gainDb","fa"],"hide":[],"show":[],"highlight":["dfr","src"],"level":"basic"}
    },
    {
      "id": "mixer",
      "doc": {
        "version": 1,
        "title": "Mixer products and folding",
        "shared": {"link":{}},
        "groups": [],
        "nodes": [
          {
            "id": "rf",
            "type": "ModSource",
            "params": {"modulation":"qpsk","symbolRate":1000000,"sps":8,"fc":14250000000,"powerDbm":-10,"seed":5},
            "label": "RF input"
          },
          {"id":"mix","type":"Mixer","params":{"loHz":12800000000,"conversionLossDb":7,"spurs":true},"label":"Mixer"},
          {
            "id": "bpf",
            "type": "BandFilter",
            "params": {"centerHz":1450000000,"bandwidthHz":1000000000000,"order":4,"insertionLossDb":1},
            "label": "Band-pass filter"
          }
        ],
        "edges": [{"from":"rf","to":"mix","port":0},{"from":"mix","to":"bpf","port":0}]
      },
      "lesson": {
        "title": "Mixer products and folding",
        "task": "Raise the LO above 14.25 GHz. The difference product goes negative, folds about 0 Hz and comes out spectrally inverted. Then narrow the filter on the product that you want.",
        "hints": ["Click the mixer: the spectrum shows every product.","Set the filter's center to the difference frequency and its bandwidth to 40 MHz."]
      },
      "policy": {"structure":"params","palette":null,"lock":[],"hide":[],"show":[],"highlight":[],"level":"basic"}
    },
    {
      "id": "vhf",
      "doc": {
        "version": 1,
        "title": "VHF / UHF link over ground",
        "shared": {"link":{}},
        "groups": [],
        "nodes": [
          {
            "id": "tx",
            "type": "ModSource",
            "params": {"modulation":"qpsk","symbolRate":25000,"sps":8,"spanSymbols":16,"fc":145000000,"powerDbm":20,"seed":7},
            "label": "Modulator"
          },
          {"id":"txant","type":"YagiAntenna","params":{"role":"tx","gainDbi":10},"label":"Transmit Yagi"},
          {"id":"path","type":"TwoRayPath","params":{"distanceM":10000,"txHeightM":30,"rxHeightM":5},"label":"Path (two-ray)"},
          {"id":"rxant","type":"YagiAntenna","params":{"role":"rx","gainDbi":10,"noiseEnvironment":"residential"},"label":"Receive Yagi"},
          {"id":"lna","type":"Amplifier","params":{"gainDb":20,"nfDb":2},"label":"LNA"},
          {"id":"mf","type":"FIRBlock","params":{},"extra":{"shape":"rrc","beta":0.35,"span":16,"sps":8},"label":"Matched filter"}
        ],
        "edges": [
          {"from":"tx","to":"txant","port":0},
          {"from":"txant","to":"path","port":0},
          {"from":"path","to":"rxant","port":0},
          {"from":"rxant","to":"lna","port":0},
          {"from":"lna","to":"mf","port":0}
        ]
      },
      "lesson": {
        "title": "VHF / UHF link over ground",
        "task": "Move the receive antenna up and down, or change the distance, and watch the two-ray interference raise and cut the received power. Then swap the path for a terrain path.",
        "hints": ["Click the path: its output shows the loss.","Replace the two-ray block with a terrain path (knife-edge or Hata) from the palette."]
      },
      "policy": {"structure":"free","palette":null,"lock":[],"hide":[],"show":[],"highlight":[],"level":"basic"}
    },
    {
      "id": "hf",
      "doc": {
        "version": 1,
        "title": "HF skywave",
        "shared": {"link":{}},
        "groups": [],
        "nodes": [
          {
            "id": "tx",
            "type": "ModSource",
            "params": {"modulation":"qpsk","symbolRate":2400,"sps":8,"spanSymbols":16,"fc":14100000,"powerDbm":30,"seed":9},
            "label": "Modulator"
          },
          {
            "id": "txant",
            "type": "WireAntenna",
            "params": {"role":"tx","heightM":10,"ground":"land","noiseEnvironment":"none","elevationDeg":17.9506091964},
            "label": "Transmit antenna"
          },
          {"id":"sky","type":"SkywavePath","params":{},"label":"Skywave path"},
          {"id":"chan","type":"HfChannel","params":{"condition":"none","seed":4},"label":"Multipath and fading"},
          {
            "id": "rxant",
            "type": "WireAntenna",
            "params": {"role":"rx","heightM":10,"ground":"land","noiseEnvironment":"rural","elevationDeg":17.9506091964},
            "label": "Receive antenna"
          },
          {"id":"mf","type":"FIRBlock","params":{},"extra":{"shape":"rrc","beta":0.35,"span":16,"sps":8},"label":"Matched filter"}
        ],
        "edges": [
          {"from":"tx","to":"txant","port":0},
          {"from":"txant","to":"sky","port":0},
          {"from":"sky","to":"chan","port":0},
          {"from":"chan","to":"rxant","port":0},
          {"from":"rxant","to":"mf","port":0}
        ]
      },
      "lesson": {
        "title": "HF skywave",
        "task": "Raise the frequency past the maximum usable frequency (MUF) and the signal escapes into space. Lower it and daytime absorption grows. Turn on fading to see multipath.",
        "hints": [
          "In the skywave block, the layer's critical frequency sets the MUF. The sunspot number and solar zenith angle set the absorption.",
          "The condition setting of the fading block selects an ITU-R F.1487 profile."
        ]
      },
      "policy": {"structure":"params","palette":null,"lock":[],"hide":[],"show":[],"highlight":[],"level":"basic"}
    }
  ]
});
