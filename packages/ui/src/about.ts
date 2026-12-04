// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
/* The About dialog: version, copyright, the warranty and license notices, and where the source is. The pages work
 * offline, so the third-party notices are part of the script; the license is linked. */
import { element } from "./dom";
import { LEGAL } from "./legal";

/** a titled block that opens to show a long text */
function folded(title: string, text: string) {
    const d = document.createElement("details"), pre = element("pre", text);
    pre.tabIndex = 0;       // so that the text can be scrolled from the keyboard
    d.append(element("summary", title), pre);
    return d;
}

/** a paragraph that ends in a link, shown as its address so that it can be read offline */
function linked(label: string, url: string) {
    const p = element("p", `${label}: `), a = element("a", url);
    a.href = url; a.target = "_blank"; a.rel = "noopener";
    p.append(a);
    return p;
}

/** builds the dialog (once) and returns it; `name` is the page's name */
export function aboutDialog(name = document.title) {
    const d = document.createElement("dialog");
    d.id = "about-dialog"; d.setAttribute("aria-labelledby", "about-title");
    const title = element("h2", `${name} ${LEGAL.version}`); title.id = "about-title";
    const close = document.createElement("form"); close.method = "dialog"; const shut = element("button", "Close"); shut.autofocus = true;     // not the first link
    close.append(shut);
    d.append(title,
        element("p", "A training tool for radio-frequency systems. Its models are simplified: do not use it to design or operate real equipment."),
        element("p", "Copyright (C) 2026 Anonoei"),
        element("p", "This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version."),
        element("p", "This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details."),
        linked("License (GPL-3.0-or-later)", `${LEGAL.source}/blob/main/LICENSE`),
        linked("Source code", LEGAL.source),
        folded("Third-party material", LEGAL.thirdParty),
        close);
    document.body.appendChild(d);
    return d;
}
