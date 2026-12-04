// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// The "Load content" button of the pages; reading the files is done by rsl.content.
import { load } from "@rsl/content";

/**
 * The "Load content" button of a page: reads the files a person picks (never running them), gives each to `addContent`
 * and says what is wrong with one that is refused; `onLoaded` is called when any was taken.
 */
export function contentButton(addContent: (object: any, name?: string) => void, onLoaded: () => void) {
    const box = document.createElement("span"), button = document.createElement("button"), input = document.createElement("input"), message = document.createElement("div");
    button.textContent = "Load content"; button.id = "content-button"; button.title = "Add lessons, scenarios or sites from a file (kept until the page is reloaded)";
    input.type = "file"; input.id = "content-file"; input.accept = ".js,.json"; input.multiple = true; input.hidden = true;
    message.id = "content-message"; message.setAttribute("role", "alert"); message.title = "Click to close"; message.hidden = true;
    message.onclick = () => { message.hidden = true; };
    button.onclick = () => input.click();
    input.onchange = async () => {
        const files = [];
        for (const file of input.files ?? []) files.push({ name: file.name, text: await file.text() });
        const { taken, wrong } = load(files, addContent);
        input.value = "";           // so that the same file can be picked again once corrected
        message.textContent = wrong.join("\n");
        message.hidden = !wrong.length;
        if (taken) onLoaded();
    };
    box.append(button, input, message);
    return box;
}
