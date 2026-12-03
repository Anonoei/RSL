# Models and limits

Status: **RSL** = taken from RSL, sourced and tested there ([docs/REFERENCES.md](../../docs/REFERENCES.md));
**Derived** = follows from those models, tested here; **Illustrative** = a plausible value chosen for training, with no
source. Do not use illustrative values for engineering.

## From RSL
| Model | Used for |
|---|---|
| Look angles, slant range, polarization skew, inclined-orbit figure eight | targets and true positions |
| Feed tilt in the link frame (`stationFeedTilt`) | uplink and downlink polarization |
| Reflector pattern: tapered aperture, blockage, offset-feed squint and cross-polarization, floor | every satellite through the dish |
| Jones-vector coupling, elliptical polarization | OMT ports, satellite receive ports, circular feeds |
| DVB-S2 constellations, theoretical BPSK/PSK error ratio (`@rsl/dsp`) | demodulator |
| Free-space loss, cascade noise temperature, Saleh curve shape | link budget, transponder |

## Link
| Item | Model | Status |
|---|---|---|
| Polarization | downlink wave angle = H 0 / V 90 + spacecraft rotation; satellite uplink port = -(paired downlink angle + 90); station TX port orthogonal to RX. One feed angle optimizes both | Derived |
| Circular polarization | ellipses with axial ratio 0.35 dB (feed) and 0.2-0.45 dB (satellite); the two hands of a pair have perpendicular major axes (orthogonal ports); the rotation orients the ellipse, so turning the feed trims isolation but not level, and one angle serves downlink and uplink | Derived, Illustrative values |
| OMT isolation | power leakage between station ports, 35-40 dB; between satellite receive ports 33 dB | Illustrative |
| Transponder curve | Saleh AM/AM normalized to saturation: out = (2x / (1 + x^2))^2, small-signal gain 6 dB above the saturated gain | Derived (AM/PM omitted) |
| Relayed noise (pedestal) | (C/N0)up,sat = SFD + G/T - 10 log(4π/λ²) - 10 log k; noise EIRP density = EIRP_sat - (C/N0)up,sat + gain at the operating point; passes the footprint, path, dish and OMT like any signal | Derived |
| Channel filter | 1 / (1 + (2Δf / 1.03 B)^16) | Illustrative |
| Compression by your uplink | all carriers in the transponder scale by g(x_total) / g(x_scheduled) | Derived |
| Carriers | raised-cosine power spectrum; CW and beacons are lines | standard |
| Intermodulation | third-order products at f_i + f_j - f_k, power d K P_i P_j P_k (d = 4 for three different signals, 1 for two). Transponder: K = 4 / (1 + x^2)^4 with P the input drive, so it is the cubic term of the Saleh curve at small signal; the extra roll-off is a fit. Products pass the channel filter | Derived (form), Illustrative (roll-off) |
| Spectral regrowth | 10 % of a modulated signal's own third-order term, spread over about 2 (your transmitter) or 3.5 (transponder) times its width | Illustrative |
| Station transmitter | Rapp limiter (smoothness 2) on total power; third-order intercept 7 dB above saturation, K = 1 / OIP3^2 | Illustrative |
| Demodulator | thresholds are DVB-S2 ideal Es/N0 for quasi-error-free decoding at a packet error ratio of 1e-7 with normal frames (ETSI EN 302 307-1 V1.4.1, Table 13; ring ratios Table 9; checked against the text 2026-12-01); all noise and interference treated as Gaussian; sync lost 2.5 dB below threshold | Source, Illustrative |
| Error ratio before decoding | theory for QPSK and 8PSK; nearest-neighbor union bound for 16APSK (ring ratio 3.15, 2.85 or 2.70 for rate 2/3, 3/4 or 5/6) | Derived |
| C/N figures | all carrier power against noise and interference in a bandwidth equal to the symbol rate | standard |
| Atmosphere | gas 0.07 (Ku) / 0.04 (C) dB / sin(el); the rain setting is the Ku downlink loss, scaled by 1.4 on the Ku uplink, 0.1 and 0.25 at C | Illustrative |
| Antenna noise | per-size constant + 90 exp(-el / 8) K spillover + sky at 275 K behind the path loss, with 2.7 K from space | Illustrative |
| Receive chain | LNB 0.8 dB NF at Ku, 0.3 dB at C (LO 5.15 GHz, high side), 60 dB gain; 0.2 dB feed; 12 dB cable; 15 dB analyzer NF; LNB offset up to ±15 kHz | Illustrative |
| Trace and meter noise | averaged-power statistics; meter standard deviation 4.34 / sqrt(Bτ) dB | standard |

## Scenario (all illustrative apart from the band edges)
28-36 spacecraft at least 2 degrees apart in slots above 5 degrees elevation, at least one pair at exactly 2; each carries
C, Ku or both (the close pair carries both). Ku: 14.0-14.5 up, 11.7-12.2 GHz down, linear. C: 5.925-6.425 up, 3.7-4.2 down, half of them circular. Channels
of 36/54/72 MHz on both polarizations; carriers scheduled below saturation; one beacon per payload with a unique
frequency in its band. EIRP 49-54 (Ku) and 37-43 dBW (C), G/T 2 to 8 and -4 to 2 dB/K, SFD -96 to -92 dBW/m² plus a
0-12 dB gain step. One elliptical beam per payload with a 20 dB tapered-aperture roll-off over a -32 dB floor (the same
beam sizes at both bands). About one satellite in seven is inclined 0.4-2.5 degrees (at most 0.8 of the station latitude near the equator, 1.1
degrees at Singapore, so that none crosses behind the mount's azimuth travel). The transmitter is twice as large at
C band.

## Mount (all illustrative)
Azimuth travel is the arc of the geostationary belt above the geometric horizon plus 10° at each end. Terrain, buildings
and refraction do not block or bend the view; elevation travels 0-90°.
Speeds, accelerations, backlash, encoder resolution and wind jitter per dish size (`content/antennas.js`).
Backlash is a play operator behind a motor-side encoder. Installation errors: heading ±0.4-1.2°, elevation
±0.25-0.6°, base tilt up to 0.15°, polarization zero ±5-25°. They do not shrink with dish size, so large dishes start
several beamwidths off.

## Controller
- **Beacon lock:** a peak is stored, by a routine or by Mark peak, only on a beacon within 6 dB of its predicted
  clear-sky level and at least 4 dB over the receiver noise in 10 kHz. Rain much beyond that stops peaking.
- **Acquire:** square spiral, step 0.7 beamwidth, radius 3°. The threshold (10 dB under the predicted beacon) rejects
  sidelobes, step-track needs a beacon lock, and the spectrum has to correlate with the published carrier plan (at least
  0.6, averaged over three looks; on large enough dishes the satellite's own plan reads 0.63 or more and 99.9 % of other
  plans less than 0.6). At C band a dish under 2.4 m also receives the neighbors and cannot resolve the satellites, so
  Acquire confirms none.
- **Moves** (Drive to target, Go to, and those inside the routines) drive all their axes at once. An axis that has to
  come down goes just below its target and back up, so that backlash is taken up on the same side.
- **Step-track:** brackets the maximum in steps of 0.2 beamwidth, always approaching from below, then fits a parabola.
  Without a beacon lock at the end it goes back where it started and stores nothing.
- **Program track:** follows the ephemeris plus the offsets of the last peak, turning a linear feed with it, and
  re-peaks every 10 minutes.
- **Optimize polarization:** three cross-port beacon readings fitted to a sinusoid in twice the feed angle, repeated narrower. For
  circular polarization the residual is weak, so it uses 90 degrees of travel, 100 Hz and 8 s readings. It leaves the
  feed alone without a beacon lock (both ports together).
- **Interlock:** the transmitter radiates only with a peak on the selected satellite, no peaking routine running, the
  mount within 0.5 beamwidth and the feed within 2° of the tracked position, the receive polarization the peak was
  taken with, and the beacon within 3 dB of the peak.
- **Transmit inhibit:** while radiating, losing one of these, any manual drive (including starting a peaking routine)
  or selecting another satellite switches the transmitter off with an alarm that stays until reset. A change of a
  carrier's frequency, power, mode or symbol rate switches that carrier off until it is enabled again. The instructor's
  override bypasses interlock and inhibit.
- **NOC limits** (fictional): cross-pol isolation 30 dB (27 circular), input back-off 3 dB, neighbor C/I 25 dB,
  transmitter intermodulation -30 dBc. It also reports a carrier that spills over its transponder's edge or overlaps a
  scheduled carrier anywhere in that carrier's drift range.

Tested without wind: acquisition and peaking end within 0.12 beamwidth, 1° of linear polarization, or 27 dB of circular
isolation. Strong wind degrades them.

## Operations (illustrative)
Access levels (none, operator, supervisor) with fixed practice codes; the modes standby, manual, auto and stow (stow: azimuth at the
middle of its travel, elevation at its maximum, feed at 0); faults that an instructor puts on (a tripped drive holds its axis and
raises a latching alarm, an offline beacon receiver reads 1e-18 W, a transmit interlock fault mutes the transmitter) with the
remedies of the operator (reset a drive or the interlock: supervisor; restart the receiver: 20 s). By default nobody has to log in,
the mode is auto and there are no faults, so nothing changes for the other lessons.

## Not modeled
Bands other than C and Ku; Cassegrain optics; AM/PM conversion and fifth-order products; bit-level coding, timing or
phase noise in the demodulator; your transmitter's noise and phase noise; uplink power control; rain depolarization and
scintillation; Doppler; sun outages; terrestrial interference (including at C band); monopulse or conical-scan tracking.
