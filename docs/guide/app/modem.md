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
4. Press **Pin as A**, change something else, and compare the two.

Then pick another lesson from the list at the top. [Lessons](#lessons) says what each one is about.

## Terms
| Term | Meaning |
|---|---|
| Symbol | what is sent in one step; it carries one or more bits |
| Constellation | the received symbols plotted as points; noise and distortion blur or bend it |
| Es/N0, Eb/N0 | energy per symbol, or per data bit, against the noise density, in dB |
| MER | modulation error ratio: how close the symbols are to where they should be, in dB |
| IF, L band | intermediate frequency between modem and radio; L band is about 1 to 2 GHz |
| Backoff | how far below saturation an amplifier is run, to distort less |

## The screen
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
demodulator add I/Q gain and phase imbalance, and a carrier leak or DC offset in dBm (-200 means none).

A receiver that has settled does not look for a new frequency by itself: with **Frequency acquisition** on, switch it off
and on (or turn on **Re-estimate every window**) after an offset jumps.

## Comparing two set-ups
**Pin as A** keeps a copy of the present set-up and draws it beside what you change next. **Passband waveform** shows the
signal on a (scaled) carrier instead of its I and Q parts.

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
| P, U | pin as A, remove A |
| W | passband waveform |
| O | show or hide the whole-link plots |
| B | show or hide the sidebar |
| H | open the next hint |

## Arranging the page
Drag a panel's title onto another panel to share it as tabs, or onto an edge to put it beside, above or below. Drag the
dividers to resize. Each panel's `⋯` menu does the same from the keyboard (dragging does not work on touch screens).
**Layout** in the header hides and shows panels and resets the arrangement, which the browser remembers.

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
Add `?instructor=1` to the page's address. Locks are then shown but not enforced, every stage and setting can be locked
or highlighted, the hints are open, the true values are shown, and **Copy student link** gives the address without the
flag, with a warning if the exercise is already solved as it stands. **Reset to lesson start** undoes your trial changes.

The address follows what you do, so it can be shared: `?scenario=scrambler`, `&stage=timing`, changed settings
(`&set=chan.esn0Db:8,link.code:hamming`), the pinned run if you changed it (`&pin=…`), `&passband=1`, `&time=0.001` and
`&updates=8`. `&lock=` and `&highlight=` (comma-separated ids, for example `&lock=channel,pa.ibo`) replace the lesson's
own lists. **Include this layout in the student link** in the Layout menu adds the arrangement of the page.

### What students see
Under the selected block, **Students see** has a tick for each of its settings, plots and true values, and for each plot,
reading and set offset of the whole link; **Hide all** takes everything away, and single items can be ticked back.
Settings, readings and plots are shown unless unticked; true values (set offsets, "actual" lines, an oscillator's error
now) are hidden unless ticked. A hidden item is not there for students. Hiding is local: the whole-link plots and
readings have their own ticks, apart from those of the blocks. Goals are judged the same either way. The choices travel
in the address (`&hide=` and `&show=`, items such as `carrier/truth/actual` or `@link/reading/ber`).

Locks and hidden items guide a class but are no access control: anyone can edit an address.

If you hand out the page as a file, a student link only works for students who open the same file: give them the file,
and the part of the link from `?` onwards.

### Levels
Every setting, plot and reading is **basic**, **advanced** or **expert**, and the page shows those up to one level.
Each lesson sets the level its task needs (basic if it sets none). **Level** in the instructor's bar changes it, and
**Copy student link** carries the choice; `&level=advanced` or `&level=expert` in the address does the same. A setting
that the lesson sets, locks or has in its goal, or that was changed from its starting value, is shown at any level, as is
an item listed in `show`. **Students see** lists what is on the page at the current level. True values have no level.
In a lesson file, `"level"` sets it, and `"levels"` moves single items, e.g. `{"mf/setting/mf.match": "basic"}`.
