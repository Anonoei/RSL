// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
export { Simulator, INTERLOCK_DB, POINTING_LIMIT_BEAMWIDTHS, POL_LIMIT_DEG } from "./sim";
export type { SimulatorOptions } from "./sim";
export { KU, CBAND, BANDS, polTilt, otherPol, isCircular, polName, polJones, toIf, fromIf } from "./scenario/band";
export type { Band, BandName, Pol } from "./scenario/band";
export { MODCODS, modcod } from "./scenario/modcod";
export type { ModCod } from "./scenario/modcod";
export { makeSky, makeSatellites, MIN_ELEVATION_DEG } from "./scenario/satellites";
export type { Orbiter, Satellite, Beacon } from "./scenario/satellites";
export { makeTransponders } from "./scenario/transponders";
export type { Transponder } from "./scenario/transponders";
export { makeCarriers, carrierAt, occupiedHz, lineWidthHz, reachHz } from "./scenario/carriers";
export type { Carrier } from "./scenario/carriers";
export { beamLossDb, beamContour, satView } from "./scenario/footprint";
export type { Beam } from "./scenario/footprint";
export { addContent } from "./content";
export { SITES, DISH_SIZES, ANTENNAS, TRAVEL_MARGIN_DEG, antennaPackage, azimuthTravel, visibleBelt, antennaOf, reflectorOf } from "./scenario/station";
export type { Site, AntennaPackage, AntennaRecord, AxisSpec, BeltView } from "./scenario/station";
export { Axis } from "./mechanics/axis";
export type { Speed } from "./mechanics/axis";
export { Pedestal, AXES, NO_ERRORS, randomErrors } from "./mechanics/pedestal";
export type { InstallErrors, AxisName } from "./mechanics/pedestal";
export { lookAt, atmosphereDb, antennaTempK, systemTempK, chainGainDb } from "./link/environment";
export { gainAt, intermodK, driveFor, scheduledDrive, saturatedUplinkCn0, relayDensity, channelShape } from "./link/transponder-state";
export {
    transmitter, computeUplink, nocReport, clearSlot, clearSlots, eirpToward, txBandwidthHz, NOC_LIMITS, MAX_CARRIERS,
} from "./link/uplink";
export type { UplinkSettings, UplinkCarrier, UplinkHit, Emission, Transmitter, NocReport, UplinkContext } from "./link/uplink";
export { thirdOrder, REGROWTH } from "./link/intermod";
export { demodulate, uncodedBer, symbolPoints } from "./link/modem";
export type { Demod } from "./link/modem";
export { computeDownlink } from "./link/downlink";
export type { Component, Received, Port } from "./link/downlink";
export { spectrum, bandPower, powerIn, quality, noisyDbm } from "./link/receivers";
export type { SpectrumSettings, Quality } from "./link/receivers";
export { Operations, ACCESS_CODES, MODES, FAULTS, MAX_ATTEMPTS, LOCKOUT_S, RESTART_S, WIND_WARNING } from "./operations";
export type { Role, Mode, FaultKind, Alarm, TestLine, Action } from "./operations";
export { Acu, ROUTINES, PEAK_MARGIN_DB } from "./control/acu";
export type { Plant, Target, Reference } from "./control/acu";
export {
    moveTo, measure, stepTrack, acquire, polOptimize, autoPeak, programTrack, SCAN_RADIUS_DEG, PLAN_MATCH_MIN,
} from "./control/routines";
export { wrap180, wrapPol } from "./util";
export { aperturePattern } from "@rsl/rf";
export {
    LESSONS, CONTROLS, PANELS, STEPS, lesson, valuesFor, create, firstSatellite, evaluator, assignment,
} from "./lessons";
export type { Lesson, AcuControl, Setting, Step, Assignment } from "./lessons";
export { GoalTracker } from "@rsl/block";
export type { Goal } from "@rsl/block";
export * from "./visibility";
