// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Lessons of the antenna controller.
rsl.content.add({
  "lessons": [
    {
      "id": "free",
      "level": "advanced",
      "title": "Free practice",
      "tab": "antenna",
      "task": "A station with a random sky. Select a satellite, point at it, peak it and, if you like, transmit."
    },
    {
      "id": "find",
      "title": "Find the satellite",
      "tab": "antenna",
      "task": "The antenna is pointed somewhere near the satellite, but not at it. Drive it onto the selected satellite, so that the beam is within half a beamwidth.",
      "background": "The controller knows where each satellite should be from its ephemeris, but the mount has installation errors that it does not know about, so the target can be a fraction of a degree off.",
      "hints": [
        "Use Drive to target to slew to the ephemeris position.",
        "Watch the beacon receiver. The level should rise towards the dashed predicted line.",
        "If the beacon is still low, jog by small steps in azimuth and elevation."
      ],
      "lock": [
        "band",
        "seed",
        "site",
        "dish",
        "uplink"
      ],
      "highlight": [
        "controller",
        "beacon"
      ],
      "goal": {
        "conditions": [
          {
            "kind": "offAxis",
            "beamwidths": 0.5
          }
        ],
        "holdS": 3
      }
    },
    {
      "id": "peak",
      "show": ["routines"],
      "title": "Peak the antenna",
      "tab": "antenna",
      "task": "Peak the antenna on the satellite: get the beam center to within a tenth of a beamwidth.",
      "background": "Gain falls off quickly beyond the half-power point. A tenth of a beamwidth costs about 0.1 dB, and the transmitter interlock only allows transmitting when the antenna is at its stored peak.",
      "hints": [
        "Acquire drives to the satellite and searches for its beacon. Step-track then refines the peak with small moves.",
        "Try it by hand first: jog until the beacon stops rising, then back off.",
        "A larger dish has a narrower beam, so it is harder to find and to hold."
      ],
      "settings": {
        "wind": 1
      },
      "lock": [
        "band",
        "seed",
        "site",
        "uplink"
      ],
      "highlight": [
        "controller",
        "beacon"
      ],
      "goal": {
        "conditions": [
          {
            "kind": "offAxis",
            "beamwidths": 0.1
          }
        ],
        "holdS": 5
      }
    },
    {
      "id": "polarization",
      "show": ["routines", "analyzer-more"],
      "title": "Optimize the polarization",
      "tab": "antenna",
      "task": "Turn the feed until it matches the satellite's linear polarization, to within one degree.",
      "background": "A linear feed that is rotated against the received wave loses cos²(error) of the signal, and it lets the opposite polarization in. That is cross-polarization interference.",
      "hints": [
        "Jog the polarization with [ and ], or use Optimize polarization.",
        "Look at port Y (cross-pol) on the analyzer. Its level falls to a minimum when the feed is aligned.",
        "The beacon on port X rises to a maximum at the same point."
      ],
      "select": "linear",
      "settings": {
        "wind": 0
      },
      "lock": [
        "band",
        "seed",
        "site",
        "dish",
        "uplink"
      ],
      "highlight": [
        "controller",
        "analyzer"
      ],
      "goal": {
        "conditions": [
          {
            "kind": "polarization",
            "deg": 1
          }
        ],
        "holdS": 5
      }
    },
    {
      "id": "access",
      "title": "Log in and drive",
      "tab": "antenna",
      "task": "The console is locked: nothing moves until an operator has logged in. Log in as an operator, then drive the antenna onto the selected satellite, to within half a beamwidth.",
      "background": "A real controller asks for a code before it lets anyone move the antenna or transmit, and some actions (resetting a tripped drive, leaving stow) take a supervisor's. Here the operator's code is 1234 and the supervisor's is 4321. Three wrong codes in a row lock the console for a minute.",
      "hints": [
        "The Operations panel has the login.",
        "Once you are logged in, Drive to target works as before."
      ],
      "ops": {
        "access": true
      },
      "lock": [
        "band",
        "seed",
        "site",
        "dish",
        "uplink"
      ],
      "highlight": [
        "operations",
        "controller"
      ],
      "goal": {
        "conditions": [
          {
            "kind": "loggedIn",
            "level": "operator"
          },
          {
            "kind": "offAxis",
            "beamwidths": 0.5
          }
        ],
        "holdS": 3
      }
    },
    {
      "id": "drive-fault",
      "title": "A drive has tripped",
      "tab": "antenna",
      "task": "The elevation drive has tripped, and the antenna will not move. Find out what is wrong, clear it, and put the beam onto the selected satellite, to within half a beamwidth.",
      "background": "A tripped drive, from a breaker or an overload, holds its axis still and raises an alarm until a supervisor resets it. The built-in test says which part has failed and what to do. The operator's code is 1234 and the supervisor's is 4321.",
      "hints": [
        "Run the self-test in the Operations panel.",
        "Resetting a drive takes a supervisor: log out and in again with the supervisor's code.",
        "The other axes still work; the elevation does not move until it has been reset."
      ],
      "ops": {
        "access": true,
        "faults": [
          "el-drive"
        ]
      },
      "lock": [
        "band",
        "seed",
        "site",
        "dish",
        "uplink"
      ],
      "highlight": [
        "operations",
        "controller"
      ],
      "goal": {
        "conditions": [
          {
            "kind": "faultsClear"
          },
          {
            "kind": "offAxis",
            "beamwidths": 0.5
          }
        ],
        "holdS": 3
      }
    },
    {
      "id": "beacon-fault",
      "show": ["routines"],
      "title": "The beacon receiver is offline",
      "tab": "antenna",
      "task": "Peaking finds nothing: the beacon level reads far below the prediction. Find the cause, clear it, and peak the antenna to within a tenth of a beamwidth.",
      "background": "The controller peaks the antenna on the beacon receiver's reading. When the receiver is offline it sees only noise, so the routines refuse to store a peak, and the transmitter's interlock, which watches the same reading, would mute a carrier. A restart takes about twenty seconds.",
      "hints": [
        "Run the self-test in the Operations panel.",
        "Restart the beacon receiver and wait for it to come back before you peak."
      ],
      "ops": {
        "faults": [
          "beacon-receiver"
        ]
      },
      "settings": {
        "wind": 1
      },
      "lock": [
        "band",
        "seed",
        "site",
        "dish",
        "uplink"
      ],
      "highlight": [
        "operations",
        "beacon"
      ],
      "goal": {
        "conditions": [
          {
            "kind": "faultsClear"
          },
          {
            "kind": "offAxis",
            "beamwidths": 0.1
          }
        ],
        "holdS": 5
      }
    },
    {
      "id": "stow",
      "title": "Stow the antenna in high wind",
      "tab": "antenna",
      "task": "The wind is rising and the controller warns of it. Put the antenna in its stow position, and leave it there.",
      "background": "A dish that is pointed at the horizon takes the wind on its whole face. Stowing points it straight up, where the load is least, and locks the drives and the transmitter until a supervisor leaves stow.",
      "hints": [
        "Select stow in the Operations panel's mode selector.",
        "The transmitter is inhibited in stow."
      ],
      "settings": {
        "wind": 4.5
      },
      "lock": [
        "band",
        "seed",
        "site",
        "dish",
        "uplink"
      ],
      "highlight": [
        "operations"
      ],
      "goal": {
        "conditions": [
          {
            "kind": "stowed"
          }
        ],
        "holdS": 3
      }
    },
    {
      "id": "uplink",
      "show": ["context"],
      "title": "Bring up a clean carrier",
      "tab": "transmit",
      "task": "Put up the assigned carrier, and only it, without any NOC violation: no mute, no intermodulation and no interference to the neighbors.",
      "background": "The network operations center limits what a station may radiate. Too much power compresses the transponder and the amplifier, and so creates intermodulation; too much cross-polarization interferes with the other polarization.",
      "hints": [
        "Peak the antenna first and press Mark peak, under the beacon receiver on the Antenna page. The interlock keeps the transmitter muted until you do.",
        "Set carrier 1 to Carrier mode with the assigned uplink frequency, symbol rate and power, then press Transmit.",
        "Changing a carrier while transmitting switches it off: tick it on again. If the transmitter is inhibited, find out why, then reset it."
      ],
      "settings": {
        "wind": 0
      },
      "lock": [
        "band",
        "seed",
        "site",
        "dish"
      ],
      "highlight": [
        "uplink"
      ],
      "goal": {
        "conditions": [
          {
            "kind": "carrier",
            "satellite": 0,
            "symbolRate": 1000000,
            "powerW": 2
          }
        ],
        "holdS": 10
      }
    }
  ]
});
