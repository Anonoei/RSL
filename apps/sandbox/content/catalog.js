// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Named parts that link files refer to: antennas, sites, bands and faults. The sites are fictional places (nothing
// here is about any real station); the bands follow the ITU Radio Regulations' allocations in outline.
rsl.content.add({
  "antennas": {
    "dish-0.3m": {"type":"Antenna","label":"0.3 m dish","params":{"diameterM":0.3,"efficiency":0.6}},
    "dish-0.6m": {"type":"Antenna","label":"0.6 m dish","params":{"diameterM":0.6,"efficiency":0.62}},
    "dish-1.2m": {"type":"Antenna","label":"1.2 m dish","params":{"diameterM":1.2,"efficiency":0.65}},
    "dish-3.7m": {"type":"Antenna","label":"3.7 m dish","params":{"diameterM":3.7,"efficiency":0.65}},
    "yagi-6dbi": {"type":"YagiAntenna","label":"6 dBi Yagi","params":{"gainDbi":6,"eBeamwidthDeg":70,"hBeamwidthDeg":80}},
    "yagi-12dbi": {"type":"YagiAntenna","label":"12 dBi Yagi","params":{"gainDbi":12}},
    "yagi-12dbi-vertical": {"type":"YagiAntenna","label":"12 dBi Yagi (vertical)","params":{"gainDbi":12,"tiltDeg":90}},
    "dipole-hf": {"type":"WireAntenna","label":"Half-wave dipole","params":{"kind":"dipole","orientation":"horizontal","heightM":10,"ground":"land"}},
    "whip-vertical": {"type":"WireAntenna","label":"Vertical whip","params":{"kind":"monopole","orientation":"vertical","heightM":1.5,"ground":"land"}},
    "mast-vertical": {"type":"WireAntenna","label":"Vertical mast","params":{"kind":"monopole","orientation":"vertical","heightM":25,"ground":"perfect"}}
  },
  "sites": {
    "ridge-north": {"name":"North ridge tower","latDeg":46.8,"lonDeg":-121.9,"heightM":1450},
    "ridge-south": {"name":"South ridge tower","latDeg":46.45,"lonDeg":-121.7,"heightM":1210},
    "valley-town": {"name":"Valley town","latDeg":46.55,"lonDeg":-121.4,"heightM":310},
    "hill-repeater": {"name":"Hill repeater","latDeg":46.62,"lonDeg":-121.78,"heightM":780},
    "harbor": {"name":"Harbor","latDeg":47.25,"lonDeg":-122.45,"heightM":6},
    "inland-station": {"name":"Inland station","latDeg":45.6,"lonDeg":-120.2,"heightM":520}
  },
  "bands": {
    "mf-broadcast": {"name":"Medium-wave broadcasting","fromHz":526500,"toHz":1606500},
    "hf-80m": {"name":"HF 80 m","fromHz":3500000,"toHz":4000000},
    "hf-40m": {"name":"HF 40 m","fromHz":7000000,"toHz":7300000},
    "hf-20m": {"name":"HF 20 m","fromHz":14000000,"toHz":14350000},
    "vhf-fm": {"name":"VHF FM broadcasting","fromHz":87500000,"toHz":108000000},
    "vhf-2m": {"name":"VHF 2 m","fromHz":144000000,"toHz":148000000},
    "uhf-70cm": {"name":"UHF 70 cm","fromHz":420000000,"toHz":450000000},
    "cellular-900": {"name":"Cellular 900 MHz","fromHz":880000000,"toHz":960000000},
    "ism-2.4g": {"name":"ISM 2.4 GHz","fromHz":2400000000,"toHz":2483500000},
    "fixed-6g": {"name":"Fixed service 6 GHz","fromHz":5925000000,"toHz":6425000000},
    "fixed-11g": {"name":"Fixed service 11 GHz","fromHz":10700000000,"toHz":11700000000},
    "fixed-18g": {"name":"Fixed service 18 GHz","fromHz":17700000000,"toHz":19700000000}
  },
  "faults": {
    "lna-degraded": {"role":"lna","param":"nfDb","value":9,"note":"The first amplifier is much noisier than it should be."},
    "lna-gain-low": {"role":"lna","param":"gainDb","value":6,"note":"The first amplifier has lost most of its gain."},
    "transmit-weak": {"role":"tx","param":"powerDbm","value":-10,"note":"The transmitter puts out far too little."},
    "dish-mispointed": {"role":"rxant","param":"pointingErrorDeg","value":3,"note":"The receive dish is not pointed at the other end."},
    "path-extra-loss": {"role":"path","param":"gasDb","value":20,"note":"Something in the path costs 20 dB more than it should."}
  }
});
