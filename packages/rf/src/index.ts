// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// core
export * from "./core/util";
export * from "./core/bands";
export { DelayLine, delayTaps, DELAY_BULK } from "./core/delay";
// components
export { ThermalNoise, Attenuator, Cable } from "./components/passives";
export { Coupler, Splitter, PowerCombiner, Mismatch, Waveguide, WAVEGUIDES, waveguideDbPerM, GainShape, Diplexer, Isolator, PhaseShifter, DummyLoad, Circulator, RfSwitch } from "./components/passive-rf";
export { UplinkPowerControl, PowerControl, scaleRainAttenuation } from "./components/upc";
export { CABLES, cableDbPer100ft } from "./components/cables";
export type { CableType } from "./components/cables";
export { Amplifier } from "./components/amplifier";
export * from "./components/nonlinear";
export { nonlinearPsd, operatingNoiseGain } from "./components/nonlinear-psd";
export { Converter, PLL_PHASE_NOISE, DRO_PHASE_NOISE, OCXO_10MHZ, lockedMask, maskLinear, integratedPhaseNoise } from "./components/frequency-converter";
export { Interpolator, Decimator, Duc, IfFilter } from "./components/if-modem";
export { Predistorter, predistortModel, cascadeModels, MemoryPolynomial, fitMemoryPolynomial } from "./components/linearizer";
export type { PredistortOptions, MemoryCoefficients } from "./components/linearizer";
export type { PhaseNoiseMask } from "./components/frequency-converter";
export { Dac, Adc, Ddc, Agc } from "./components/data-converters";
export { CrestFactorReduction } from "./components/crest-factor";
export { Rfof } from "./components/rfof";
// antennas
export { AntennaBase } from "./antennas/base";
export type { Toward } from "./antennas/base";
export { OverGroundAntenna } from "./antennas/over-ground";
export type { Field } from "./antennas/over-ground";
export { WireAntenna, dipoleDirectivity } from "./antennas/wire";
export { YagiAntenna } from "./antennas/yagi";
export { Antenna, PolRotation, dishGain, hpbwDeg, pointingLossDb, sidelobeEnvelopeDbi, dishPatternDbi } from "./antennas/dish";
export { jones, plf, xpdFromAxialRatio } from "./antennas/polarization";
export type { Jones } from "./antennas/polarization";
export { aperturePattern, dualReflector, blockageFactor, ruzeFactor, beamSquintDeg, dishOffsetDeg, offsetFromRimDeg, reflectorBeamwidthDeg, reflectorResponse, couplingGain } from "./antennas/pattern";
export type { Reflector, Response } from "./antennas/pattern";
// propagation
export * from "./propagation/geodesy";
export * from "./propagation/climate";
export * from "./propagation/atmospheric-noise";
export { FreeSpacePath } from "./propagation/freespace";
export { Atmosphere } from "./propagation/atmosphere";
export * from "./propagation/ground";
export * from "./propagation/external-noise";
export * from "./propagation/terrestrial";
export * from "./propagation/ionosphere";
export { HfChannel, HF_CONDITIONS } from "./propagation/hf-channel";
export type { HfCondition } from "./propagation/hf-channel";
// analysis
export * from "./analysis/linkbudget";
export * from "./analysis/interference";
// ITU-R prediction methods and further path effects
export * from "./propagation/itu";
export { Depolarizer, Ionosphere, LowElevationMultipath } from "./propagation/depolarization";
export * from "./propagation/groundwave";
export * from "./propagation/itm";
export { Lna, Sspa, Twta, Limiter } from "./components/amplifier-units";
export { PowerMeter, FrequencyCounter } from "./components/instruments";
export type { Reading } from "./components/instruments";
export { Lnb, Buc } from "./components/outdoor-units";
