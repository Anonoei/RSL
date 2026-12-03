// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Links described as data: what is at each end, what lies between them and what the student should achieve.
rsl.content.add({
  "links": [
    {
      "id": "microwave",
      "level": "basic",
      "title": "Microwave hop between towers",
      "task": "A 40 km line-of-sight hop at 11 GHz is going through a heavy rain cell, and the receiver gets too little over its noise. Without changing the transmitter or the distance, bring the carrier-to-noise ratio at the receiver to at least 22 dB.",
      "background": "Rain adds attenuation that grows with frequency and with the length of the path in the rain. A dish's gain grows with its area: doubling the diameter adds 6 dB at each end.",
      "hints": [
        "Click the path: the free-space loss and the rain are two separate blocks.",
        "The gain of a dish depends on its diameter and its efficiency.",
        "Doubling the receive dish's diameter adds 6 dB."
      ],
      "tx": {"carrierHz":11000000000,"symbolRate":10000000,"powerDbm":10,"seed":3},
      "txAntenna": {"type":"Antenna","label":"Tower dish","params":{"diameterM":0.3,"efficiency":0.6}},
      "path": [
        {"type":"FreeSpacePath","label":"Free space","params":{"distanceM":40000}},
        {"type":"Atmosphere","label":"Rain","params":{"gasDb":0.4,"rainDb":9}}
      ],
      "rxAntenna": {"type":"Antenna","label":"Tower dish","params":{"diameterM":0.3,"efficiency":0.6}},
      "lna": {"gainDb":25,"nfDb":2.5},
      "requiredCnDb": 22,
      "lock": ["tx.powerDbm","path.distanceM"]
    },
    {
      "id": "handheld",
      "level": "advanced",
      "title": "Handheld to repeater",
      "task": "A 5 W handheld at 435 MHz talks to a repeater on a hill 18 km away, over ground that reflects part of the signal. Raise the carrier-to-noise ratio at the repeater to at least 39 dB without more transmitter power.",
      "background": "The signal that arrives is the direct ray plus the one that bounces off the ground; they add in phase or cancel, depending on the heights and the distance. Height changes which.",
      "hints": [
        "Click the path: the two-ray result shows the loss.",
        "A higher antenna gets over the first interference minimum, and adds gain at the same time.",
        "A Yagi at the repeater concentrates the power it receives."
      ],
      "tx": {"carrierHz":435000000,"symbolRate":12500,"powerDbm":37,"seed":5},
      "txAntenna": {"type":"WireAntenna","label":"Handheld","params":{"kind":"monopole","orientation":"vertical","heightM":1.5}},
      "path": [{"type":"TwoRayPath","params":{"distanceM":18000,"txHeightM":1.5,"rxHeightM":6,"ground":"medium-dry-ground","polarization":"vertical"}}],
      "rxAntenna": {"type":"YagiAntenna","label":"Repeater antenna","params":{"gainDbi":6,"tiltDeg":90,"noiseEnvironment":"rural","heightM":6}},
      "lna": {"gainDb":18,"nfDb":1.5},
      "requiredCnDb": 39,
      "lock": ["tx.powerDbm","path.distanceM"]
    },
    {
      "id": "shortwave",
      "level": "advanced",
      "title": "Shortwave circuit",
      "task": "A 100 W station sends on 20 MHz via the ionosphere, and nothing useful comes back. Choose a frequency that the layer reflects, with the least absorption, to bring the carrier-to-noise ratio at the receiver to at least 30 dB.",
      "background": "Above the maximum usable frequency (MUF) the signal escapes into space; well below it the lower layers absorb it. The best frequency is just under the MUF. The antenna, too, counts: a dipole close to the ground radiates mostly upward.",
      "hints": [
        "The skywave block shows the MUF and the loss on its path.",
        "Move the carrier frequency of the transmitter, not its power.",
        "A higher antenna lowers the ground loss."
      ],
      "tx": {"carrierHz":20000000,"symbolRate":2400,"powerDbm":50,"seed":9},
      "txAntenna": {"type":"WireAntenna","label":"Dipole","params":{"kind":"dipole","heightM":10,"ground":"land","elevationDeg":18}},
      "path": [{"type":"SkywavePath","label":"Skywave","params":{}}],
      "rxAntenna": {"type":"WireAntenna","label":"Dipole","params":{"kind":"dipole","heightM":10,"ground":"land","noiseEnvironment":"rural","elevationDeg":18}},
      "requiredCnDb": 30,
      "lock": ["tx.powerDbm"]
    },
    {
      "id": "groundwave",
      "level": "advanced",
      "title": "Medium-wave ground wave",
      "task": "A beacon on 1.8 MHz sends along the ground to a receiver 400 km away, over very dry ground, and nothing is heard. Get the carrier-to-noise ratio at the receiver to at least 25 dB: by a route over better ground, or by a shorter one.",
      "background": "A ground wave is guided by the surface, and the loss depends on how well the surface conducts: sea water carries it far, dry ground absorbs it.",
      "hints": [
        "Click the path: the ground setting changes the loss, the distance changes it more.",
        "Try the same distance over sea water and over wet ground."
      ],
      "tx": {"carrierHz":1800000,"symbolRate":100,"powerDbm":50,"seed":11},
      "txAntenna": {"type":"WireAntenna","label":"Mast","params":{"kind":"monopole","orientation":"vertical","heightM":25,"ground":"perfect"}},
      "path": [
        {
          "type": "LongPath",
          "label": "Ground wave",
          "params": {"model":"ground-wave","distanceM":400000,"ground":"very-dry-ground","polarization":"vertical"}
        }
      ],
      "rxAntenna": {
        "type": "WireAntenna",
        "label": "Whip",
        "params": {"kind":"monopole","orientation":"vertical","heightM":2,"ground":"perfect","noiseEnvironment":"quiet-rural"}
      },
      "requiredCnDb": 25,
      "lock": ["tx.powerDbm"]
    },
    {
      "id": "cell",
      "level": "advanced",
      "title": "Cell site in a city",
      "task": "A base station on 900 MHz serves a phone 3 km away in a large city. Raise the carrier-to-noise ratio at the phone to at least 38 dB without more transmitter power.",
      "background": "In a city the path loss grows faster with distance than in free space, and the heights of both antennas matter: the Hata model puts them into the loss.",
      "hints": [
        "Click the path: the Hata loss is the loss in the city.",
        "Raise the base station's antenna height in the path block.",
        "Try the suburban area class and see what the city costs you."
      ],
      "tx": {"carrierHz":900000000,"symbolRate":100000,"powerDbm":43,"seed":13},
      "txAntenna": {"type":"YagiAntenna","label":"Base station antenna","params":{"gainDbi":12,"tiltDeg":90,"heightM":25}},
      "path": [{"type":"TerrainPath","label":"City path (Hata)","params":{"model":"hata","distanceM":3000,"txHeightM":25,"rxHeightM":1.5,"area":"urban"}}],
      "rxAntenna": {"type":"WireAntenna","label":"Phone","params":{"kind":"monopole","orientation":"vertical","heightM":1.5,"noiseEnvironment":"city"}},
      "lna": {"gainDb":15,"nfDb":3},
      "requiredCnDb": 38,
      "lock": ["tx.powerDbm","path.distanceM"]
    },
    {
      "id": "relay",
      "level": "basic",
      "title": "Two hops over a ridge",
      "task": "A 6 GHz link from the north ridge to the valley town goes by way of a hill repeater, and the signal at the end is too weak. Find the leg that is at fault, and bring the carrier-to-noise ratio at the town to at least 25 dB without more transmitter power or a different route.",
      "background": "The noise that matters is mostly that of the first amplifier after each receive antenna; a relay that amplifies the signal also amplifies the noise that came with it, so the first leg decides most of what the second can do.",
      "hints": [
        "Click the blocks along the way: where does the carrier-to-noise ratio first fall short?",
        "A fault in a low-noise amplifier hurts more the nearer it is to the start."
      ],
      "band": "fixed-6g",
      "sites": {"tx":"ridge-north","rx":"hill-repeater"},
      "tx": {"carrierHz":6100000000,"symbolRate":5000000,"powerDbm":0,"seed":17},
      "txAntenna": {"ref":"antenna:dish-0.6m"},
      "path": [{"type":"FreeSpacePath","label":"Free space, first leg"},{"type":"Atmosphere","label":"Rain","params":{"gasDb":0.2,"rainDb":2}}],
      "rxAntenna": {"ref":"antenna:dish-0.6m"},
      "lna": {"gainDb":25,"nfDb":2},
      "relays": [
        {
          "gainDb": 55,
          "txAntenna": {"ref":"antenna:dish-0.6m"},
          "path": [{"type":"FreeSpacePath","label":"Free space, second leg","params":{"distanceM":38000}}],
          "rxAntenna": {"ref":"antenna:dish-1.2m"},
          "lna": {"gainDb":25,"nfDb":2}
        }
      ],
      "faults": ["lna-degraded"],
      "requiredCnDb": 25,
      "lock": ["tx.powerDbm"]
    }
  ]
});
