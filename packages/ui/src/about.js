// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The About dialog: version, copyright, the warranty and license notices, and where the source is. The pages work
 * offline, so the full texts are part of the script. */
import { element } from "./dom.js";
import { LEGAL } from "./legal.js";

/** a titled block that opens to show a long text */
function folded(title, text) {
    const d = document.createElement("details"), pre = element("pre", text);
    pre.tabIndex = 0;       // so that the text can be scrolled from the keyboard
    d.append(element("summary", title), pre);
    return d;
}

/** builds the dialog (once) and returns it; `name` is the page's name */
export function aboutDialog(name = document.title) {
    const d = document.createElement("dialog");
    d.id = "about-dialog"; d.setAttribute("aria-labelledby", "about-title");
    const title = element("h2", `${name} ${LEGAL.version}`); title.id = "about-title";
    const close = document.createElement("form"); close.method = "dialog"; close.append(element("button", "Close"));
    d.append(title,
        element("p", "A training tool for radio-frequency systems. Its models are simplified: do not use it to design or operate real equipment."),
        element("p", "Copyright (C) 2026 Anonoei"),
        element("p", "This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version."),
        element("p", "This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details."),
        element("p", `Source code: ${LEGAL.source} (releases also include it as an archive).`),
        folded("License (GNU GPL, version 3)", LEGAL.license),
        folded("Third-party material", LEGAL.thirdParty),
        close);
    document.body.appendChild(d);
    return d;
}
