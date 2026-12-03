// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Lessons of the modem. `live` is the set-up to work on and `a`, where there is one, the target run beside it, a set-up that shows the goal
// (both on top of `base`). `lock` lists the stages and single controls that cannot be changed, `highlight` those worth
// looking at, `level` how much the page shows at first (basic, advanced or expert) and `maxLevel` how far students may
// take it, `levels` the level of single items,
// `detail` the level whose stages, plots and readings are shown even below it, and `goal` the conditions that all have to hold for the task to be done.
rsl.content.add({
  "lessons": [
    {
      "id": "free",
      "level": "basic",
      "detail": "advanced",
      "levels": {"compare": "basic"},
      "title": "Free exploration",
      "stage": "shaper",
      "base": {},
      "live": {},
      "background": "A complete digital link: data is scrambled, framed, mapped to symbols, shaped into a waveform, sent through a noisy channel and recovered. Click any stage to see the signal there.",
      "task": "Add noise until bit errors appear, then get rid of them without touching the noise. Use Keep a copy to hold on to a set-up and compare against it.",
      "hints": [
        "At Channel, lower Es/N0 to about 10 dB. Watch the constellation spread and the bit errors start to count.",
        "Redundancy lets the receiver repair errors. Look at the FEC encoder stage.",
        "Choose the conv 1/2 code at FEC encoder. The data rate halves, because the symbol rate stays the same."
      ]
    },
    {
      "id": "scrambler",
      "level": "advanced",
      "title": "Why scramble? Idle data",
      "stage": "shaper",
      "lock": ["source","channel","filter","link.infoBits"],
      "highlight": ["shaper","timing","ber"],
      "goal": {
        "conditions": [
          {"kind":"sync"},
          {"kind":"errorRate","max":0},
          {"kind":"setting","id":"scr.type","in":["additive dvb","additive ccsds","self-sync v35","self-sync g3ruh"]}
        ],
        "holdS": 0.001,
        "minBits": 50000
      },
      "base": {"src.pattern":"zeros","chan.clockPpm":500,"chan.esn0Db":14,"link.infoBits":8000},
      "live": {"scr.type":"none"},
      "a": {"scr.type":"additive dvb"},
      "background": "An idle line sends long runs of identical bits, here all zeros. Every symbol is then the same: the spectrum collapses to a few lines, and the receiver sees no transitions to keep its clock by. The transmitter's clock is 500 ppm away from the receiver's.",
      "task": "Get a flat spectrum and frames without errors, while the data stays all zeros. The orange target shows the goal.",
      "hints": [
        "Compare Pulse shaping, Timing recovery and Bit errors with the target. Few bits are wrong, because a slipped zero looks like any other zero, but most frames are damaged and frame sync keeps getting lost.",
        "The bits need to look random on the channel, and be restored at the receiver.",
        "At Scrambler, choose any scrambler, for example additive dvb. The descrambler follows it."
      ]
    },
    {
      "id": "additive",
      "level": "advanced",
      "title": "Additive scrambler out of step",
      "stage": "descrambler",
      "lock": ["source","channel","filter","link.infoBits"],
      "highlight": ["ber"],
      "goal": {
        "conditions": [
          {"kind":"sync"},
          {"kind":"errorRate","max":0},
          {"kind":"setting","id":"scr.type","in":["additive dvb","additive ccsds","self-sync v35","self-sync g3ruh"]}
        ],
        "holdS": 0.001,
        "minBits": 50000
      },
      "base": {"scr.type":"additive dvb"},
      "live": {"dsc.offset":1},
      "a": {},
      "background": "An additive scrambler combines the data with a fixed pseudo-random sequence. The receiver combines it with the same sequence again, which only works if both ends start it at the same bit (here: at each frame).",
      "task": "The radio link is clean, yet half the output bits are wrong. Find the fault and fix it, so that Bit errors reads 0.",
      "hints": [
        "Step through the receive stages. The constellation, frame sync and MER are all fine, so look after the decoder.",
        "At Descrambler, check where its sequence starts.",
        "Set Additive: alignment error to 0. Another way: use a self-synchronizing scrambler, which needs no alignment."
      ]
    },
    {
      "id": "selfsync",
      "level": "basic",
      "title": "Self-synchronizing multiplies errors",
      "stage": "ber",
      "lock": ["channel","filter","encoder","mapper","link.infoBits"],
      "highlight": ["demapper","ber"],
      "goal": {
        "conditions": [
          {"kind":"sync"},
          {"kind":"errorRate","max":0.006},
          {"kind":"setting","id":"scr.type","in":["additive dvb","additive ccsds"]},
          {"kind":"setting","id":"link.code","in":["none"]},
          {"kind":"setting","id":"link.modulation","in":["qpsk"]}
        ],
        "holdS": 0.001,
        "minBits": 50000
      },
      "base": {"chan.esn0Db":8.5},
      "live": {"scr.type":"self-sync v35"},
      "a": {"scr.type":"additive dvb"},
      "background": "A self-synchronizing scrambler feeds the received bits back through a register, so it needs no alignment. As a result, a wrong bit is used again as it passes through the register.",
      "task": "This link has about three times the bit error ratio of the orange target over an identical channel. Bring it down to match the target, keeping the data scrambled and the channel unchanged.",
      "hints": [
        "Compare the Demapper stages: the channel makes the same errors in both runs. The difference arises later.",
        "Each channel error reaches the output once directly and once for each of the two register taps.",
        "At Scrambler, choose an additive scrambler. The other self-synchronizing one (g3ruh) also triples errors."
      ]
    },
    {
      "id": "lostref",
      "level": "advanced",
      "title": "Lost 10 MHz reference",
      "stage": "reference",
      "lock": ["channel","filter","freq","lnb.freeRunPpm","lnb.oscillatorHz","demod.freeRunPpm","demod.oscillatorHz","link.infoBits"],
      "highlight": ["reference","carrier"],
      "goal": {
        "conditions": [
          {"kind":"sync"},
          {"kind":"errorRate","max":0},
          {"kind":"refLocked","unit":"lnb"},
          {"kind":"refLocked","unit":"mod"},
          {"kind":"refLocked","unit":"demod"}
        ],
        "holdS": 0.001,
        "minBits": 50000
      },
      "base": {"fa.enabled":false},
      "live": {"lnb.reference":"unconnected"},
      "a": {},
      "background": "The converters, modulator and demodulator of an earth station make their frequencies from one 10 MHz source. A unit that loses it falls back to its own, far less accurate oscillator. The receiver here searches only a narrow range of frequencies.",
      "task": "The channel is clean, yet no data gets through. Find the unit that has lost its reference and reconnect it, so that Bit errors stays at 0. The orange target shows the goal.",
      "hints": [
        "The constellation at Carrier recovery turns and frame sync keeps searching. The Reference read-outs say which unit is not locked.",
        "Compare the spectrum into and out of each unit that takes the 10 MHz: one moves the signal by hundreds of kilohertz, more than the carrier loop can pull in.",
        "At LNB, set the 10 MHz reference to external."
      ]
    },
    {
      "id": "mutedbuc",
      "level": "advanced",
      "title": "A muted up-converter",
      "stage": "reference",
      "lock": ["channel","filter","txpath","buc.onLoss","buc.freeRunPpm","link.infoBits"],
      "highlight": ["reference","channel"],
      "goal": {
        "conditions": [{"kind":"sync"},{"kind":"errorRate","max":0},{"kind":"refLocked","unit":"buc"},{"kind":"setting","id":"tx.path","in":["ideal I/Q"]}],
        "holdS": 0.001,
        "minBits": 50000
      },
      "base": {},
      "live": {"buc.reference":"unconnected"},
      "a": {},
      "background": "A transmitter off frequency would interfere with others, so most block up-converters switch their output off when the 10 MHz is missing.",
      "task": "The receiver hears nothing but noise. Find out why, and get frames through without errors. The orange target shows the goal.",
      "hints": [
        "Follow the signal from the transmitter and see where it disappears: compare the spectra with the target.",
        "The Reference readings show a unit that is muted.",
        "At Up-converter, set the 10 MHz reference to external."
      ]
    },
    {
      "id": "pulse",
      "level": "basic",
      "levels": {"mf/setting/mf.match": "basic"},
      "title": "Pulse shaping",
      "stage": "shaper",
      "lock": ["channel","filter","mapper"],
      "highlight": ["shaper","mf"],
      "goal": {
        "conditions": [
          {"kind":"sync"},
          {"kind":"setting","id":"shp.shape","in":["rrc"]},
          {"kind":"setting","id":"shp.beta","max":0.5},
          {"kind":"metric","metric":"merDb","op":">","value":20}
        ],
        "holdS": 0.001
      },
      "base": {"chan.esn0Db":25},
      "live": {"shp.shape":"rect"},
      "a": {"shp.shape":"rrc"},
      "background": "Each symbol is sent as a pulse, and the pulse's shape sets the spectrum. A channel is shared, so power outside your own slot interferes with your neighbors. A symbol should also not disturb the others at the instants the receiver samples.",
      "task": "Keep the transmit spectrum within about (1 + roll-off) x symbol rate, like the orange target, with a roll-off of at most 0.5 and MER above 20 dB.",
      "hints": [
        "Look at the Pulse shaping spectrum: rectangular pulses spill power far outside the channel.",
        "Try the shapes. Some are narrow but leave interference between symbols when the receiver filters with the same shape: watch MER.",
        "Choose rrc (root-raised cosine). Then try the roll-off: lower is narrower but peakier. To see a mismatch, turn off Same shape at Matched filter and give it another shape."
      ]
    },
    {
      "id": "sync",
      "level": "advanced",
      "title": "Carrier and clock recovery",
      "stage": "timing",
      "lock": ["channel","filter","link.infoBits"],
      "highlight": ["timing","carrier"],
      "goal": {
        "conditions": [{"kind":"sync"},{"kind":"errorRate","max":0},{"kind":"metric","metric":"phaseErrorDeg","op":"<","value":6}],
        "holdS": 0.001,
        "minBits": 50000
      },
      "base": {"chan.freqOffset":0.006,"chan.phaseDeg":30,"chan.clockPpm":100,"fa.enabled":false},
      "live": {"tim.gain":0,"car.bandwidth":0.001},
      "a": {"tim.gain":0.01,"car.bandwidth":0.01},
      "background": "The receiver's oscillator is 30 kHz and 30 degrees away from the transmitter's, and its clock differs by 100 ppm. Timing recovery follows the clock; carrier recovery follows the frequency and phase. Each loop has a setting for how quickly it reacts: too slow and it never catches up, too fast and it passes more noise.",
      "task": "Both loops are on, but badly set. Adjust them until the constellation at Carrier recovery shows four tight points, Phase error left stays below 6 deg and the bit errors stop rising (allow a few frames after lock). The orange target shows the goal.",
      "hints": [
        "Start at Timing recovery, since the carrier loop needs well-timed symbols. The Timing offset plot should become a steady slope, and the clock offset estimate should settle near 100 ppm.",
        "Raise the timing Loop gain above 0 (0.01 works well). The ring at this stage becomes evenly thin. It stays a ring, because the carrier is corrected later.",
        "Now look at Carrier recovery. The frequency estimate is nowhere near the actual 30 kHz: the loop is too narrow to pull in.",
        "Raise the carrier Loop bandwidth to 0.006 or more. Another way: leave it narrow and enable Frequency acquisition."
      ]
    },
    {
      "id": "ambiguity",
      "level": "advanced",
      "title": "Phase ambiguity",
      "stage": "framesync",
      "lock": ["channel","filter","link.infoBits"],
      "highlight": ["framesync","ber"],
      "goal": {"conditions":[{"kind":"sync"},{"kind":"errorRate","max":0}],"holdS":0.001,"minBits":50000},
      "base": {"chan.phaseDeg":90},
      "live": {"fs.phase":"off"},
      "a": {"fs.phase":"ambiguity"},
      "background": "A QPSK constellation looks the same every 90 degrees, so carrier recovery can lock a quarter turn away from the truth. The channel here turns the phase by exactly that much.",
      "task": "The constellation is clean but about half the bits are wrong. Fix the receiver without changing the channel, so that Bit errors reads 0.",
      "hints": [
        "The points sit where they should. What is wrong is which point is which.",
        "Every frame starts with a known sync word, which shows which way is up.",
        "At Frame sync, set Phase correction to ambiguity (or exact). Another cure: Differential phase at Symbol mapper, which sends the data as phase steps."
      ]
    },
    {
      "id": "fec",
      "level": "basic",
      "levels": {"decoder": "basic", "@link/reading/ebn0": "basic", "@link/reading/dataRate": "basic"},
      "title": "Forward error correction",
      "stage": "ber",
      "lock": ["channel","filter","mapper","link.infoBits"],
      "highlight": ["encoder","ber"],
      "goal": {"conditions":[{"kind":"sync"},{"kind":"errorRate","max":0}],"holdS":0.001,"minBits":200000},
      "base": {"chan.esn0Db":6},
      "live": {"link.code":"none"},
      "a": {"link.code":"conv 1/2"},
      "background": "A forward error correction code adds redundant bits that let the receiver repair errors. At an unchanged symbol rate the link then carries less data, and each data bit gets more energy (compare Eb/N0). A good code gains far more than that energy alone would.",
      "task": "This noisy link has errors in every frame. Get Bit errors to 0 without changing the channel.",
      "hints": [
        "The codes are at the FEC encoder stage. Not every code helps at this noise level.",
        "Reed-Solomon corrects bytes, and here too many bytes are wrong for it.",
        "Choose conv 1/2. Then compare conv 3/4, and hard decisions in the FEC decoder (turn off Use soft decisions)."
      ]
    },
    {
      "id": "interleaver",
      "level": "basic",
      "title": "Burst errors and interleaving",
      "stage": "ber",
      "lock": ["channel","filter","encoder","link.infoBits"],
      "highlight": ["interleaver","ber"],
      "goal": {
        "conditions": [{"kind":"sync"},{"kind":"errorRate","max":0},{"kind":"setting","id":"link.interleaveDepth","min":4}],
        "holdS": 0.001,
        "minBits": 50000
      },
      "base": {"link.code":"conv 1/2","chan.burstSymbols":40,"chan.burstPeriod":1800},
      "live": {"link.interleaveDepth":1},
      "a": {"link.interleaveDepth":64},
      "background": "Short dropouts wipe out runs of neighboring coded bits. A convolutional code repairs scattered errors well, but not long runs of them.",
      "task": "Get Bit errors to 0 without changing the dropouts or the code.",
      "hints": [
        "Look at the error marks at Bit errors: they come in clumps.",
        "Sending the coded bits in a different order spreads each clump out after they are put back.",
        "At Interleaver, raise Interleaver depth to 8 or more."
      ]
    },
    {
      "id": "linearizer",
      "level": "advanced",
      "title": "Power amplifier and linearizer",
      "stage": "pa",
      "lock": ["channel","filter","pa.model","pa.ibo","mapper"],
      "highlight": ["pa"],
      "goal": {
        "conditions": [
          {"kind":"sync"},
          {"kind":"setting","id":"pa.linearizer","in":[true]},
          {"kind":"setting","id":"link.modulation","in":["16qam"]},
          {"kind":"metric","metric":"merDb","op":">","value":30}
        ],
        "holdS": 0.001
      },
      "base": {"link.modulation":"16qam","pa.model":"saleh","pa.ibo":12,"chan.esn0Db":52},
      "live": {"pa.linearizer":false},
      "a": {"pa.linearizer":true},
      "background": "A traveling-wave-tube amplifier compresses and rotates the large peaks of a signal. The spectrum regrows into neighboring channels and the constellation warps. Input backoff drives the tube more gently, at the cost of output power.",
      "task": "Raise MER above 30 dB while keeping the input backoff at 12 dB (allow a few seconds for MER to settle).",
      "hints": [
        "Look at the AM/AM and AM/PM curves at Power amplifier: the output is neither straight nor free of phase shift.",
        "A predistorter ahead of the amplifier can apply the opposite curve.",
        "Turn on Predistortion linearizer. A linearizer cannot raise the saturation level: below about 7 dB of backoff the peaks reach it, and it does no better than the bare tube."
      ]
    },
    {
      "id": "equalizer",
      "level": "advanced",
      "title": "Group delay and the equalizer",
      "stage": "equalizer",
      "lock": ["filter","mapper","source"],
      "highlight": ["equalizer"],
      "goal": {
        "conditions": [
          {"kind":"sync"},
          {"kind":"errorRate","max":0},
          {"kind":"setting","id":"eq.enabled","in":[true]},
          {"kind":"setting","id":"rate.hold","in":["symbol rate"]},
          {"kind":"metric","metric":"merDb","op":">","value":20}
        ],
        "holdS": 0.001,
        "minBits": 50000
      },
      "base": {"link.modulation":"16qam","filt.bandwidthHz":7000000,"filt.order":4,"filt.edgeDelayNs":300,"chan.esn0Db":30},
      "live": {"eq.enabled":false},
      "a": {"eq.enabled":true},
      "background": "The channel filter is barely wider than the signal, and delays the band edges more than the center, as satellite multiplexer filters do. Each symbol smears into its neighbors.",
      "task": "Get Bit errors to 0 and MER above 20 dB without changing the channel filter.",
      "hints": [
        "Noise is not the problem: Es/N0 is 30 dB. Compare the constellation with the target.",
        "A receive filter that adapts can learn the inverse of the channel.",
        "Enable the Equalizer. Then try the number of taps, and add an echo at Channel."
      ]
    },
    {
      "id": "ifpath",
      "level": "advanced",
      "title": "Modem IF and DAC",
      "stage": "if_filter",
      "lock": ["channel","filter"],
      "highlight": ["if_filter"],
      "goal": {
        "conditions": [{"kind":"sync"},{"kind":"segments","node":"if_filter","count":1},{"kind":"metric","metric":"merDb","op":">","value":18.9}],
        "holdS": 0.001
      },
      "base": {"tx.path":"70 MHz IF","if.bits":6,"shp.sps":4,"chan.esn0Db":21.25},
      "live": {"if.filterMHz":400},
      "a": {"if.filterMHz":20},
      "background": "This modem makes a real 70 MHz intermediate frequency with one DAC. A DAC also puts out images: copies of the signal at other frequencies. A filter behind it has to remove them without harming the signal.",
      "task": "Leave only the wanted signal in the IF filter's output spectrum, with MER within 1 dB of the orange target.",
      "hints": [
        "Compare the spectrum at IF filter with the target. Step back through Interpolator, Digital up-converter and DAC to see where each part comes from.",
        "The filter is far wider than the signal, which occupies 6.75 MHz.",
        "Set IF filter bandwidth to 20 MHz. Much narrower than the signal distorts it. Also try fewer DAC bits."
      ]
    }
  ]
});
