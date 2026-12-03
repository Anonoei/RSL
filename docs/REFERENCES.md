# Models, constants and their sources

RSL implements published methods in its own code. This page says where each came from, so that it can be checked against
the original. Cited documents belong to their publishers; their text and figures are not reproduced here, and no
publisher, ITU included, is affiliated with or endorses RSL.

| Status | Meaning |
|---|---|
| **Source** | The cited document or page was read. |
| **Excerpt** | Confirmed only from a search-result excerpt or a third-party copy; the original was not opened. |
| **Test** | Checked against an independent calculation or published data by an automated test (file given). |
| **Derived** | Standard algebra from the definitions; no external source consulted. |
| **Illustrative** | A placeholder or modeling choice with no source. Replace it with real data before relying on it. |

## ITU handbooks

Read from copies of the PDFs; their worked
examples are tests in `packages/rf/tests/handbooks.test.js` and `packages/satellite/tests/handbook.test.js`.

| Short name | Title | Used for |
|---|---|---|
| [HDB-27](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-27-1996-PDF-E.pdf) | *Radiowave Propagation Information for Predictions for Earth-to-Space Path Communications*, 1996 | sky noise, ground reflection, Faraday rotation |
| "Handbook", [HDB-42](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-42-2002-PDF-E.pdf) | *Handbook on Satellite Communications*, 3rd edition, 2002 | link budget, antennas, orbits, amplifiers |
| [HDB-44](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-44-2002-OAS-PDF-E.pdf) | *Terrestrial Land Mobile Radiowave Propagation in the VHF/UHF Bands*, 2002 | Okumura-Hata, refraction, noise |
| [HDB-54](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-54-2009-OAS-PDF-E.pdf) | *Radiowave Propagation Information for Designing Terrestrial Point-to-Point Links*, 2008 edition | diffraction, effective Earth radius |
| [HDB-59](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-59-2014-PDF-E.pdf) | *Handbook on Ground Wave Propagation*, 2014 | ground constants, reflection, short monopole |

[HDB-26](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-26-2013-OAS-PDF-E.pdf), *Handbook on Radiometeorology* (2013), was also searched: it covers the troposphere and has no HF
absorption method.

Between sources, ITU handbooks and Recommendations are preferred over third-party ones, and the newer ITU text over the
older. Where a newer edition drops something without replacing it, the older value is used and marked as such.

## Constants

| Quantity | Value | Source | Status |
|---|---|---|---|
| Speed of light | 299 792 458 m/s | SI definition | Derived |
| Boltzmann constant | 1.380649e-23 J/K | SI definition (Handbook §2.1 gives the rounded 1.38e-23) | Source |
| Reference temperature | 290 K | Handbook §2.1.4 | Source |
| Electron charge (RFoF shot noise) | 1.602176634e-19 C | SI definition | Derived |

## Geometry and orbits

| Item | Value or formula | Source | Status |
|---|---|---|---|
| WGS 84 semi-major axis, flattening | 6 378 137 m, 1/298.257223563 | [NGA Office of Geomatics](https://earth-info.nga.mil/GandG/wgs84/index.html) | Excerpt; semi-minor axis 6 356 752.3142 m in `orbit.test.js` |
| Gravitational parameter | 3.986004418e14 m³/s² | NGA, as above | Excerpt |
| J2 | 1.08262668e-3 | [AI Solutions FreeFlyer guide](https://ai-solutions.com/_freeflyeruniversityguide/j2_perturbation.htm) (EGM96 value; no primary document opened) | Excerpt |
| Geostationary radius | 42 164.17 km | [Via Satellite](https://www.satellitetoday.com/uncategorized/2001/09/10/what-is-the-radius-of-the-geostationary-orbit/); Handbook §6.1 (42 164 km) | Source (Handbook) |
| Sidereal day | 86 164.0905 s | Via Satellite, as above; Handbook §6.1.4.3 (86 164 s) | Source (Handbook) |
| Look angles | vector geometry on WGS 84 or a sphere | Elevation formula of Handbook §2.4.1.1 (p. 82) | Test: `orbit.test.js` (sphere); 38 607 km slant range at 30° elevation (Handbook §2.3.2) in `handbook.test.js` |
| J2 secular rates | dΩ/dt = -(3/2) n k cos i; dω/dt = (3/4) n k (5cos²i - 1); dM/dt = n + (3/4) n k √(1-e²)(3cos²i - 1), k = J2 (Re/p)² | [Pressbooks, Perturbations](https://oer.pressbooks.pub/lynnanegeorge/chapter/chapter-10-perturbations/) for the first two; the mean-anomaly rate is from background knowledge | Test: sun-synchronous precession and critical inclination (first two only) |
| Greenwich sidereal time | 280.46061837 + 360.98564736629 d + 0.000387933 T² - T³/38710000 deg | [Meeus eq. 12.4 as reproduced here](https://squarewidget.com/astronomical-calculations-sidereal-time/) | Excerpt |
| Table interpolation | 8-point Lagrange | choice | Test: under 0.5 m for 60 s samples at 550 km |

Note: the Handbook's azimuth section assumes an orbit/Earth radius ratio of 6.63. The values above give 6.61; the
library uses the latter.

The Kepler orbits with J2 secular rates leave out drag, J2 periodic terms and third-body forces; for two-line element
sets use SGP4/SDP4 (below). UT1-UTC is not modeled.

## Polarization

| Item | Formula or convention | Source | Status |
|---|---|---|---|
| Handedness | IEEE, time factor exp(+jωt): RHCP = (x - jy)/√2 along +z | IEEE definition | Derived |
| Polarization loss factor | \|E_rx^H E_tx\|² | standard | Test: `base.test.js` |
| Cross-pol discrimination | 20 log10((r+1)/(r-1)) | Handbook App. 2.1-4 (p. 113); [JPL Propagation Effects Handbook](https://descanso.jpl.nasa.gov/propagation/1082/1082ch4.pdf) | Source (Handbook) |
| Skew magnitude | atan(sin Δlon / tan lat) | [forum worked example](https://www.avforums.com/threads/lnb-skew-query-setting-up.1976480/): 20.73° for 50.85° N 0.5° E to 28.2° E | Test: `antenna.test.js` |
| Skew sign | positive = counter-clockwise seen from behind the dish | vector geometry. [SatSig](https://www.satsig.net/cgi-bin/yabb/YaBB.pl?num=1346999342) states the opposite sign (clockwise positive) for site minus satellite longitude, which describes the same rotation | Test: geometry in `antenna.test.js` (within 0.5°; the formula neglects parallax) |
| Feed tilt in the link frame | downlink: feed - skew; uplink: skew - feed | the two directions view the frame from opposite ends | Derived, tested for self-consistency only |

## Antennas

| Item | Value or formula | Source | Status |
|---|---|---|---|
| Aperture gain | η (πD/λ)² | Handbook App. 2.1-1 | Source |
| Rule-of-thumb beamwidth (`hpbwDeg`) | 70 λ/D deg | common approximation; Handbook gives k ≈ 65° (App. 2.1-1 and §7.2.3) for high-efficiency antennas, and the table below spans about 59° to 73° | Source |
| Parabolic pointing loss (envelope model) | 12 (θ/θ₃)² dB | Handbook §7.2.3.2, eq. 5 | Source |
| Aperture illumination (default edge taper 16 dB, see Validation) | C + (1-C)(1 - r²) | [GMRT, *Low Frequency Radio Astronomy*, ch. 19](https://www.gmrt.ncra.tifr.res.in/doc/WEBLF/LFRA/node171.html) | Source |
| Its beamwidth and first sidelobe | e.g. 1.02 λ/D, -17.6 dB uniform; 1.14, -22.3 dB at 10 dB taper | GMRT Table 19.1; [DTIC ADA133361](https://apps.dtic.mil/sti/tr/pdf/ADA133361.pdf) | Test: `antenna.test.js` |
| Central blockage | subtract the blocked disk's field | [arXiv 1609.09376](https://arxiv.org/pdf/1609.09376) (pattern subtraction, blockage efficiency) | Excerpt; assumes central illumination across the blockage |
| Surface error | on-axis exp(-(4πε/λ)²); error beam (1 - e^-δ²)(2πd/λ)² Λ²(2πd sinθ/λ) | Ruze 1966, as given in [T. L. Wilson, arXiv 0903.0562](https://arxiv.org/pdf/0903.0562), eq. 65; on-axis term also Handbook §7.2.3.2, eq. 4 | Source; Test: 0.2 dB at 0.017λ in `handbooks.test.js` |
| Obliquity factor, far floor of -10 dBi | (1 + cos θ)/2; isotropic floor | floor level from S.465 beyond 48° | Illustrative |
| Reference envelope | 32 - 25 log φ dBi to 48°, -10 dBi beyond; φ_min = max(1°, 100λ/D) for D/λ ≥ 50, else max(2°, 114 (D/λ)^-1.09) | [ITU-R S.465-6](https://www.itu.int/rec/R-REC-S.465-6-201001-I/en). Handbook §7.2.1.1 quotes the older S.465-5 (same 32 - 25 log φ, older φ_min and an exception for small antennas coordinated before 1993) | Source |
| Holding the envelope constant inside φ_min | | choice (the Recommendation defines nothing there) | Illustrative |
| Design objective (not implemented) | 29 - 25 log φ | [ITU-R S.580-6](https://www.itu.int/dms_pubrec/itu-r/rec/s/R-REC-S.580-6-200401-I!!PDF-E.pdf) | Source |
| Offset antennas: no blockage, harder polarization purity | | Handbook §7.2.2.1.4 and App. 2.1-4 | Source |
| Beam squint magnitude | asin(λ sin θ₀ / 4πF) | Rudge and Adatia 1978, as given by [Uson and Cotton, arXiv 0807.0026](https://arxiv.org/abs/0807.0026) and [Hull and Plambeck, arXiv 1506.04771](https://arxiv.org/pdf/1506.04771) | Source; test against physical optics within 1 % |
| Beam squint direction | feed below the reflector: the RHCP beam moves left, seen from behind the dish | physical-optics integration, `tests/golden/gen_antenna.py`. [US 7978142](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/7978142) words it the same way; [US 9653814](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/9653814) appears opposite and does not state its viewpoint | Test |
| Offset cross-polarization | linear = sum of two squinted circular beams | first-order model; peaks -19 to -25 dB in the reference cases | Test: within 1.5 dB of physical optics (ideal Huygens feed). No published table was found to compare with |
| Dish offset angle | θ₀/2; or acos(width/height) | [P. Wade N1BWT, ch. 5](https://www.qsl.net/n1bwt/chap5.pdf) gives tilt = arcsin(short/long) from horizontal | Source (rim form); θ₀/2 is derived |

## Frequency bands

| Item | Value | Source | Status |
|---|---|---|---|
| ITU band names, ULF to EHF | lower limit exclusive, upper inclusive | [ITU-R V.431-8](https://www.itu.int/dms_pubrec/itu-r/rec/v/R-REC-V.431-8-201508-I!!PDF-E.pdf), Table 1 | Source; Test |
| Letter bands L to Ka | 1-2, 2-4, 4-8, 8-12, 12-18, 18-27, 27-40 GHz | V.431-8, Table 4 (radar column) | Source |
| V and W | 40-75, 75-110 GHz | IEEE 521-2002, from a search-result excerpt | Excerpt |

## Wire and Yagi antennas

| Item | Formula or value | Source | Status |
|---|---|---|---|
| Thin dipole pattern and directivity | F = [cos(kL/2 cos θ) - cos(kL/2)] / sin θ, D = 2F² / ∫F² sin θ | textbook sinusoidal-current result | Derived; test of 1.76, 2.15 and 3.82 dBi |
| Monopole over a perfect plane | twice the directivity of the dipole of twice the length | image theory; [HDB-59](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-59-2014-PDF-E.pdf) eq. 38 (E = 300 √P / d mV/m, i.e. a gain of 3 for a short monopole) | Source; Test: `handbooks.test.js` |
| Monopole over real ground | ideal pattern × (1 + Rv)/2 | far-field image approximation, no surface wave | Derived |
| Antenna above ground | E(ψ) + R E(-ψ) exp(-j 2kh sin ψ); feed impedance change ignored | image theory; HDB-59 §3 (direct plus reflected ray) | Derived; test over a perfect ground |
| Yagi pattern | parabolic main lobe, floored at the front-to-back ratio; default numbers | modeling choice | Illustrative |

## Ground

| Item | Value or formula | Source | Status |
|---|---|---|---|
| Ground constants (sea, soils, ice) | table in `propagation/ground.ts`, intended for ≤ 30 MHz | [HDB-59](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-59-2014-PDF-E.pdf), the surfaces of the P.368 curves | Source |
| Frequency dependence above 30 MHz | not in this table; `waterGround` and `soilGround` model it (below) | [ITU-R P.527](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.527-3-199203-S!!PDF-E.pdf) (version 3 read) | |
| Fresnel coefficients, ε = εr - j 60λσ | R = (sin ψ - C)/(sin ψ + C), C = √(ε - cos²ψ), divided by ε for vertical | [HDB-27](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-27-1996-PDF-E.pdf) §8.2.1.1, eq. 8.1; permittivity also HDB-59 eq. 39 | Source; Test: `handbooks.test.js`, `terrestrial.test.js` |

## External noise

| Item | Value or formula | Source | Status |
|---|---|---|---|
| Fam = c - d log f (MHz) | city 76.8/27.7, residential 72.5/27.7, rural 67.2/27.7, quiet rural 53.6/28.6, galactic 52.0/23.0 | [ITU-R P.372-18](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.372-18-202609-I!!PDF-E.pdf) (09/2026), eq. 17, Table 1; unchanged from P.372-13 | Source; Test |
| City above 250 MHz | Fa = 44.3 - 12.3 log f (business areas, 200-900 MHz), 4.4 dB above the curve at the changeover | HDB-44 §8.3, eq. 8-24; [P.372-7](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.372-7-200102-S!!PDF-E.pdf) eq. 12 (2001). **Absent from P.372-13 and P.372-18**, which give no replacement; old measurements, no variability data | Source (older edition); Test |
| Ranges flagged `approx` | below 0.3 MHz; above 900 (city), 250 (residential, rural), 100 (galactic), 30 MHz (quiet rural) | P.372-18 §6.1.1 (man-made 0.3-250 MHz) and the galactic section (up to about 100 MHz). Quiet rural is ionosphere-reflected noise, seen below the critical frequency; the 30 MHz limit is a choice | Source; quiet-rural limit Illustrative |
| Applying Fa to any antenna as T0·10^(Fa/10) | P.372 refers it to a lossless reference antenna; direction dependence ignored | modeling choice | Illustrative |
| Receiver plus external noise | system noise figure f = fa - 1 + lc lt fr | HDB-44 §8.3, Table 8.1 | Test: `handbooks.test.js` |
| Atmospheric noise (lightning) | Fam at 1 MHz as a Fourier series in latitude and longitude for six four-hour local time blocks per month; the frequency curve through Lucas and Harper's polynomials; linear interpolation of power between blocks; 10 kHz to 30 MHz, off above (negligible, [HDB-44](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-44-2002-OAS-PDF-E.pdf) §8.3) | the harmonized coefficient files and algorithm of the ITU-R P.372 reference implementation (`P372/Src/P372/Noise.c`), P.372-17 section 4 and Report 322 | Ported; plausible (Fam 40 to 85 dB at 1 MHz, falling with frequency, high in the tropical evening); **not compared with the reference program's output**. The hour is interpolated continuously, not in whole hours |
| Climate at a site | R0.01 by the monthly method of P.837-7 Annex 1; wet refractivity by P.453-14 eq. 4 and 8; integrated water vapour from specific humidity; 0 deg C isotherm height h0 from the temperature profile, months weighted by precipitation (rain height h0 + 0.36 km, P.839-4). Annual means stand in for the medians of the Recommendations. Bilinear on a 1.5 or 3 degree grid | ERA5 1950-2025 monthly climatologies ([doi:10.5281/zenodo.24079220](https://doi.org/10.5281/zenodo.24079220), CC BY 4.0), by `tools/gen-climate.py`; **not** the digital maps of the Recommendations (see [THIRD-PARTY.md](../THIRD-PARTY.md)) | Derived; test: `climate.test.js` (plausibility). Compared once with the maps of P.837-7, P.839-4, P.453-13 and P.836-6, below 60 deg latitude, rms difference: rain 6 mm/h (mean 51), h0 0.5 km (3.5), N_wet 4.5 (81), vapour 2.2 kg/m² (26) |

## Terrestrial paths

| Item | Formula or value | Source | Status |
|---|---|---|---|
| Radio horizon | √(2 k R h), k = 4/3, R = 6371 km | k = 4/3 for standard refraction: HDB-44 §3.1.6, [HDB-54](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-54-2009-OAS-PDF-E.pdf) §3, HDB-59 §3.3; the horizon formula is geometry | Source (k); Derived (formula) |
| Knife edge | v = h √(2/λ (1/d1 + 1/d2)); J(v) = 6.9 + 20 log(√((v-0.1)² + 1) + v - 0.1) | [ITU-R P.526-15](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.526-15-201910-S!!PDF-E.pdf), eq. 26 and 31; examples in HDB-54 §4.1.6 | Source; Test: J(3.8) = 24.4 dB, J(0.54) = 10.6 dB |
| Terrain profile | dominant edge only, parabolic Earth bulge | simplification (P.526 and HDB-54 §4.1 give multi-edge methods) | Illustrative; Test: single-obstacle example of HDB-54 §4.1.6.2 (v = 3.8) |
| Okumura-Hata, urban, small or medium city | 69.55 + 26.16 log f - 13.82 log hb - a(hm) + (44.9 - 6.55 log hb) log d | [ITU-R P.529-3](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.529-3-199910-W!!PDF-E.pdf) eq. 1 (1999, no longer in force), repeated as [HDB-44](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-44-2002-OAS-PDF-E.pdf) eq. 4-3: field-strength form (slopes and a(hm)). The constant follows with Lb = 139.3 - E + 20 log f, a conversion taken from neither | Source; Test: within 0.1 dB |
| Okumura-Hata, suburban, open and large city | | [Altair WinProp](https://help.altair.com/winprop/topics/winprop/user_guide/proman/propagation_models/proman_prop_model_hata.htm), [arXiv 1002.2187](https://arxiv.org/pdf/1002.2187); Hata 1980 not opened | Excerpt |
| Okumura-Hata validity | 150-1500 MHz, 1-20 km, base 30-200 m, mobile 1-10 m | Heights: P.529-3. Distance and base height: HDB-44 §4.1.1. Frequency: third-party copies (see below) | Source (heights, distance); Excerpt (frequency) |
| Large-city mobile correction | switches at 300 MHz (some sources: ≤ 200 and ≥ 400 MHz) | as above | Excerpt |
| Two-ray model | flat Earth, Fresnel reflection, far-field L = 40 log d - 20 log(ht hr) | HDB-59 §3, eq. 1 (the two space-wave terms; the surface wave is omitted); HDB-44 §3.1 (1/d² then 1/d⁴) | Source; Test: `terrestrial.test.js` |
| Two-ray polarization | one linear component, horizontal or vertical; a circular wave is treated as horizontal | HDB-27 §8.2.1.1: a circular wave becomes elliptical, reversing sense above the Brewster angle | Illustrative |

## HF skywave

| Item | Formula or value | Source | Status |
|---|---|---|---|
| Hop geometry, MUF = fo sec i | mirror reflection at the virtual height over a spherical Earth | geometry, secant law | Derived |
| D-region absorption | 677.2 I sec i / ((f + fH)^1.98 + 10.2) dB per hop; I = (1 + 0.0037 R) cos(0.881 χ)^1.3; i and fH at 100 km | CCIR 1970 method after Lucas and Haydon 1966, printed as eq. 5-6 of the [Radio Research Laboratories journal, vol. 16 no. 87](https://www.jstage.jst.go.jp/article/nictkenkyuhoukoku/16/87/16_558/_pdf) (1970, in Japanese); the original reports were not opened | Source (secondary); Test: 2.5 and 10 MHz coefficients (its 5 MHz value, 13.30, disagrees with its own formula, which gives 15.07) |
| Night floor of I | 0.02 | The 1970 source does not apply the formula below I = 0.1. 0.02 is the floor of the day-night factor in [ITU-R P.533-14](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.533-14-201908-I!!PDF-E.pdf) eq. 21, a different formula (also in P.533-7) | Illustrative: **differs from the formula's own limit** |
| Gyrofrequency, validity | fH default 1.4 MHz; formula stated for f + fH ≥ 3 MHz | the source uses about 1.0 MHz (0.9 to 1.2 by region) | Illustrative (default) |
| Current ITU-R method (not implemented) | (1 + 0.0067 R12) sec i / (f + fL)² with mapped noon absorption, layer-penetration and diurnal factors | P.533-14 eq. 20-23; the factors are published as figures | |
| Loss per ground reflection (3 dB), default foF2 and height | | | Illustrative |
| Watterson channel | independent complex Gaussian tap gains with Gaussian spectrum, spread = 2σ, equal mean power | [ITU-R F.1487](https://www.itu.int/dms_pubrec/itu-r/rec/f/R-REC-F.1487-0-200005-I!!PDF-E.pdf), Annex 1 | Source; Test of Rayleigh statistics and autocorrelation |
| Channel conditions | delay and spread of the ten presets | F.1487 Annex 3 | Source |
| Polarization through the ionosphere | carried unchanged (no magneto-ionic rotation) | simplification | Illustrative |

Not modeled: ITU-R P.533 or IRI prediction. Ground wave, terrain diffraction, Longley-Rice, tropospheric scatter and
sporadic E are under [Terrestrial prediction and optics](#terrestrial-prediction-and-optics).

## Where the handbooks differ from the library

| Topic | Library | Handbook | Effect |
|---|---|---|---|
| Man-made noise above 250 MHz | HDB-44's expression for city; residential and rural extrapolate the VHF curve (-9.3 dB at residential 900 MHz) and are tagged `approx` | HDB-44 §8.3 gives only business areas | Residential and rural noise is probably optimistic at UHF |
| Okumura-Hata frequency limits | 150-1500 MHz (`hataValid`) | HDB-44 §4.1.1 says 100-1500 MHz; P.529-3 says its eq. 1 also holds up to 2 GHz within 20 km and states no lower limit; third-party copies of Hata say 150-1500 MHz | Left at 150-1500: bands outside are only tagged `approx` |
| Okumura-Hata beyond 20 km | flagged invalid, formula extrapolated | HDB-44 §4.1.2.3 gives the P.529 distance exponent b for 20-100 km | Not implemented |
| Man-made noise variability | median only | HDB-44 §8.3: deciles, and a later study's 9.7 dB upper and 7 dB lower | Not modeled |
| Polarization in cluttered land mobile paths | preserved | HDB-44 §7.6.1: cross-polar discrimination only 5-8 dB in urban areas at 900 MHz, about 18 dB at 35 MHz | Polarization error costs less in practice than shown |

## Methods in the handbooks that are not implemented

Where the library has the effect, it follows the current Recommendations instead (below).

| Effect | Where |
|---|---|
| Rough-surface and spherical-Earth reflection | HDB-27 §8.2.1 |
| Rounded obstacles, multipath fading statistics | HDB-54 |
| Mixed land-sea ground-wave paths | HDB-59 §6 |
| Log-normal shadowing, empirical model tuning | HDB-44 §3.2, §4.1.2 |

## Cables

Typical values, matched at room temperature. `CABLES` in `packages/rf/src/components/cables.ts`; test `cables.test.js`.

| Type | Data used | VF | Source | Status |
|---|---|---|---|---|
| LMR-195 | 0.356859 √f + 0.000470 f | 0.80 | [Fairview copy](https://www.fairviewmicrowave.com/content/dam/infinite-electronics/product-assets/fairview-microwave/product-datasheets/LMR-195.pdf) | Source |
| LMR-240 | 0.242080 √f + 0.000330 f | 0.83 (the copy read says 0.84) | [Fairview copy](https://www.fairviewmicrowave.com/content/dam/infinite-electronics/product-assets/fairview-microwave/product-datasheets/LMR-240.pdf) | Source |
| LMR-400 | 0.122290 √f + 0.000260 f | 0.84 (the older copy read says 0.85) | [Talley copy](https://www.talleycom.com/images/pdf/LMR-400.pdf) | Source |
| LMR-600 | 0.075550 √f + 0.000260 f | 0.87 (one copy 0.85) | [Fairview copy](https://www.fairviewmicrowave.com/content/dam/infinite-electronics/product-assets/fairview-microwave/product-datasheets/LMR-600.pdf) | Source |
| LMR-900 | 0.051770 √f + 0.000160 f | 0.87 | [fccable copy](https://fccable.com/content/lmr/LMR-900.pdf) | Source |
| LDF4-50A | 2.089 and 3.251 dB/100 ft at 894 and 2000 MHz, solved for k1, k2 | 0.88 | [CommScope sheet copy](https://fccid.io/m/458c3ff0b9ac4c6d90de46e10dd679eaff397792a51f87b111d4e139a63e2ada.pdf) | Source; Test |
| RG-58 (Belden 8240) | table to 1 GHz | 0.66 | [Belden 8240](https://catalog.belden.com/techdata/EN/8240_techdata.pdf) | Source |
| RG-213 (Belden 8267) | table; nothing between 1 and 4 GHz | 0.66 | [Belden 8267](https://catalog.belden.com/techdata/EN/8267_techdata.pdf) | Source |
| RG-6 (Belden 1694A) | table to 6 GHz | 0.82 | [Belden 1694A](https://catalog.belden.com/techdata/EN/1694A_techdata.pdf) | Source |
| RG-11 (Belden 7731A) | table to 6 GHz | 0.84 | [Belden 7731A](https://catalog.belden.com/techdata/EN/7731A_techdata.pdf) | Source |

f is in MHz and loss in dB per 100 ft. "RG" names cover many constructions: these are the named Belden parts.
The custom cable defaults (3.9 dB/100 ft at 900 MHz, 94 % skin effect) follow LMR-400. Connectors, VSWR ripple,
temperature coefficient and power handling are not modeled.

## Noise, link budget and atmosphere

| Item | Formula or value | Source | Status |
|---|---|---|---|
| Lossy passive noise | T_out = T_in/L + T_p (1 - 1/L) | Handbook §2.1.4.4, eq. 23 | Source |
| Free-space loss | 20 log(4πd/λ) | Handbook §2.1, eq. 17 | Source; Test: 199.75, 207.1, 196.2 and 205 dB examples of §2.3 |
| Friis cascade, C/N0 | standard | Handbook ch. 2 | Test: end-to-end link in `packages/satellite/tests/transponder.test.js` |
| Combining C/N of uplink and downlink | 1/(c/n) = Σ 1/(c/n)i | Handbook §2.3.4.1, eq. 34 (linear transponder; a good approximation near saturation) | Source |
| Sky noise from absorption | T = Tm (1 - 1/L) + T_in / L, Tm = 275 K | [ITU-R P.618-14](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.618-14-202308-I!!PDF-E.pdf) allows 275 K without local data; [HDB-27](https://www.itu.int/dms_pub/itu-r/opb/hdb/R-HDB-27-1996-PDF-E.pdf) eq. 4.1 (its example uses 260 K); Handbook §7.2.1.2 uses 270 K. The cosmic background (about 3 K above 3 GHz) is **not** added here: include it in the antenna temperature | Source; Test: HDB-27 §4.4 example and the Handbook §7.2.1.2 table |
| Gas, cloud, rain attenuation | entered by hand, or for a site of the catalog from the climate maps (`siteAttenuationDb`: P.618-14 rain, P.676 gases with the map's vapour) | ITU-R P.676, P.840, P.618 | |
| Scintillation | first-order Gauss-Markov in dB | modeling choice | Illustrative |
| Antenna temperatures, transponder and demo defaults | | | Illustrative |

## Components

| Item | Formula or value | Source | Status |
|---|---|---|---|
| Rapp amplifier | G r / (1 + (G r/A)^2p)^(1/2p) | [MathWorks, Memoryless Nonlinearity](https://www.mathworks.com/help/comm/ref/memorylessnonlinearity.html); Rapp 1991 not opened | Excerpt |
| Saleh TWTA | 2.1587, 1.1517, 4.0033, 9.1040 | MathWorks, as above. Several sources print α_φ = 4.033; the 1981 paper ([doi](https://doi.org/10.1109/TCOM.1981.1094911)) was not opened | Excerpt; Test: 8 dB input back-off gives 3.3 dB output back-off, Handbook §2.1.5 quotes about 3.5 and 8 |
| Noise gain in compression | average of (A'² + (Aφ')² + (A/r)²)/2 over the signal envelope; own noise enters at the amplifier input | linearization of the memoryless curve for small independent noise | Derived; test against samples |
| Cubic / P1dB | y = Gx(1 + c\|x\|²) | standard third-order model | Derived; test of compression point |
| DAC/ADC quantization | SQNR = 6.02N + 1.76 dB | [ADI MT-229](https://www.analog.com/media/en/training-seminars/tutorials/MT-229.pdf) | Test: `base.test.js` |
| Aperture jitter | SNR = -20 log10(2π f σ), f the frequency at the converter: the ADC's input, the DAC's output (baseband for an I/Q DAC) | [ADI MT-007](https://www.analog.com/media/en/training-seminars/tutorials/mt-007.pdf) | Excerpt; Test: `rf/tests/models.test.js` |
| Converter clipping, spectrum path | Bussgang split of the clipped signal: the carrier's record, else Gaussian samples | derived | Test: power against samples within 0.4 dB (I/Q, ADC), 0.75 dB (real DAC, IF not a simple fraction of Fs); distortion spread flat is tagged `approx` |
| Thermal noise in a real signal | k T Fs / 2 per sample: a real signal has the bandwidth Fs / 2 | definition | Derived; test |
| Zero-order hold, I/Q image ratio | sinc(f/Fs); μx + νx* | standard | Derived |
| RF over fiber | G = (s r η)², N = kT0 + RIN I² R + 2qI R | standard intensity-modulation link ([Cox et al.](https://www.researchgate.net/publication/3120083_Direct-detection_analog_optical_links)) | Excerpt. This is the lossless-match convention; a resistively matched link has about 6 dB less gain |
| Outdoor units (`Lnb`, `Buc`) | input band-pass, `Converter`, then Rapp compression (p = 3) at Psat; gain, noise figure and filter defaults are typical Ku figures. LO leakage is a tone at the LO frequency at the output, with the LO's phase noise and error: -20 dBm on the BUC, none on the LNB unless set; no leak out of the input port | | Illustrative; test (`rf/tests/outdoor-units.test.js`) |
| LO phase-noise mask | `PLL_PHASE_NOISE` | | Illustrative |
| Mixer noise | added at a wanted product: T = T0 (F - 1) g^2, F the noise figure, g^2 the conversion gain; F equals the conversion loss for a passive mixer | standard (Friis; a passive's noise figure is its loss at T0) | Derived; test (`block/tests/noise-accounting.test.js`) |
| Noise of combined bands | noise temperatures add where bands add | noise powers of independent streams add | Test (`block/tests/noise-accounting.test.js`) |
| Mixer spur table | `GENERIC_DBM_SPURS`: spur levels for a generic double-balanced diode mixer, not from a datasheet | | Illustrative |
| Phase noise realisation | noise streams at rates 4^k Hz, each shaped to the mask over [rate/32, rate/8] and interpolated, plus one at the sample rate; blocks sharing one oscillator share the lower streams | derived | Test: within 1 dB of the PLL and DRO masks at 1, 56 and 1000 MHz (`block/tests/phasenoise.test.js`) |
| Converter input noise, quantization | input noise sigma = n LSB adds (n step)^2; quantization error white with step^2 / 12 per rail | standard model | Derived; test (`rf/tests/converter-flaws.test.js`) |
| Dither | rectangular adds step^2/12, triangular 2 step^2/12, shaped is the rectangular one through (1 - z^-1); subtracting takes it out of an ADC's output | derived from the distributions | Derived; test |
| Noise shaping | NTF (1 - z^-1)^L by error feedback; a delta-sigma loop is chains of integrators with the same NTF and a delay of L samples | derived (the loop's transfer function was worked out) | Derived; test. The spectrum assumes white quantization error: a 1-bit loop is tagged `approx` |
| INL and DNL | S-shaped INL = inl x sin(pi x), x from -1 to 1 across the codes; DNL as random code widths of rms dnl, whose running sum is added | choice | Illustrative |
| Unit-element mismatch, dynamic element matching | a unary DAC of 2^bits - 1 elements with rms error e: fixed, the curve is their running sum; random matching picks k elements at random (variance k (N - k) e^2 / N); data-weighted matching rotates through them (first-order shaped) | derived | Derived; test. On the spectrum the matching noise is taken at mid-scale (`approx`) |
| Interleaving mismatch | channel offset o_k, gain g_k and skew t_k: y = (x + t_k dx/dt)(1 + g_k) + o_k; the spectrum is the signal's with copies at j Fs/M weighted by the DFT coefficients of the mismatches (the skew's by (2 pi f)^2) | derived | Derived; test |
| Mix-mode output pulse | +1 for half a period, -1 for the other half: |H| = sin^2(pi u / 2) / (pi u / 2), u = f / Fs, against sinc(u) for a plain hold | derived | Derived; test |
| Gain ranging | attenuation by the smallest number of steps that brings the peak inside full scale, instant attack, one step back after the release time; on the spectrum the peak is taken as the rms times 4 (modulated) or sqrt 2 (one carrier) | choice | Illustrative |
| Crest factor reduction | clipping of the envelope to a limit (keeping the phase), then a band filter, repeated; on the spectrum one clip of a Gaussian signal, whose gain 1 - e^-u + (sqrt(pi u) / 2) erfc(sqrt u) and clipped power p (1 - e^-u) follow from |x|^2 being exponential | derived | Derived; test; the iterations are taken as one clip (`approx`) |
| Oscillator at another frequency | the same oscillator used at f' instead of f: phase noise and spur levels move by 20 log10(f' / f), the error in ppm and the spur offsets stay | standard (frequency multiplication) | Test: `block/tests/oscillator-blocks.test.js` |
| PLL | locked: the reference's error and drift, and inside the loop bandwidth L = max(L_own, L_ref + 20 log10 N); outside, the oscillator's own | the `lockedMask` rule, as for a locked LO | Test: `block/tests/oscillator-blocks.test.js` |
| OCXO mask for an oscillator block | `OCXO_10MHZ` | | Illustrative |
| Oscillator spurs | one line each side of the carrier, as sinusoidal phase modulation of peak 2 x 10^(dBc/20) | small-angle modulation | Derived; test |
| Sample clock error and noise | the converter reads its samples where the clock puts them (cubic interpolation); an ADC also turns each carrier by 2π fc t; phase noise is the timing error φ/(2π fs) | definition | Derived; test: `rf/tests/models.test.js` |
| I/Q imbalance, DC offset and carrier leak | I' = I, Q' = g (Q cos p - I sin p), plus a constant | standard | Derived; test |

## DSP

Windows, FIR design, filtering, resampling, Welch and Bessel functions are tested against SciPy/NumPy golden data
(`tests/golden`). DVB-S2 baseband scrambler: 1 + x^14 + x^15, [ETSI EN 302 307](https://www.etsi.org/deliver/etsi_en/302300_302399/302307/01.02.01_60/en_302307v010201p.pdf)
(Excerpt). CCSDS randomizer x^8 + x^7 + x^5 + x^3 + 1: its opening bytes FF 48 0E C0 9A
are tested in `packages/dsp/tests/golden.test.js`; confirmed only by third-party descriptions
([example](https://github.com/fcialfi/CADU_decode)), and newer CCSDS 131.0-B issues also define a second generator
(Excerpt).

## Analytic spectrum path

| Step | Method | Status |
|---|---|---|
| Filters, cables, DAC droop | \|H\|² of the same FIR the sample engine uses | Test: `spectrum.test.js` |
| Phase noise and spurs | R_y = R_x exp(R_φ(τ) - R_φ(0)), R_φ from the mask integrated over each bin (Gaussian phase) | Derived; test |
| Sample clocks | noise scaled by (f / fs)² at the band's rms frequency, tagged `approx`; the clock's error and any oscillator drift are left out and tagged | choice | |
| Nonlinearity, single carrier | Bussgang split of a cached 8192-sample record ([Bussgang gain](https://arxiv.org/pdf/2012.13337)); the record follows frequency shifts and the stages before it | Test: skirts within about 1 dB for one stage, 1.5 dB for two |
| Memory polynomial | each delay's term split against the signal at that delay (Bussgang) | derived | Test: `rf/tests/models.test.js` |
| Decimator | filtered densities at f + j Fs / M add | standard | Test |
| Copies of one signal combined | powers added; the band is tagged `approx` | phase is not carried | Test |
| Narrow band filter | lengthened to 8 taps per Fs / bandwidth, up to 4095; tagged `approx` below 4 | choice | Test: within 0.1 dB at the center, 0.3 dB at the band edge |
| Nonlinearity, many carriers | Gaussian-input series in generalized Laguerre polynomials | Derived (not from a cited source); test with two carriers within 3.5 dB |
| AGC | settled gain: mean amplitude equals the target | Derived; test |
| Scintillation | average power of a log-normal fade | Derived |

Known gaps: a filter between two nonlinear stages ends the carried record, so the second stage then ignores the
reshaping by the first (about 3 dB worst case on the demo chain driven into compression); spurs of order 2 and above can differ by a few dB; no transients,
constellations or time series.

## Validation against published hardware and tables

Run on 2026-11-25 against documents that were downloaded and read.

### Cables
Library minus datasheet over 135 published points: worst 0.09 dB per 100 ft (RG-11 at 270 MHz); worst relative error
4.5 % among points of 1 dB or more. LDF4-50A holds to 8.8 GHz within its tabulated points sampled in `cables.test.js`.

### Look angles
[Soler and Eisemann, NOAA](https://geodesy.noaa.gov/CORS/Articles/SolerEisemannJSE.pdf): azimuth agrees within
0.0001° on the ellipsoid; elevation within 0.016° with the library's 42 164.17 km radius, and within 0.0002° when the
radius is fitted to 42 241.5 km. The paper states 42 200 km, which does not reproduce its own tables exactly.

### Dish antennas
| Antenna (sheet) | Frequency | Gain dBi | Implied η | Sheet beamwidth | 16 dB taper (default) | Uniform (0 dB) |
|---|---|---|---|---|---|---|
| [Skyware Type 123, 1.2 m](https://tsat.net/wp-content/uploads/2015/11/1.2m-Type-123-Ku-Offset-RT-Class-II-Spec-2.pdf) | 12.0 / 14.3 GHz | 41.8 / 43.3 | 0.66 / 0.66 | 1.5° / 1.2° | 1.42° / 1.19° | 1.23° / 1.03° |
| [Prodelin 1184, 1.8 m](https://fccid.io/ANATEL/00032-11-05810/Data-Sheet-1182-1183-1184/1BD2D2AE-65C5-422B-854E-9A145BC9982B/PDF) | 11.85 / 14.25 GHz | 44.8 / 46.8 | 0.60 / 0.66 | 1.0° / 0.8° | 0.96° / 0.80° | 0.83° / 0.69° |
| [CPI C240M, 2.4 m](https://www.cpii.com/docs/datasheets/607/C240M%20MOBILE%20ANTENNA%20012021_Final.pdf) C | 3.8 / 6.29 GHz | 38.0 / 42.1 | 0.69 / 0.65 | 2.21° / 1.34° | 2.24° / 1.35° | 1.94° / 1.17° |
| CPI C240M Ku | 11.7 / 14.1 GHz | 47.65 / 49.10 | 0.67 / 0.64 | 0.74° / 0.63° | 0.73° / 0.60° | 0.63° / 0.52° |

The sheets imply 67 to 72 λ/D. The default 16 dB edge taper (first sidelobe -23.8 dB) is within 5.5 % of all eight
beamwidths, mean error -1.8 % (3.0 % rms); a uniform aperture is 15 % narrow on average. The default efficiency of
0.65 is representative. Against the 29 - 25 log θ mask these sheets quote, a uniform pattern leaves only 71 % and
82 % of sidelobe peaks under it for the 1.2 m dish (Rx, Tx); 10 dB of taper or more puts all under. Frequencies where
a sheet quotes only a band use its middle; the Prodelin sheet labels both beamwidths "at 11.85 GHz", and the Tx value
is evaluated at 14.25 GHz.

Offset geometry: the [Prodelin 1184 manual](https://newerasystems.net/manuals/prodelin/man-cku-1.8-1184.pdf) value of
22.3° corresponds to `feedAngleDeg` 44.6 (default 40 gives 20°). Cross-polar discrimination at the 1 dB contour is
24 to 27 dB in the model (f/D 0.6 to 0.8, ideal feed) against sheet claims of 26 dB or more (Prodelin) and more than
30 dB (Skyware), so the model is pessimistic for good commercial antennas.

### Noise temperature
Noise density divided by kT from the metadata is 0.00 dB at every stage after the satellite receive dish on the demo
link, both at the nominal drive and with the TWTA driven hard. In the sample engine, the noise an amplifier passes
(isolated by differencing two runs) matches the reported temperature within 0.05 dB up to moderate compression and
within 0.8 dB at 5 dB of overdrive (`spectrum.test.js`). At the edges of an oversampled amplifier's window the noise
floor rolls off with its filters.

## Digital transmitter and receiver (`@rsl/modem`, `@rsl/dsp`)

| Item | Value or method | Source | Status |
|---|---|---|---|
| DVB and CCSDS randomizers | 1 + x^14 + x^15; 1 + x^3 + x^5 + x^7 + x^8 | EN 302 307, CCSDS 131.0-B as implemented in RPPS | Test: `modem/tests/golden.test.js` (against RPPS) |
| Self-synchronizing scramblers | delays 3, 20 (V.35) and 12, 17 (G3RUH) | RPPS `config/scramble/feedthrough`; the V.35 adverse-state detector is not modeled | Test: RPPS-scrambled data descrambles |
| Convolutional code and puncturing | K = 7, 171/133 octal; DVB-S patterns, zero tail | EN 300 421 via RPPS definitions | Test: encoder against RPPS, all five rates |
| Reed-Solomon | GF(256), 0x11D, first root alpha^0; (204,188), (255,223) | EN 300 421 via RPPS. (255,223) here uses the same field and roots, not the CCSDS dual basis | Test: (204,188) parity against RPPS; correction up to t |
| Hamming(7,4), repetition, block interleaver | textbook | none | Derived; tested |
| CRC-16 | CCITT-FALSE, 0x1021, init 0xFFFF | standard check value 0x29B1 | Test |
| DVB-S2 LDPC | IRA codes, normal (64800) and short (16200) frames, all rates; parity address tables, groups of 360, accumulator; normalized min-sum (alpha 0.8, 50 iterations) | EN 302 307-1 5.3.2 and annexes B, C, tables from RPPS `config/fec/block/ldpc` | Test: codewords equal RPPS's; decoding repairs noise; the table covers every group |
| DVB-S2 BCH | GF(2^16) (0x1002D) normal and GF(2^14) (0x402B) short, t = 8, 10 or 12; generator = product of the minimal polynomials of alpha^1, alpha^3 ... alpha^(2t-1) | EN 302 307-1 5.3.1 | Test: codewords equal RPPS's; corrects t errors |
| HDLC framing | flag 0x7E, zero insertion after five 1s, seven 1s abort, bytes least significant bit first | ISO/IEC 13239, ITU-T X.25, RFC 1662 | Test: stuffing, flags, aborts, chunk invariance |
| PPP async, SLIP | flag 0x7E, escape 0x7D XOR 0x20; END 0xC0, ESC 0xDB with 0xDC and 0xDD | RFC 1662, RFC 1055 (as in the RPPS frame definitions) | Test: escapes round trip |
| Ethernet frame | preamble 7 x 0x55, SFD 0xD5, length field, padding to 46 bytes, FCS-32, 12-byte gap | IEEE 802.3 | Test; bit order least significant first |
| MPEG-TS, ATM | 188-byte packets from 0x47, null PID 0x1FFF; 53-byte cells, HEC CRC-8 (x^8+x^2+x+1) + 0x55 | ISO/IEC 13818-1, ITU-T I.432 | Test: HEC of the idle cell header is 0x52 |
| Link catalog | antennas, bands (ITU Radio Regulations allocations in outline), fictional sites, faults | illustrative | Values are illustrative |
| HDLC frame check sequence | CRC-16/X.25 (0x8408 reflected, init 0xFFFF, complemented) and CRC-32 (0xEDB88320) | standard check values 0x906E and 0xCBF43926 for "123456789" | Test |
| Sync word | CCSDS attached sync marker 0x1ACFFC1D, extended with PRBS-15 | CCSDS 131.0-B (marker only); the extension is a choice | Illustrative framing |
| Soft demapping | max-log LLR | textbook | Test: against numpy |
| Coarse frequency estimate | M-th power spectrum of squared-magnitude weighted symbols | Viterbi & Viterbi family; weighting is a choice | Derived; tested end to end |
| Timing detectors | Gardner (1986), Mueller & Muller (1976) | from background knowledge | Test: end to end |
| Uncoded BER | against `metrics.theoryBer` | textbook | Test: `modem/tests/link.test.js` |

## Modem IF and linearizers (`@rsl/rf`)

| Item | Value or method | Source | Status |
|---|---|---|---|
| Locked LO phase noise | max(own mask, reference + 20 log10(f_LO / 10 MHz)) inside the loop bandwidth | standard multiplication rule; the PLL transfer shape is not modeled | Derived |
| 10 MHz reference mask | -95 to -155 dBc/Hz | none | Illustrative |
| Memoryless predistorter | numerical inverse of AM/AM, negated AM/PM | derived | Test: `rf/tests/modem-if.test.js` |
| Memory polynomial, indirect learning | least squares | Ding et al. (2004), from background knowledge | Test: same file |
| IF and reconstruction filters | Butterworth magnitude, linear phase | none | Illustrative |
| Equalizer | CMA (Godard 1980) and decision-directed LMS, normalized step, error limited to 1 | from background knowledge | Test: `modem/tests/equalizer.test.js` |
| RF filter group delay | parabola plus sinusoid, adjustable | typical shape of multiplexer filters; no specific transponder | Illustrative; test: same file |

## Frequency reference (`@rsl/block`, `@rsl/rf`)

| Item | Value or method | Source | Status |
|---|---|---|---|
| Frequency error of a unit | synthesizer frequency x fractional error; the same fraction on a modem's sample clock | standard | Derived; test: `block/tests/reference.test.js` |
| GPS-locked source | 1e-6 ppm | none | Illustrative |
| Holdover | 1e-5 ppm plus 5e-4 ppm per day | none | Illustrative |
| Free-running oven oscillator | 0.05 ppm | none | Illustrative |
| Unit oscillators | the shared model (error, drift, phase noise, spurs), off unless set; the symbol clock follows the static error, not drift | choice | Test: `block/tests/reference.test.js` |
| Own oscillator of an unreferenced unit | modem 2 ppm at 1.2 GHz, LNB 50 ppm at 10.75 GHz, up-converter muted (2 ppm if allowed to run) | none | Illustrative |
| Behavior on loss | free-run or mute, chosen per unit; real equipment differs | none | Illustrative |
| 10 MHz source output, and the lowest level a unit locks to | 13 dBm out of a source, -5 dBm into a unit; a distribution amplifier adds its gain (limit 17 dBm) | none | Illustrative; test: `sandbox/tests/reference-wiring.test.js` |
| Voltage window of a powered unit | works at 12 to 20 V (an LNB's 13 and 18 V), draws 0.3 A, damaged above 1.25 times the top or when reversed; a 22 kHz tone selects an LNB's high-band LO | none | Illustrative; test: `sandbox/tests/coax-power.test.js` |
| Not modeled | lock and warm-up times, cable loss at 10 MHz and ripple on the supply, an LNB's polarization by 13 or 18 V | | |

## Passive parts, interference and atmosphere

ITU-R Recommendations marked **Source** were downloaded from itu.int on 2026-11-25 and the cited equations read.

| Item | Value or method | Source | Status |
|---|---|---|---|
| Rain specific attenuation | k, alpha fits | ITU-R P.838-3 | Source; Test: Table 5 in `rf/tests/itu.test.js` |
| Slant-path rain attenuation, rain XPD, tropospheric scintillation, frequency scaling | sections 2.2.1, 4.1, 2.4.1, 2.2.1.3.2 | ITU-R P.618-14 | Source; trend tests only. The functions take the wet refractivity as an input; `climateAt` gives it for a place |
| Cloud attenuation | double-Debye K_l, section 3.1 | ITU-R P.840-9 | Source; spot values |
| Gaseous specific attenuation | line-by-line, Tables 1 and 2 (extracted from the text), eqs. 1-9 | ITU-R P.676-13 | Source; spot values at 60 and 22 GHz |
| Zenith gas integration | 6.5 K/km lapse, hydrostatic pressure, 2 km vapour scale height, flat layers | simplified standard atmosphere, from background knowledge | Illustrative profile |
| Faraday rotation, group delay, XPD relation | eqs. 4-6 | ITU-R P.531-16 | Source |
| Waveguide loss | TE10 conductor loss; WR dimensions | Pozar, *Microwave Engineering*, from background knowledge | Test: copper WR-90 at 10 GHz |
| Mismatch ripple, couplers, splitters, combiners, diplexer | network theory | textbook | Derived; tested |
| DRO phase-noise mask, transponder LO mask | placeholders | none | Illustrative |
| Solar brightness 120000 f^-0.75 K; Gaussian-beam coupling | commonly quoted approximation | from background knowledge, not checked against a handbook | Excerpt |
| Adjacent-satellite, adjacent-channel C/I | antenna pattern; raised-cosine overlap | derived | Test: within 0.5 dB of the simulated C/(N+I) |
| Low-elevation multipath | flat-surface two-ray | derived | Test |
| GEO station-keeping drift | Kepler orbit with small inclination and eccentricity | derived | Test |
| SGP4 / SDP4 | mechanical translation of the reference C++ | Vallado et al., AIAA 2006-6753, [CelesTrak archive](https://celestrak.org/publications/AIAA/2006-6753/) | Test: published ephemerides within 1 m (`satellite/tests/sgp4.test.js`) |

## Terrestrial prediction and optics

| Item | Method | Source | Status |
|---|---|---|---|
| Water and soil permittivity | double Debye; four-component soil | ITU-R P.527-6, sections 5.1 and 5.2 | Source; spot values |
| Smooth-Earth diffraction | first residue term and line-of-sight interpolation | ITU-R P.526-16, sections 3.1.1 and 3.2 | Source; trend and continuity tests |
| General terrain profile | Bullington construction | ITU-R P.526-16, section 4.5 | Source; trend tests |
| Surface wave | Norton numerical-distance approximation, joined to the diffraction slope | from background knowledge | Illustrative: not compared with P.368 curves |
| Troposcatter | median loss | ITU-R P.617-6, section 4.1; N0 and dN defaults are choices | Source; test: formula value |
| Sporadic E | field strength | ITU-R P.534-6 | Source; test: formula |
| Longley-Rice (ITM) | port of the NTIA C++ | [NTIA/itm](https://github.com/NTIA/itm) | Test: all point-to-point and area cases of the reference (`rf/tests/itm.test.js`) |
| Dual reflectors | magnification (e+1)/\|e-1\|, blockage, spillover direction | textbook geometry | Derived |

## Known limitations

- The models are for teaching. Items marked **Illustrative** here and in `apps/acu/MODELS.md` are placeholders or
  choices without a source.
- DVB-S2 has its forward error correction (BCH and LDPC, normal and short frames), but no BBHEADER, physical-layer
  framing, pilots, PL scrambling, bit interleaver or APSK constellations.
- The modem page simulates in a Web Worker where the browser allows one. The sandbox and the antenna console, and a
  modem page without a worker, simulate on the page's main thread, so heavy set-ups make the page react slowly.
- A single link runs on one core, so the heavier set-ups (140 MHz IF above all) fall behind the fastest time scales.
- Panels cannot be dragged on touch screens (their menus do the same).
