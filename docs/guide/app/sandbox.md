# RSL Sandbox

Build a signal chain from blocks: sources, converters, amplifiers, antennas, propagation paths, a modem and
more. Wire them together, change their settings, and look at the signal at any point.

You can learn how gain, loss and noise add up along a chain, what a mixer does to frequencies, how a satellite
or terrestrial link is budgeted, and how a frequency reference ties a station together.

[Open it in the browser](https://anonoei.github.io/RSL/sandbox.html), or [build it](../../../README.md#install) and open `bundles/sandbox.html`. The page is one
file: nothing is installed and it needs no network once loaded.

## First walkthrough
1. Pick the **Scenario** called **Modem link** at the top: data goes through a modem, a noisy channel and a receiver.
   Its task is to get the bit errors to 0 without changing the channel.
2. Click **Bit errors** on the canvas and watch the bit error ratio and the bad frames.
3. Click **FEC encoder** (forward error correction) and choose a code under **Forward error correction**. Compare codes until the task
   reports that it is solved. Some codes repair scattered errors but not long runs of them.
4. Click other blocks to see what goes into each and what comes out. **↶** undoes a change.

Then try **Satellite link (bent pipe)** and follow the level from block to block.

## Terms
| Term | Meaning |
|---|---|
| Block, wire, graph | a processing step, a connection from one block's output to another's input, and the whole set-up |
| Scenario | a prepared graph, sometimes with a task and a goal |
| Spectrum | power against frequency |
| IF, RF | intermediate and radio frequency |
| C/N | carrier-to-noise ratio, in dB |
| Reference | the 10 MHz signal that a station's units take their frequencies from |

## Contents
[Using it](#using-it) · [Scenarios](#scenarios) · [Station reference](#the-station-reference-gps-10-mhz) ·
[Sharing a graph](#sharing-a-graph) · [Goals](#goals) · [Keys](#keys) · [Your own content](#adding-your-own-content) ·
[For instructors](#for-instructors)

## Using it
The switch in the header, **Basic**, **Advanced** or **Expert**, sets how much is shown ([Levels](#levels)). A scenario
usually starts at Basic.

- Pick a **Scenario** at the top, or start from **Empty canvas**.
- Add a block from **Blocks** (there is a search box). Drag from a round port to another block to wire them.
- Click a block to see what comes out of it, with its readings, and to change its settings. From Advanced, **Into the
  block** shows what goes in, and the **Whole graph** plots show the graph's own input and output.
- On a spectrum, click for a **marker** (a second gives the difference, a third removes them) and double-click to
  **hold** the largest and mean values.
- A block that puts out a waveform also has, from Advanced, a **waterfall**: the spectrum of one short piece of the
  signal after another, newest at the top, lighter where there is more power.
- An **Equalizer** that is on also has its taps and its gain across the band (from Advanced) and its group delay (at
  Expert): what it has adapted to, which is the opposite of what the path did.
- From Advanced, a block with a power also has a **level diagram**: the power after each block from the start of the
  chain to this one, one row each, so that gains and path losses can be added up. An amplifier also has its **AM/AM**
  and **AM/PM** points: output power and added phase against input power.
- From Advanced, a block of **bits** also has the spectrum of the bit stream and its run lengths (at Expert its
  autocorrelation), which show whether the bits look random; and a receiver block, the error counter or a decoder has
  the history of what it has been doing: loop estimates and errors, gain, and errors in each frame. Constellations of
  symbols show the ideal points when the graph uses the link format.
- From Advanced there are also: the **delay** after each block (filters and propagation); the computed spectrum taken
  apart into **signal, distortion and noise**; a **terrain path** seen from the side, with its first Fresnel zone and
  obstacle; and the **latency and loss** history of the packet meter and deframer. A mixer or modulator with I/Q flaws
  has its carrier leak and image named on the spectrum. A decoder shows its LDPC iterations, and at Expert the parity
  checks left after each one, the Viterbi survivor paths or the CRC register; carrier recovery shows, at Expert, the
  phase noise of the link.
- At Expert, **All blocks** has a small plot of every block, which you can click to choose it, and **All readings**
  lists every reading and shown true value.
- **Remove** (or the Delete key) removes the selected block or wire. **Tidy** lays the graph out again and **Fit** brings
  it into view.
- **Right-click** a block, a wire or the empty canvas for a menu: duplicate, disconnect, rename, remove, fold a group,
  or add a block or equipment at that spot (placed there unwired).
- **↶** and **↷** (Ctrl+Z, Ctrl+Shift+Z) undo and redo changes to the graph and its settings; loading a scenario starts
  the history afresh. Blocks can be copied, pasted and duplicated, within what the scenario allows.
- **Keep a copy** keeps a copy of the present set-up for comparison, and **Remove copy** takes it
  away. **Passband waveform** shows the signal on a scaled carrier.

Problems with the graph (a missing input, a wrong kind of signal) are reported below it. Changing a setting of the modem
link (modulation, code, frame size) builds the graph again, since every block has to start over on the new frames.

The digital up-converter, DAC and ADC put out a **real** IF signal. Filters, cables, attenuators and other passive parts
take it as it is. Amplifiers, mixers, frequency converters and the other blocks whose model needs I and Q refuse it, so
bring it back with a **Digital down-converter** first.

Drag a panel by its title bar onto another to share its place as tabs, or onto an edge to split it into columns or
rows; drop it on the gap under a row to give it a row of that width. Drag the dividers to resize. **Layout** in the header hides and shows panels and resets the arrangement.

## Scenarios
- **Satellite:** the whole bent-pipe link, the transmit path, the uplink and the receive path.
- **Modem:** a modem link, DVB-S2 code rates, interference and framing.
- **Station:** a lost reference, reference wiring and a black box.
- **RF and propagation:** mixer products and folding, a VHF/UHF link over ground and HF skywave.
- **Links:** six terrestrial links, described below, and an empty canvas.

## The station reference (GPS, 10 MHz)
The **Station reference** blocks stand for the reference input of a modulator, up-converter (BUC), LNB and demodulator. Put one
where the unit is in the path. A **Frequency converter** takes the reference too, when its **10 MHz reference** setting
is external or unconnected.

- Each such block shows a lamp: green when locked, amber in holdover or on a free-running source, red without a
  reference. Hover over it, or select the block, to read the state.
- The station's own 10 MHz source is set under **Station reference** (click an empty part of the graph, or any block that
  uses it): GPS-disciplined, a free-running oscillator or off, the GPS antenna, and the time in holdover. It changes
  while the graph runs.
- A unit without a reference runs on its own oscillator, which moves the signal, or mutes. Set the error and the choice
  in the block.

These blocks move the frequency and sample timing, and can add phase noise, drift and spurs; the modulator and
demodulator also have I/Q imbalance and a carrier leak or DC offset. All of those are off until set. They add no gain or
noise. The spectrum-only view shows the shift, muting, phase noise, spurs and I/Q flaws, not the sample timing or drift.
The values are illustrative.

### Bands and transponders
**Band** is a stretch of spectrum with several signals in it. **Random signals** draws that many from the **Seed** (0 for
none), and **Add signal**, under **Listed signals**, places others by hand: QPSK, AM, FM or a tone, each with its offset,
width and power, steady, bursting or wandering.

**Transponder** is a satellite's bent pipe. Its signals are set as a band's are, both optional: **Random signals** (0 for
none) and listed ones. Their power is at the transponder's input, where 0 dBm saturates it. The receiver's noise comes
out across the channel as a pedestal, whether or not anything is on it. A wire into it is an uplink, which
has to be sampled at the transponder's **Sample rate** and sit at its downlink frequency plus **Uplink minus downlink**
(14.1 GHz as it starts).

### Interference and packets
A **Jammer source** or **Add jammer** (added to the signal that passes, at its own sample rate and center
frequency, so it can sit ahead of any receiver) makes band-limited noise, a swept carrier or a pulsed carrier at the power it
has while on. Noise raises the floor in its band; a swept or pulsed carrier hits for part of the time, in bursts.

A **Packet source** sends numbered packets (flag, sequence number, payload, CRC-16) and a **Packet meter** counts what
reaches the end of the link: intact, damaged (bad CRC), lost (a sequence number that never turned up), the loss ratio and the
latency, with the propagation delay the signal carries included. One wrong bit spoils a packet; lost frames lose several.
The meter's counts start again when a setting changes, as the error meter's do. The "Interference" scenario asks for a
link that survives bursts of a pulsed jammer, which takes error correction and an interleaver together.

### Encapsulation
An **Encapsulator** puts numbered packets (a sequence number and a payload) into frames of one of six formats, and the
**Deframer** at the far end takes them apart. It has to be set up like the encapsulator.

| Format | What it adds | What it can check |
|---|---|---|
| HDLC | 0x7E flags, address, control, a 0 after every five 1s, FCS-16 or FCS-32 (or none) | the FCS; seven 1s abort a frame |
| PPP in async framing | 0x7E flags, byte escapes (0x7D, XOR 0x20), FCS-16 | the FCS; needs the byte alignment the flag gives |
| SLIP | 0xC0 END bytes, escapes | nothing: damage shows only as a wrong packet |
| Ethernet | preamble, start delimiter, addresses, length, padding to 46 bytes, FCS-32 | the FCS |
| MPEG transport stream | 188-byte packets from a 0x47 sync byte, null packets as idle | the sync byte only |
| ATM | 53-byte cells with a header check (CRC-8), idle cells | the header only |

Formats without a check (or with one that covers only the header) let damaged payloads through: the deframer counts them
as "passed the check, but wrong", because it knows what was sent. Its other readings: frames seen, intact, rejected (the
check failed), aborted, lost (a sequence number that never turned up), the loss ratio and the latency. The "Framing"
scenario has a deframer that does not match its encapsulator.

### DVB-S2 codes
The link's code can be a DVB-S2 code (**dvbs2 normal 1/2** ... **dvbs2 short 8/9**): a BCH code outside, an LDPC code inside, on
normal frames (64800 bits) or short ones (16200 bits). The data bits per frame are the code's own (the BBFRAME); the CRC
setting does not apply. The decoder is soft; a frame that it cannot repair counts as failed, and a code is either working or
not within a very few dB (the "waterfall"). Normal frames take several times longer to decode than short ones. The
"DVB-S2 code rates" scenario asks for the rate that carries the most data and still holds at its noise. Not modeled:
the BBHEADER, physical-layer header, pilots and scrambling, the 8PSK bit interleaver, and APSK.

### Links from files
A link file describes a link in a few lines: the transmitter, the transmit antenna, the path (and any fading or atmosphere
block after it), the receive antenna, an optional first amplifier, and the carrier-to-noise ratio the student has to reach.
Open it like a scenario file (or paste its text); the sandbox builds the graph, sets the goal and locks what the file says.
More in a file:
- **relays**: more legs, each ending at a relay (an amplifier) that sends the signal on over its own path; the goal is read
  at the last receiver.
- **catalog parts**: an antenna by name (`"ref": "antenna:dish-1.2m"`, with settings of its own on top), a **band** (the
  carrier has to be inside it), **sites** (the distance between two places, and their heights, for the first leg) and
  **faults** (`lna-degraded`, `lna-gain-low`, `transmit-weak`, `dish-mispointed`, `path-extra-loss`, or any block, setting and
  value) that are on when the student gets the link. The names are in `content/catalog.js`; the sites are fictional.
A path's **Atmosphere** block can take its rain and gas loss from climate maps (derived from the ERA5 reanalysis) for a catalog site
(`"climate": { "site": "harbor", "elevationDeg": 30, "percent": 0.1 }`): rain rate, rain height and water vapour of the region, by
P.618 and P.676. A wire or Yagi receive antenna can add **atmospheric noise** (lightning, below 30 MHz) for a place, month and hour.
The built-in links are a microwave hop in rain, a handheld and a repeater, a shortwave circuit, a medium-wave ground wave,
a cell site in a city and a two-hop link with a fault; none is about satellites. The goal reading "carrier / noise" is the
signal and the noise in one symbol rate (or the bandwidth set in the goal editor) at a block's output, from the analytic
spectrum; it reads nothing where no signal arrives.

### Equipment and black boxes
Under **Equipment (ready-made)** in the palette are a modulator, a demodulator, an up-converter (BUC), a low-noise block (LNB)
and a repeater (transponder). There is also a whole satellite link in pieces: a transmit modem, transmit path, uplink,
satellite (bent pipe), downlink, receive path and receive modem. Add them in that order, each with the one before it
selected, and they chain into a link that decodes. (The receive modem has an error meter only if a transmit modem is
already there to compare with.) Selecting any block of a piece of equipment (or its folded box) also shows the settings of the **whole unit** under the
block's own: the receive modem's carrier frequency, sample rate, channel bandwidth and so on. Setting one sets the parts
it stands for. The modulation and coding are the link's, shared by the whole graph.

The **Low-noise block (LNB)** and **Block up-converter (BUC)** blocks under **Converters** model the two outdoor units
as one block each. Some of each one's local oscillator can leak to its output (**LO leakage at output**): the BUC's
does as it comes, the LNB's when set.

As in a small satellite station, modems and outdoor units meet at **L band**, 1.2 GHz by default. A modem makes or
digitizes a 70 MHz IF inside and converts it to or from L band. The BUC takes L band up to 14.25 GHz, and the LNB brings
11.95 GHz down to L band. A carrier that misses a band-pass filter, such as a 70 MHz signal fed to the BUC, is reported
below the graph. The receive modem samples at 40 MHz, which suits the transmit modem's default link: if you change the
modulation, the code or the bit rate, set the **ADC**'s sample rate (a setting of the whole unit) to the new signal's;
the down-converter follows. Units that need a 10 MHz reference are wired to one **10 MHz reference** source.

Each is an ordinary chain of blocks in a group of its own, placed after the selected block; open it to see the parts, or
fold it (**⤡ fold** on the frame, **⤢** on the box) into one box. Folding only changes what is drawn: every part still
runs.

An instructor can **seal** a group (the tick under a block of the group): it is folded, students cannot open it, and no
setting, reading, plot or true value of its parts is shown to them except the items the instructor chooses to show, which
they reach by clicking the box. Sealing and folding travel in the scenario link and file. The "Black box" scenario is an
LNB that is sealed apart from its 10 MHz setting.

### Station wiring
A scenario can distribute the 10 MHz by wire. A **10 MHz reference source** (GPS-disciplined or free-running, with an output
level and a switch) feeds a **10 MHz distribution amplifier** (gain or loss, power), and a unit that needs a reference
takes it from the green diamond at the top of its block (frequency converters, the modem's reference units, DACs, ADCs and the digital up- and down-converters have one; a converter's sample clock then follows the reference's error). Once a scenario has a reference source, every unit that follows
the reference takes it from its wire, and a unit with none has none: it runs on its own oscillator or mutes. A reference
too weak for a unit (below its lowest level) counts as none.

A **DC supply** (voltage, current limit) and a **Bias-T** put power, the 10 MHz and a 22 kHz tone on the coax that carries
a signal; a **DC block** takes them off. A frequency converter set to **Power: coax** runs from the cable: it is off below
its voltage window or when the supply's current limit is too low, and it is **damaged**, until an instructor clears the
setting, if the voltage is far too high or the wrong way round. With **10 MHz reference: coax** it locks to what the cable
carries, and with the tone on it uses its high-band LO.

### Oscillators and clocks
Frequency converters, mixers, ADCs, DACs and the digital up- and down-converters have the same oscillator settings:
**error** (ppm), **drift**, **phase noise** (PLL or DRO) and one **spur**. On a converter or DAC they act on its sample
clock. Every converter has its own oscillator, so up-converting and down-converting add their noise.
Instructors can lock the station settings with the other locks.

### Oscillators as blocks
Under **Oscillators and power** there are three blocks that put out an oscillator, not a signal:

| Block | Is |
|---|---|
| **Local oscillator / synthesizer** | a frequency with the oscillator settings above; its flaws are off until set |
| **Clock generator** | the same, for a sample clock |
| **PLL** | takes a reference oscillator and multiplies it up to its output frequency |

Units with an oscillator have a second kind of port, a diamond at the top of the block. Drag from an oscillator's diamond
(right side) to it. Oscillator wires are dashed and do not join signal ports: a wire ending on the wrong kind is refused.

- A local oscillator goes to a mixer, frequency converter or digital up- or down-converter, and drives **one**. A clock
  generator goes to ADCs and DACs, **any number**, which then see the same timing error.
- Wired, the oscillator **replaces** the unit's own: its frequency is the LO frequency, and its error, drift, phase noise
  and spurs are the unit's. The unit's own oscillator settings are dimmed (**unused**). A converter or DAC takes a
  clock's error, drift, noise and spurs scaled to its own sample rate, and keeps its own nominal rate. Delete the wire
  and the unit's own oscillator is back.
- A **PLL** is locked while a reference oscillator is wired to it, and shows a lamp. Inside its loop bandwidth its output
  carries the reference's error and noise, multiplied up (20 log10 of the ratio of the frequencies, as for a locked LO);
  outside, its own oscillator's. Without a reference it is unlocked and runs on its own. One reference oscillator can
  feed several PLLs. A PLL's output drives one mixer or converter, or any number of ADCs and DACs, and can be another
  PLL's reference; a loop of oscillators is refused.
- The oscillator type of the three blocks also offers a good 10 MHz **OCXO**, for a reference.
- The oscillator's true value, its frequency error now, can be shown to students like any other (see **What students
  see**).

### Noise
Every lossy part adds the thermal noise of its loss, T = T_phys (1 - 1/L) at its output: cables, attenuators, couplers,
splitters, combiners and band filters (set a filter's **physical temperature** to 0 for an ideal, noiseless loss). A
**mixer** is a passive: its noise figure is its conversion loss unless you untick **noise figure equals the conversion
loss** and set one, and it adds T0 (F - 1) times its conversion gain to each wanted product (sum and difference), not to
leakage and spurs. Where bands add (they share a window), their noise temperatures add, as their noise powers do.

Bands add only when they share a window: the same center, rate and orientation. Two bands that cover some of the same
frequencies in different windows are not added where they overlap; each is marked as an estimate (**approx**) that says so.

### ADC and DAC flaws, and what cures them
The **DAC** and **ADC** have the settings below. All are off until set, so a converter is as it was. The sample path and the
spectrum path agree, or the spectrum says (**approx**) where it assumes something the samples do not.

| Setting | Does |
|---|---|
| **Resolution** | down to 1 bit |
| **Input noise** (LSB) | white noise ahead of the quantizer; the effective number of bits follows |
| **Integral** and **differential nonlinearity** | an S-shaped curve, which makes odd harmonics, and random code widths whose running sum bends the curve (to 16 bits) |
| **Dither** | rectangular, triangular or high-pass (shaped) noise added ahead of the quantizer, so that the error stops following a small signal: spurs become a flat floor. It adds noise unless an ADC **subtracts it again** |
| **Noise shaping** (order 0 to 3) | pushes the quantization noise to high frequencies by (1 - z^-1)^L. **Delta-sigma** makes it a true integrator loop of order 1 or 2, which works with one bit |
| Oversampling | run the converter at a multiple of the band you want and decimate: the noise in the band falls 3 dB for each doubling |
| **Time-interleaved channels** (ADC) | channels with their own offset, gain and timing put lines at multiples of Fs/M, and copies of the signal around them (timing skew grows with the signal's frequency). **Calibrate** removes a set number of dB |
| **Unit element mismatch** (DAC) | bends the transfer curve (to 10 bits); **dynamic element matching** (random, or data-weighted, which also shapes the noise) turns that into noise |
| **Predistort** (DAC) | picks the code whose real level is nearest the wanted one, from the measured table |
| **Inverse-sinc** (DAC) | an equalizer that flattens the hold's droop |
| **Output mode** (DAC) | *mix* gives the output pulse of a mix-mode DAC, which peaks in the second Nyquist zone (a real IF signal only) |
| **Gain ranging** (ADC) | attenuates in steps ahead of the converter when the input nears full scale, quickly at first and giving the range back after a quiet spell, and restores the gain in the digits: no clipping, more noise |

The **Predistorter** linearizes an amplifier described by its own copy of the amplifier's settings (set them to match the amplifier it feeds). The **Memory polynomial** takes three taps of memory and orders 1 and 3 as settings. The **Open-loop power control** raises the level by the fade expected at its own frequency, scaled from a fade measured at a reference frequency, which is a setting.

Station parts are ordinary blocks: the **Band filter** has a response setting (band-pass, low-pass, high-pass or band-stop for a transmit-reject filter); the **Isolator**, **Circulator** and **RF switch** are passives (the circulator's and the switch's unwanted input leaks through at its isolation, as a diplexer's transmitter does); the **Phase shifter** turns the carrier's phase; the **Dummy load** returns only its own thermal noise; and the **Low-noise amplifier**, **Solid-state power amplifier**, **Traveling-wave tube amplifier** and **Limiter** are amplifiers with the settings of that kind of part.

Under **Measure**, the **Power meter** and **Frequency counter** pass the signal on unchanged and show what an instrument would: the meter cannot read below its floor and is out by its accuracy; the counter's reading is as good as its timebase (set its error in ppm) and gate time. For a spectrum analyzer's limits, put an Attenuator and an Amplifier with the analyzer's noise figure ahead of a plot.

The **Crest factor reduction** block clips the peaks of a signal to a power limit and filters the regrowth, in a few rounds.
The static error and the clipping on the spectrum are estimates from the Gaussian or single-carrier signal, spread flat.

## Sharing a graph
A graph with its scenario is plain data. **Import…** reads a scenario file (students have it from Advanced). In instructor mode **Export
.json** saves one, and **Copy student link** puts the whole scenario, compressed, in the part of the address after `#`.
A shared or imported scenario stays through a reload; changes a student makes to it do not.

## Goals
A goal is a list of conditions that all have to hold for a length of simulated time:

| Condition | Met when |
|---|---|
| reading | a block's power, peak-to-average ratio or MER is above or below a value |
| error ratio | an error meter counts no more than the ratio, over at least the goal's number of bits, with none lost |
| frame sync locked | the synchronizer has the frames |
| signal passes through | there is a route between two blocks, and every route goes through the named ones |
| input comes from | a block's input is wired from the named block |
| setting is one of | a block, link or reference setting has one of the values |
| 10 MHz locked | the unit is locked to the station reference |

Give a goal conditions about the path as well as the result: an error ratio alone is met by wiring the data source
straight into the meter.

An error ratio is counted from the last change. Errors in the first quarter of the bits asked for, while the receiver
pulls in, start the count again; later ones fail it until a setting changes or the graph is restarted.

## Keys
Press `?` on the page for this list.

| Key | Does |
|---|---|
| ← → | previous or next block, in signal order |
| S | go to the block's settings (Tab moves between them, arrows adjust) |
| Enter | on a slider's value: type a number |
| Esc | leave a setting, or cancel typing |
| Del | remove the selected block or wire |
| Ctrl+Z | undo |
| Ctrl+Shift+Z, Ctrl+Y | redo |
| Ctrl+C, Ctrl+V | copy the selected block or folded group, and paste it |
| Ctrl+D | duplicate it |
| Space | pause or run |
| + - | faster or slower |
| P, U | keep a copy, remove it |
| W | passband waveform |
| F | fit the graph in view |
| O | show or hide the whole-graph plots |
| B | show or hide the sidebar |
| H | open the next hint |

A key whose control is not shown at the current level does nothing.

## Adding your own content
The scenarios, links and catalog parts come from content files, which you can add to without building anything. A content file is one call with a JSON
object; comments may only be on lines of their own:

```js
rsl.content.add({
  "antennas": { "dish-2.4m": { "type": "Antenna", "label": "2.4 m dish", "params": { "diameterM": 2.4, "efficiency": 0.65 } } },
  "links": [
    { "id": "my-hop", "title": "My hop", "task": "Reach a carrier-to-noise ratio of 20 dB.",
      "tx": { "carrierHz": 11e9, "symbolRate": 10e6, "powerDbm": 10 },
      "txAntenna": { "ref": "antenna:dish-2.4m" },
      "path": [{ "type": "FreeSpacePath", "params": { "distanceM": 40000 } }],
      "rxAntenna": { "ref": "antenna:dish-2.4m" },
      "lna": { "gainDb": 25, "nfDb": 2.5 }, "requiredCnDb": 20 }
  ]
});
```

Save it as a `.js` file and press **Load content**. The file is read as text and never run; if anything in it is wrong,
nothing of it is added and the message names the entry. A plain `.json` file with the same object works too. An entry with
the `id` or name of one that is there replaces it. What you load is kept until the page is closed or reloaded (a link with
`?scenario=` cannot name it). The sections are `antennas`, `sites`, `bands`, `faults` (parts by name), `links` (link files, as above) and `scenarios` (scenario
files, as the page saves them); a link can use a part of the same file. The built-in files, in `content/`, are examples to copy from. With the source code
you can also edit them and reload the page; `npm run bundle` puts them into the single-file pages.

## For instructors
Open the page with `?instructor=1`. The page then looks as a student's does, with an instructor's bar:

| Control | Does |
|---|---|
| **Reset to lesson start** | restores the scenario as it was opened |
| **Edit what students get** | shows the scenario's text and goal, the palette, the lock, highlight and seal ticks, and **Students see** |
| **Preview as student** | applies the locks, hidden items and level cap, as a student would have them |
| **Start at** | the level the student link and exported file open at |
| **Students may go up to** | the highest level a student can switch to |
| **Copy student link**, **Export .json** | hand the scenario out |

With **Edit what students get** on you can write the task, hints and a goal, lock blocks or single settings,
choose what students see, star blocks, limit the palette, and choose what students may change: everything, settings
only, or nothing (watch only). A block wired to a locked block cannot be removed. The layout of the page can be made
part of the scenario. Copying a link warns if the scenario is already solved.

### What students see
Outside the preview you always see everything. With **Edit what students get** on, under a selected block, **Students see** has a tick for each of its settings, its reference
lamp, the plots of what comes out and goes in, and its true values; **Hide all** takes everything away, and single items
can be ticked back. With no block selected it covers the graph's input and output columns (their plots and readings),
the link settings and the station reference.

- Settings, readings and plots are shown unless you untick them. **True values**, such as an oscillator's frequency
  error now, are hidden unless you tick them.
- A hidden item is simply not there for students, and a hidden setting cannot be changed. Only a block hidden as a whole
  says that something is hidden.
- Hiding is local. A block's hidden output spectrum still shows as the next block's input, as it would to anyone
  measuring there: untick that block's input plot too. The columns' plots and readings have their own ticks.
- Plots and readings are listed once the graph has produced them.
- If a block from which you hid something cannot run, students are told only that, since its message could name what
  is hidden.
- Hiding does not change how a goal is judged, and is separate from locking. The choices travel in the student link and
  the scenario file.

Locks and hidden items guide a class but are no access control. A student link made from a file on your computer only works for students
who open the same file: give them the file and the part of the link from `#` onwards, or export the scenario and have
them import it.

### Levels
| Level | What is on the page |
|---|---|
| Basic | the task, the block settings, the graph, the plots into and out of the selected block, its readings, and **Whole graph** |
| Advanced | **Blocks** wherever they can be added, the other plots and readings, the **Time**, **Updates** and compare controls, **Import…**, **Load content** and **Keys** |
| Expert | the same, packed more tightly, with **All blocks** and **All readings** |

A higher level only adds. At Basic, **Blocks** is still there on the empty canvas, and in a scenario that lets blocks be
added and has a goal or a palette of its own. A setting that the scenario sets, locks or has in its goal, or that was changed from its starting
value, is shown at any level, as is an item listed in `show`. True values have no level. **Students see** lists what is
on the page at the current level.

Students start at the scenario's level (Basic if it sets none) and may go up as far as Expert. To hold a class at one
level, set **Students may go up to** to it. In the address, `&level=advanced` sets where the page starts and
`&max=advanced` how far it goes. Like the locks, the cap guides a class and is no access control. In a scenario file,
`"level"`, `"maxLevel"` and `"levels"` (which moves single items) are in `policy`; a link file takes `"level"` and
`"maxLevel"`.
