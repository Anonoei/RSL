// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
import type { Control, Values } from "./types";
import * as ui from "@rsl/ui";
import { controlList } from "./controls";
import { IF_STAGES, STAGES } from "./tables";

// ------------------------------------------------------------ settings as text, for a page address (rsl.ui reads and writes them)
export const formatSettings = (values: Values, base: Values) => ui.formatSettings(values, base);
export const fitValue = (control: Control, text: string) => ui.fitValue(control, text);
/** reads "id:value,id:value" as [id, value] pairs, leaving out anything a control would not accept */
export const parseSettings = (text: string) => ui.parseSettings(text, controlList());
/** reads "id,id": the ids of stages and, if `withControls`, of controls; unknown ones are left out */
/** the items (and whole owners) in a lesson link's `hide` or `show`; anything else is left out */
export const parseItems = (text: string) => text.split(",").map(x => x.trim()).filter(x => /^(@?\w+)(\/(setting|reading|plot|truth)\/[\w@ .-]+)?$/.test(x));

export function parseIds(text: string, withControls = false) {
    const known = new Set([...STAGES, ...IF_STAGES].map(([id]) => id));
    if (withControls) for (const id of controlList().keys()) known.add(id);
    return ui.parseIds(text, known);
}
