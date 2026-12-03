// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// `npm run smoke`, after `npm run bundle`: opens each bundle on its own, from an empty folder, in a headless browser,
// goes through every lesson or scenario at a wide and a narrow size, and reports errors, requests to the network, a
// missing About dialog, blank plots, a page that is wider than the screen and a bundle that was not minified.
// Usage: npm run smoke [-- <folder for screenshots>]
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch } from "./browser.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pages = { modem: "lesson", acu: "lesson", sandbox: "scenario" };       // page -> the select that picks what to do
const sizes = { wide: { width: 1400, height: 900 }, narrow: { width: 390, height: 800 } };
const shots = process.argv[2] ? resolve(process.argv[2]) : null;
if (shots) mkdirSync(shots, { recursive: true });

const alone = mkdtempSync(join(tmpdir(), "rsl-smoke-"));
const browser = await launch();
const problems = [];
try {
    for (const [name, select] of Object.entries(pages)) {
        copyFileSync(join(root, "bundles", `${name}.html`), join(alone, `${name}.html`));
        const scripts = readFileSync(join(alone, `${name}.html`), "utf8").match(/<script\b[^>]*>[\s\S]*?<\/script>/g) ?? [];
        if (scripts.some(s => /sourceMappingURL=|SPDX-License-Identifier/.test(s)))
            problems.push(`${name}: the bundle holds a source map or source comments`);
        const url = pathToFileURL(join(alone, `${name}.html`)).href;
        for (const [size, box] of Object.entries(sizes)) {
            const page = await browser.page(url, box);
            const report = (where, what) => problems.push(`${name} (${size}${where ? `, ${where}` : ""}): ${what}`);
            await page.wait(1500);
            const ids = await page.run(`[...document.getElementById("${select}").options].map(o => o.value)`);
            if (!ids.length) report("", `nothing to pick in #${select}`);
            for (const id of ids) {
                await page.goto(`${url}?scenario=${encodeURIComponent(id)}`);
                await page.wait(2500);
                const state = await page.run(`(() => {
                    const shown = [...document.querySelectorAll("canvas")].filter(c => c.checkVisibility({ visibilityProperty: true }) && c.width && c.height);
                    const blank = shown.filter(c => { const copy = document.createElement("canvas"); copy.width = c.width; copy.height = c.height;
                        return c.toDataURL() === copy.toDataURL(); }).map(c => c.id || c.closest("[id]")?.id || "?");
                    return { canvases: shown.length, blank, overflow: document.documentElement.scrollWidth - innerWidth };
                })()`);
                if (state.blank.length) report(id, `blank plots: ${state.blank.join(", ")}`);
                if (state.overflow > 1) report(id, `the page is ${state.overflow} px wider than the screen`);
                if (shots) await page.screenshot(join(shots, `${name}-${size}-${id}.png`));
                for (const e of page.errors.splice(0)) report(id, e);
            }
            const about = await page.run(`(() => { document.getElementById("about-button")?.click(); const d = document.getElementById("about-dialog");
                return d?.open ? d.textContent : ""; })()`);
            if (!about.includes("GPL-3.0-or-later") || !about.includes("SGP4")) report("", "the About dialog is missing or incomplete");
            if (shots) await page.screenshot(join(shots, `${name}-${size}-about.png`));
            for (const e of page.errors.splice(0)) report("", e);
            console.log(`${name} (${size}): ${ids.length} opened`);
            await page.close();
        }
    }
} finally {
    await browser.close();
    rmSync(alone, { recursive: true, force: true });
}
if (problems.length) { console.error(`\n${problems.length} problems:\n${problems.join("\n")}`); process.exit(1); }
console.log("no problems found");
