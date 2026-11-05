// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/**
 * `tiltDeg` (link frame) of a ground station's linear feed.
 * `feedDeg` is the physical feed rotation seen from behind the dish looking at the satellite, counter-clockwise
 * positive, 0 = local horizontal, 90 = local vertical. `skewDeg` is `Look.skewDeg` (same view and sense): the angle
 * of the satellite's vertical from the local vertical. The feed is aligned when feedDeg = skewDeg (+90 for V).
 * Uplink and downlink differ in sign because the link frame is viewed from opposite ends.
 */
export function stationFeedTilt(feedDeg: number, skewDeg: number, direction: "uplink" | "downlink"): number {
    return direction === "downlink" ? feedDeg - skewDeg : skewDeg - feedDeg;
}
