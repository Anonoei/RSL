// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
export { R_GEO, geoLook, lookTo, lookEcef, geoSatPosition } from "./look";
export type { Look } from "./look";
export * from "./orbit";
export { stationFeedTilt } from "./polarization";
export { MODCODS, modcod } from "./modcod";
export type { ModCod } from "./modcod";
export { makeCarriers, carrierAt, occupiedHz, lineWidthHz, reachHz } from "./carriers";
export type { Carrier, CarrierKind } from "./carriers";
export { makeTransponders, otherPol, EDGE_HZ } from "./transponder-plan";
export type { Transponder, Pol, PlanBand } from "./transponder-plan";
export { gainAt, intermodK, driveFor, scheduledDrive, saturatedUplinkCn0, relayDensity, channelShape } from "./operating-point";
export { TransponderBlock, transponderTraffic } from "./transponder-block";
export { addTransponder, powerFromFluxDbm, TRANSPONDER_LO_PHASE_NOISE } from "./transponder";
export { geoStationKeeping } from "./drift";
export { Sgp4Orbit, tleChecksum } from "./sgp4";
export type { Sgp4Options } from "./sgp4";
export type { TransponderOptions } from "./transponder";
