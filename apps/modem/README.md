# RSL Modem

A digital link from bits to bits, one stage at a time: scrambling and error-correcting codes, framing, mapping and pulse
shaping, an amplifier and a channel, then the receiver's synchronizers, equalizer, demapper and decoder. Every stage can
be probed, and lessons set problems to solve.

From the repository root: `npm install`, `npm run build`, then open `apps/modem/web/index.html` in a browser.
How to use the page: [docs/guide/app/modem.md](../../docs/guide/app/modem.md). Lessons are in `content/`. The stages themselves
are the library [`@rsl/modem`](../../packages/modem/README.md).

Built on [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
