# RSL ACU

A satellite antenna controller simulator for training. Point a dish at randomly generated geostationary satellites,
peak and polarize it, transmit, and watch what each action does to the signal. ACU stands for antenna control unit.

You can learn why a computed pointing is not good enough, how an antenna is peaked on a beacon, what
polarization isolation is, and why an operator checks before transmitting.

[Open it in the browser](https://anonoei.github.io/RSL/acu.html), or [build it](../../../README.md#install) and open `bundles/acu.html`. The page is one
file: nothing is installed and it needs no network once loaded.

## First walkthrough
The switch **Basic | Advanced | Expert** at the top says how much of the console you see. At Basic only what the
lesson needs is there; see [Levels](#levels).

1. Pick the lesson **Find the satellite** at the top. The task card on the left says what has to be done.
2. Press **Drive to target**. The antenna slews to where the satellite should be.
3. Watch the **beacon receiver**: its level should rise towards the dashed predicted line.
4. If it is still low, jog by small steps in azimuth and elevation (the arrow keys) until the task card reports success.

[A first session](#a-first-session) goes on from there to peaking, receiving and transmitting.

## Terms
| Term | Meaning |
|---|---|
| Azimuth, elevation | the compass direction the dish points to, and its angle above the horizon |
| Beacon | a steady unmodulated signal from a satellite, used to aim at it |
| Peaking | adjusting the pointing until the received level is highest |
| Polarization | the orientation of the radio wave; the feed of the dish has to match it |
| Beamwidth | the angle over which the dish receives well; larger dishes have narrower beams |
| NOC | network operations center, which checks a transmission |

## Satellites in this simulator
The satellites,
operators and coverage are generated at random and do not describe real ones. Many values are chosen for training and
are not engineering data.

## Lessons
Pick a lesson at the top: **Free practice**, **Find the satellite**, **Peak the antenna**, **Optimize the
polarization**, **Log in and drive**, **A drive has tripped**, **The beacon receiver is offline**, **Stow the antenna in high wind**
or **Bring up a clean carrier**. The last one assigns a satellite, frequency, symbol rate and power in
the task card. The task card says when the goal has held long enough. A lesson can lock
settings (band, seed, site, antenna, rain, wind) and parts of the console, and mark parts worth a look.

At Advanced and Expert, **Time** in the header is how much simulated time passes in one real second, and **Updates** how often the console is
drawn.

## A first session
1. **Setup:** choose the band, site and antenna, or keep what the lesson starts with.
2. **Antenna:** pick a satellite, from the list or by clicking it in the **Sky** view. The controller shows the
   antenna's azimuth, elevation and polarization beside the target.
3. **Drive to target.** The target comes from the published ephemeris, and the mount has hidden heading, level and
   polarization errors, so you arrive off peak. On a large dish you may see nothing, or only a sidelobe.
4. Find the main lobe by jogging (arrow keys, `[` `]` for polarization, space stops, also while a control has the
   focus) while watching the beacon receiver, or run **Acquire**.
5. Peak azimuth and elevation (**Step-track**), then null the cross-polarized port (**Optimize polarization**).
   **Peak + pol** does both.
6. **Receive:** look at the spectrum. Between carriers each transponder shows its noise pedestal: tall on a 6.3 m dish,
   slight on a 1.2 m, and gone when you mispoint.
7. **Transmit:** the first carrier starts in a clear slot of the selected satellite until you set it up yourself
   (**Clear slot** finds one in the chosen transponder). Start low on power, press **Transmit** and read the NOC report.
   The transmitter stays muted until the antenna has been peaked (or **Mark peak** was pressed) on the selected
   satellite.

### Peaking needs a beacon
Step-track, Optimize polarization and Mark peak refuse a beacon that is more than 6 dB below its predicted level or lost
in the noise, and say so in the messages. **Acquire** also checks that the spectrum matches the satellite's published
carrier plan. At C band that needs a dish of 2.4 m or more: a smaller one cannot tell the satellites apart, and Acquire
confirms none.

### The transmit inhibit
While you transmit, the transmitter shuts off with an alarm if the beacon drops 3 dB below the peak, the mount leaves
the tracked position by half a beamwidth or the feed by 2 degrees, you drive the antenna (jog, go to, or start a peaking
routine), you switch the receive polarization (peak again afterwards), or you select another satellite. Find the cause,
press **Reset inhibit**, then **Transmit** again. Program track moves the antenna without tripping it. Changing a
carrier's frequency, power, mode or symbol rate switches that carrier off until you tick it **On** again.

[Instructor mode](#for-instructors) reveals the true off-axis angle, true satellite positions, mount errors and the dish pattern.

### Operations
The **Operations** card holds what an operator does around the controller. Where a lesson asks for it, the console is locked until
you **log in**: the operator's code is 1234 and the supervisor's is 4321 (practice, not security); three wrong codes in a
row lock it for a minute of simulated time. An operator can drive, run routines, transmit, acknowledge alarms, restart the beacon
receiver and run the self-test; resetting a tripped drive, resetting the transmit interlock or the transmit inhibit, and leaving stow
take a supervisor.

The **mode** is *standby* (the drives are off and the transmitter is held off), *manual* (jog and go to, no routines),
*auto* (everything; the default) or *stow* (the antenna goes to its stow position, straight up, and stays; the transmitter is held
off). **Alarms** are listed while their cause lasts: a tripped drive (the axis holds still until reset, the routines refuse, and a
transmitter on the air is inhibited), a beacon receiver that is offline (it reads only noise: peaking refuses, and the transmit
interlock mutes), a transmit interlock fault, the transmit inhibit, an axis at its limit, and high wind (a warning from wind
setting 4). **Ack** takes an alarm out of the way without clearing it. The **Self-test** says which part has failed and how to
clear it. An instructor puts faults on (and takes them off) from the same card, and a lesson can start with some.

## The console
The console has four pages (keys `0` to `3`; `tab=` in the address, and each lesson opens on its own). The bar under
the header switches between them, and beside the pages is what they share: the selected satellite, the receive
polarization, the transponder and the state of the transmitter. The task and the messages stay on the left. Away from
the Antenna page the bar also shows what the controller is doing, with a **STOP** button (and, in a wide window, the
antenna's position).

| Page | What is on it |
|---|---|
| Setup | Station settings (band, sky seed, site, antenna, rain, wind), antenna figures, satellite list, footprint |
| Antenna | Satellite list, sky, spectrum analyzer, antenna controller, and the beacon receiver or the beam close-up (two tabs of one panel) |
| Receive | Spectrum analyzer, receiver (constellation and link budget) |
| Transmit | Uplink carriers, spectrum analyzer, network operations (NOC) report |

The analyzer is the same one on every page that shows it, with the same settings. At Basic and Advanced the Antenna
page fits a desktop window without scrolling; a narrow screen puts everything in one column.

Each page is a layout of panels. Drag a panel by its title bar onto another to share its place as tabs, or onto an edge to
split it into columns or rows; drop it on the gap under a row to give it a full row. Drag
the dividers to change widths and heights (the plots and lists follow), and use the buttons in the title bar to fold,
maximize or hide it. **B** folds the sidebar away. The browser remembers each page's layout; **Layout** brings back a
hidden panel, and **Reset layout** the page's first arrangement. Dragging a panel does not work on touch screens.

## Analyzer and receiver views
The analyzer's **Show** switches between the spectrum and a **waterfall**, with the newest sweep at the top: watch a
carrier come on, or the whole band sink as you mispoint or add rain. On the spectrum, click for a marker, click again
for a second one with the difference, and click once more to take them away. Double-click to hold the largest and the
mean of the sweeps from then on; double-click again to let go. A changed port or resolution bandwidth starts both over.

The receiver's **Show** swaps the constellation for **Margin over time**: how many dB the selected signal is above what
its modcod needs, and the share of the time it was locked. Add rain or wind, or mispoint, and watch the fade.

## Levels
| Level | What is on the console |
|---|---|
| Basic | the pages the lesson works on; the satellite list, sky, position, drive, jog and stop, beacon receiver and Mark peak; the analyzer's center, span and auto level; the demodulator readings on Receive |
| Advanced | all four pages, **Operations**, **Messages**, the automatic routines, **Go to a position**, the **Beam close-up**, the whole analyzer bar (with the waterfall), the margin over time, receive polarization and transponder, the link budget, **Time**, **Updates**, **Keys** and **Load content** |
| Expert | every card of every page at once, with the beacon receiver and beam close-up both shown; the main area scrolls |

A higher level only adds. A part that a lesson highlights or needs is there at Basic too: **Operations** in the lessons
about logging in, faults and stowing, for example, or the routines in **Peak the antenna**. **Free practice** starts at
Advanced. A line under the task says how much more Advanced has. The `0` to `3` keys do nothing for a page that is not
offered.


## The sky view
The sky your station can use, in true azimuth and elevation: the geostationary belt arcing from horizon to horizon, with
the Earth below it. The dashed continuation of the belt is the part the Earth hides. The line from the antenna is its
pointing: upright toward the meridian (due south from northern sites, due north from southern), leaning as azimuth
changes, rising and falling with elevation, with the feed angle as a short bar at its tip. Hollow satellites have no
payload in the present band. Instructor mode adds the true pointing as a dashed line.

The mount turns only through the visible arc plus 10 degrees at each end (red dashed lines), so how far it can go depends
on the site. Moves beyond a limit stop there.

## Comparing antennas
Changing the antenna size keeps the azimuth, elevation, polarity, selected satellite, analyzer settings, clock and
weather, so the same spectrum can be seen through different dishes. The transmitter is switched off and the stored peak
is cleared. Changing band, site or sky seed starts afresh.

## Bands
**Ku** (linear polarization) and **C** (linear or circular, per satellite). A matching feed is fitted when you select a
satellite; pick another receive polarization to see what a mismatch costs. At C band the beam is about three times wider,
neighbors interfere more, rain matters less, and the L-band spectrum is inverted by the high-side LNB.

## Things to try
- Jog across a satellite slowly and watch the nulls and sidelobes go by. Compare 1.2 m with 6.3 m.
- Reverse an axis by a hair: the encoder moves but the antenna does not (backlash).
- Rotate the feed 8 degrees and watch the NOC's cross-pol isolation.
- Add a second CW carrier, raise the power, and find the products at 2f1 - f2 and 2f2 - f1.
- Raise the power until the transponder compresses the other carriers and their C/IM falls.
- Watch the constellation and demodulator margin as you mispoint, add rain, or move to a smaller dish.
- At C band, receive a circular satellite with a linear feed.
- Add rain or wind; program-track an inclined satellite at 30x.

## Keys
Press `?` on the page for this list.

| Key | Does |
|---|---|
| ← → ↑ ↓ | jog azimuth and elevation (hold to keep moving) |
| [ ] | jog polarization |
| Space | stop, wherever the focus is |
| 0 1 2 3 | the Setup, Antenna, Receive and Transmit pages |
| Tab | move between settings; arrows adjust a slider |
| Enter | press the focused button (hold it on a jog button) |
| Esc | leave a setting |

## Adding your own content
The lessons, sites and antennas come from content files, which you can add to without building anything. A content file is one call with a JSON
object; comments may only be on lines of their own:

```js
rsl.content.add({
  "sites": [{ "name": "Chile", "latDeg": -33.4, "lonDeg": -70.7, "altM": 520 }],
  "lessons": [
    { "id": "find-chile", "title": "Find the satellite from Chile", "task": "Get the beam within half a beamwidth of the selected satellite.",
      "tab": "antenna", "settings": { "site": "Chile" }, "lock": ["site", "uplink"],
      "goal": { "holdS": 3, "conditions": [{ "kind": "offAxis", "beamwidths": 0.5 }] } }
  ]
});
```

Save it as a `.js` file and press **Load content**. The file is read as text and never run; if anything in it is wrong,
nothing of it is added and the message names the entry. A plain `.json` file with the same object works too. An entry with
the `id` (sites: `name`, antennas: `diameterM`) of one that is there replaces it. What you load is kept until the page is closed or reloaded (a link with
`?scenario=` cannot name it). The sections are `sites`, `antennas` and `lessons`; a lesson can use a site or antenna of the same file. The built-in files, in `content/`, are examples to copy from. With the source code
you can also edit them and reload the page; `npm run bundle` puts them into the single-file pages.

## For instructors
Open the page with `?instructor=1`. The console then looks as a student's does, with an instructor's bar, and shows the
true off-axis angle, true satellite positions, mount errors, the dish pattern, fault injection and **Override
interlock**, which transmits regardless.

| Control | Does |
|---|---|
| **Reset to lesson start** | restores the lesson as it was opened |
| **Edit what students get** | shows the lock and highlight ticks on every panel and setting |
| **Preview as student** | applies the locks and level cap, and hides the true values, as a student would have them |
| **Start at** | the level the student link opens at |
| **Students may go up to** | the highest level a student can switch to |
| **Copy student link** | gives the address without the instructor flag, with a warning if the exercise is already solved |

URL parameters:
`?scenario=peak&tab=antenna&level=basic&max=advanced&set=wind:2,dish:3.8&lock=uplink&highlight=beacon&sat=S4&time=10&updates=12&instructor=1`.
The older `band`, `seed`, `site`, `dish` parameters and `rate` (now `time`) still work. In a content file a lesson can
set `level` (where it starts), `maxLevel` (the cap) and `show` (parts to have on the page at every level: panel names,
`routines`, `goto`, `analyzer-more`, `context`, `messages`).

Locks and level caps guide a class but are no access control: anyone can edit an address. If you hand out the page as a
file, give students the file and the part of the link from `?` onwards.
