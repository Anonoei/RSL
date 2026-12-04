# RSL Modem

Simulate a digital radio link one stage at a time: data bits, scrambler, forward error correction,
interleaver, framer, symbol mapper, pulse shaping, modem output (ideal, or a real signal at an intermediate
frequency), up-converter, power amplifier, channel, LNB (low-noise block, the receive down-converter), and the receiver
back to bits, where the errors are counted.

You can learn why data is scrambled and coded, how pulse shaping sets the bandwidth, how a receiver finds the
clock and carrier, and what noise, amplifier distortion and a missing frequency reference do to a link.

[Open it in the browser](https://anonoei.github.io/RSL/modem.html), or [build it](../../../README.md#install) and open `bundles/modem.html`. The page is one
file: nothing is installed and it needs no network once loaded.

## First walkthrough
The page opens on the lesson **Free exploration**.
1. Look at **Whole link**: the spectrum and constellation at the transmitter, in the channel and at the receiver.
2. Click **Channel** in the stage bar and lower **Es/N0 at saturation** to about 10 dB. Es/N0 is the energy of one symbol against the
   noise: the lower it is, the more the constellation spreads, until bit errors are counted.
3. Click **FEC encoder** (forward error correction) and choose **conv 1/2**, a convolutional code of rate 1/2. The errors stop; the
   data rate halves, because the symbol rate stays the same.
4. Press **Keep a copy**, change something else, and compare the two.

Then pick another lesson from the list at the top. [Lessons](#lessons) says what each one is about.

## Terms
| Term | Meaning |
|---|---|
| Symbol | what is sent in one step; it carries one or more bits |
| Constellation | the received symbols plotted as points; noise and distortion blur or bend it |
| Es/N0, Eb/N0 | energy per symbol, or per data bit, against the noise density, in dB |
| Waterfall | the spectrum of one short piece of the signal after another, newest at the top; lighter is more power. From Advanced, below the other plots of a waveform |
| Equalizer taps, gain and group delay | at the equalizer, while it is on: the weights it has adapted to, and what they do to each frequency, which is the opposite of what the path did. Taps and gain from Advanced, group delay at Expert, and the feedback taps if it has decision feedback |
| Pulses and transitions | at pulse shaping: one pulse per symbol and their sum, and the path the signal takes between symbols (also at the matched filter) |
| Decision regions and I histogram | at carrier recovery and the demapper: which point each symbol is taken for, the close calls, and how the I values spread about the thresholds. The tail past a threshold is the errors |
| Detector curves | at Expert, at timing and carrier recovery: what each loop's detector reads for every offset. A loop settles where the curve crosses zero going up |
| Frame | at the framer: how much of a frame is data, check bits, parity, sync word and padding |
| Q eye and power peaks | beside the I eye, and a curve of how often the power is far above its mean (CCDF), at pulse shaping and the amplifier. High peaks are what make an amplifier back off |
| Persistence and MER over time | at carrier recovery: where thousands of symbols fell, and how the modulation error ratio changes, which shows bursts of noise |
| Sync word fit | at frame sync: how well the sync word fits at each position. One tall peak each frame |
| Error timeline and bursts | at bit errors: where the wrong bits are and how long the bursts are, which is what interleaving is chosen against |
| Delay through the chain | at the matched filter: how late the signal is after each stage, from filters and the path |
| Matched filter at one instant | at Expert, at the matched filter: each input sample times its tap. Their sum is one output value |
| EVM of each symbol | at carrier recovery: how far each symbol fell from its point, one after another |
| Phase noise of the link | at Expert, at carrier recovery: the spectrum of the phase the loop applies, without the frequency offset |
| LDPC iterations and convergence | at the decoder, with a DVB-S2 code: how many iterations each frame took, and at Expert the parity checks still failing after each one |
| Viterbi survivors | at Expert, at the decoder, with a convolutional code: the best path into each state. Further back they merge, which is why the decoder can decide |
| CRC register | at Expert, at the decoder, with the CRC on: the register as each bit goes in |
| Scrambling bit by bit | at the scrambler: the data, the sequence it is combined with and what is sent |
| Two tones | at the amplifier: what two equal tones would give, and their third-order products, against input power. The products rise three times as fast |
| Frequency plan | at the converters, amplifier and channel, where the chain converts the signal: where it sits after each stage |
| Phase noise | at the converters: typical profiles of the kinds of oscillator, for comparison |
| Markers and hold | click a spectrum for a marker, and again for a second one with the difference; a third click removes them. Double-click to hold: the largest value at each frequency and the mean, until you double-click again |
| Measured BER | at bit errors, from Advanced: while you watch, a second copy of the link measures its error ratio at a row of Eb/N0 values, and the points fill in beside the uncoded theory. With coding on, the distance between them is the coding gain |
| Efficiency and the Shannon limit | at bit errors, with noise on: data bits per symbol against Eb/N0, with this link as a dot. Nothing can work to the left of the curve |
| MER | modulation error ratio: how close the symbols are to where they should be, in dB |
| IF, L band | intermediate frequency between modem and radio; L band is about 1 to 2 GHz |
| Backoff | how far below saturation an amplifier is run, to distort less |

## The screen
The switch in the header, **Basic**, **Advanced** or **Expert**, sets how much is shown ([Levels](#levels)). A lesson
usually starts at Basic, and a line such as **19 more blocks at advanced** goes up a level.

- **Stage bar** (under the header): every stage in order, in the rows Transmit, Channel and Receive. A dashed stage is
  switched off. Click a stage to see its plots and settings.
- **Task:** what to do in this lesson, with background text and hints that open one at a time. It says when the task is
  solved. A lesson's conditions (frame sync, no errors in a stretch of bits, the settings the lesson is about) all have
  to hold in modem time; any change you make starts the check again. An error soon after a change, while the loops pull
  in, only starts the count again. A later one leaves the lesson unsolved until you change a setting or pick the lesson
  again.
- **Block settings:** the settings of the chosen stage. Click the value beside a slider to type a number.
- **Whole link:** spectrum and constellation at the transmitter output, in the channel and at the receiver, with the
  link figures, offsets and error counts. These stay in view whichever stage is chosen.
- **This block:** plots for the chosen stage.
- **All stages** and **All readings** (Expert): a small plot of every stage, which you can click to choose it, and every
  reading, signal level and shown true value in one list.

## Running
**Pause** stops the simulation. **Time** is how much modem time passes in one real second. It starts at 100 µs/s, slow
enough to watch the synchronizers pull in, or faster in lessons that have many bits to count. **Updates** is how often the model advances and the plots are drawn; it
changes how smooth the display looks and how much work the machine does, not what is simulated. If the machine cannot
keep up, the page says which time scale it manages. Some outputs, in particular the 140 MHz IF, take much more work than
the ideal one.

## Noise and amplifier backoff
The channel's **Es/N0 at saturation** sets the noise against the power amplifier's saturated output. Backing the
amplifier off lowers the signal and not the noise, so **Eb/N0** falls by as much as the output does. The error counts
include **Lost bits**: data that a later realignment shows never arrived. MER reads "-" while frame sync is searching.

## The 10 MHz reference
An earth station makes its frequencies from one 10 MHz source, usually disciplined by GPS. At **10 MHz reference** you
set that source (GPS-disciplined, a free-running oven oscillator, or off), disconnect the GPS antenna and say how long it
has been in holdover. The stage shows the spectrum as transmitted and as the receiver finds it.

**Modulator**, **Up-converter**, **LNB** and **Demodulator** each have a **10 MHz reference** setting, external or
unconnected. A unit without a reference runs on its own oscillator, off frequency by **Error without a reference**, or mutes,
as set under **Without a reference**. All of these change while the link runs. With the L-band output the settings of the
Block up-converter take the place of Up-converter; there, **internal** leaves the converter on its own oscillator with no
frequency error.

| Unit | Synthesizer | Without a reference (to start with) | What you see |
|---|---|---|---|
| Modulator | 1.2 GHz | 2 ppm off | a few kHz of offset and a symbol clock offset, which the receiver follows |
| Up-converter | 12.8 GHz | muted | nothing but noise arrives |
| LNB | 10.75 GHz | 50 ppm off | about 540 kHz of offset: more than the carrier loop can pull in |
| Demodulator | 1.2 GHz | 2 ppm off | the same as the modulator, in the opposite direction |

The **Reference** read-outs name the state of the source and of each unit. **Receiver estimates** show what the receiver
takes the offsets to be; instructors also see the true values (**Offsets: set / receiver**), dashed "actual" lines
and each unit's frequency error under its settings. Holdover and a free-running source move the frequency by far less than a unit's own oscillator does. The
values are illustrative.

### Oscillator and I/Q faults
Each of the four units also has its own oscillator settings, all off to begin with: a frequency error and drift, phase
noise (a PLL synthesizer or a noisier free-running DRO), and a spur at an offset and level you choose. The modulator and
demodulator add I/Q gain and phase imbalance, and a carrier leak or DC offset in dBm (-200 means none). Where the true
values are shown, the spectrum of that unit names the leak and says how far below the signal its image is.

A receiver that has settled does not look for a new frequency by itself: with **Frequency acquisition** on, switch it off
and on (or turn on **Re-estimate every window**) after an offset jumps.

## Comparing two set-ups
**Keep a copy** keeps a copy of the present set-up and draws it beside what you change next. **Passband waveform** shows the
signal on a (scaled) carrier instead of its I and Q parts.

The copy runs beside your link and is drawn in orange, labelled **your copy**, with its readings beside yours.
**Remove copy** takes it away.

Most lessons start with an orange run already there, labelled **target**: a set-up that does what the task asks, to
compare yours with. **Hide target** and **Show target** switch it off and on. **Keep a copy** puts your own copy in its
place until you show the target again.

## Lessons
| Lesson | Subject |
|---|---|
| Free exploration | add noise, then get rid of the errors it causes |
| Why scramble? Idle data | long runs of identical bits, spectral lines and synchronization |
| Additive scrambler out of step | the descrambler has to start at the same bit |
| Self-synchronizing multiplies errors | one channel error becomes several |
| Lost 10 MHz reference | find the unit that is off frequency and reconnect it |
| A muted up-converter | why nothing is received |
| Pulse shaping | how the pulse sets the occupied bandwidth |
| Carrier and clock recovery | loop settings against offsets |
| Phase ambiguity | resolving the rotation left by carrier recovery |
| Forward error correction | what a code buys, and what it costs |
| Burst errors and interleaving | spreading a burst over many code words |
| Power amplifier and linearizer | compression, spectral regrowth and predistortion |
| Group delay and the equalizer | undoing a filter's distortion |
| Modem IF and DAC | images, and the filter that removes them |

## Keys
Press `?` on the page for this list.

| Key | Does |
|---|---|
| ← → | previous or next stage |
| S | go to the stage's settings (Tab moves between them, arrows adjust) |
| Enter | on a slider's value: type a number |
| Esc | leave a setting, or cancel typing |
| Space | pause or run |
| + - | faster or slower time |
| P, U | keep a copy, remove it or hide the target |
| W | passband waveform |
| O | show or hide the whole-link plots |
| B | show or hide the sidebar |
| H | open the next hint |

A key whose control is not shown at the current level does nothing.

## Arranging the page
Drag a panel by its title bar onto another panel to share it as tabs, or onto an edge to split that panel's place into columns or rows, as in a code editor; drop it
on the gap under a row to give it a row of that width. Drag the
dividers to resize. Each panel's `⋯` menu does the same from the keyboard (dragging does not work on touch screens).
**Layout** in the header hides and shows panels and resets the arrangement. The browser remembers one
arrangement for each level.

## Adding your own content
The lessons come from content files, which you can add to without building anything. A content file is one call with a JSON
object; comments may only be on lines of their own:

```js
rsl.content.add({
  "lessons": [
    { "id": "my-noise", "title": "My noise lesson", "task": "Raise Es/N0 until no bit is wrong.", "background": "Noise causes bit errors.",
      "stage": "channel", "base": { "chan.esn0Db": 6 }, "highlight": ["channel"],
      "goal": { "holdS": 0.001, "minBits": 50000, "conditions": [{ "kind": "sync" }, { "kind": "errorRate", "max": 0 }] } }
  ]
});
```

Save it as a `.js` file and press **Load content**. The file is read as text and never run; if anything in it is wrong,
nothing of it is added and the message names the entry. A plain `.json` file with the same object works too. An entry with
the `id` of one that is there replaces it. What you load is kept until the page is closed or reloaded (a link with
`?scenario=` cannot name it). The only section is `lessons`. The built-in files, in `content/`, are examples to copy from. With the source code
you can also edit them and reload the page; `npm run bundle` puts them into the single-file pages.

## For instructors
Add `?instructor=1` to the page's address. The page then looks as a student's does, with an instructor's bar:
the hints are open, locks are shown but not enforced, and the true values are shown.

| Control | Does |
|---|---|
| **Reset to lesson start** | undoes your trial changes |
| **Edit what students get** | shows the ticks that lock and highlight settings and stages, and the **Students see** list |
| **Preview as student** | applies the locks, hidden items and level cap, as a student would have them |
| **Start at** | the level the student link opens at |
| **Students may go up to** | the highest level a student can switch to |
| **Copy student link** | the address without the instructor flag; it warns if the exercise is already solved as it stands |

The address follows what you do, so it can be shared: `?scenario=scrambler`, `&stage=timing`, changed settings
(`&set=chan.esn0Db:8,link.code:hamming`), your copy or a hidden target (`&pin=…`), `&passband=1`, `&time=0.001` and
`&updates=8`, and `&level=` and `&max=` for the levels. `&lock=` and `&highlight=` (comma-separated ids, for example `&lock=channel,pa.ibo`) replace the lesson's
own lists. **Include this layout in the student link** in the Layout menu adds the arrangement of the page.

### What students see
With **Edit what students get** on, **Students see** under the selected block has a tick for each of its settings, plots and true values, and for each plot,
reading and set offset of the whole link; **Hide all** takes everything away, and single items can be ticked back.
Settings, readings and plots are shown unless unticked; true values (set offsets, "actual" lines, an oscillator's error
now) are hidden unless ticked. A hidden item is not there for students. Hiding is local: the whole-link plots and
readings have their own ticks, apart from those of the blocks. Goals are judged the same either way. The choices travel
in the address (`&hide=` and `&show=`, items such as `carrier/truth/actual` or `@link/reading/ber`).

The link is simulated in a background thread (a Web Worker) where the browser allows one. Adding `?workers=0` to the
address keeps it in the page, which helps when looking for the cause of a problem.

Locks and hidden items guide a class but are no access control: anyone can edit an address.

If you hand out the page as a file, a student link only works for students who open the same file: give them the file,
and the part of the link from `?` onwards.

### Levels
| Level | What is on the page |
|---|---|
| Basic | the key stages, the task and settings, a few readings, and the main plot of the chosen stage (**Free exploration** shows every stage and the plots and readings of Advanced) |
| Advanced | every stage, the other plots and readings, the **Time**, **Updates** and compare controls and **Keys** |
| Expert | the same, packed more tightly, with **All stages** and **All readings** |

A higher level only adds. Whatever a lesson sets, locks, highlights, shows or uses in its goal is there at any level, as
is a setting that was changed from its starting value, and the compare controls where there is a target or a copy. True values
have no level. **Students see** lists what is on the page at the current level.

Students start at the lesson's level (Basic if it sets none) and may go up as far as Expert. To hold a class at one
level, set **Students may go up to** to it. In the address, `&level=advanced` sets where the page starts and
`&max=advanced` how far it goes. A link without `max` leaves every level open. Like the locks, the cap guides a class and
is no access control. In a lesson file, `"level"` sets the start, `"maxLevel"` the cap, and `"levels"` moves single
items, e.g. `{"mf/setting/mf.match": "basic"}`, a stage by its id, or `"compare"`. `"detail": "advanced"` shows the stages,
plots and readings of that level even below it, and leaves the settings with their level.
