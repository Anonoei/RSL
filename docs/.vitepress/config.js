// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Documentation site. `npm run docs` gathers the pages into build/docs/ (tools/gen-docs.js), then builds them into
// bundles/docs/, beside the pages of the apps.
import { readFileSync } from "node:fs";
import { defineConfig } from "vitepress";

const api = JSON.parse(readFileSync(new URL("../../build/docs/api/typedoc-sidebar.json", import.meta.url), "utf8"));
const page = (text, link) => ({ text, link });
const packages = ["rsl", "ndarray", "fft", "dsp", "block", "modem", "rf", "satellite", "content", "ui"];

export default defineConfig({
    title: "RSL",
    description: "Radio Systems Lab",
    base: "/RSL/docs/",
    srcDir: "../build/docs",
    outDir: "../bundles/docs",
    themeConfig: {
        search: { provider: "local" },
        socialLinks: [{ icon: "github", link: "https://github.com/Anonoei/RSL" }],
        nav: [page("Guides", "/guide/sandbox"), page("API", "/api/"), { text: "Apps", link: "https://anonoei.github.io/RSL/" }],
        sidebar: {
            "/api/": [{ text: "API", link: "/api/", items: api }],
            "/": [
                { text: "Guides", items: [page("Sandbox", "/guide/sandbox"), page("Modem", "/guide/modem"), page("ACU", "/guide/acu")] },
                { text: "Models", items: [page("Models and sources", "/references"), page("ACU models", "/acu-models")] },
                { text: "Packages", items: packages.map(name => page(name, `/packages/${name}`)) },
                { text: "Apps", items: ["sandbox", "modem", "acu"].map(name => page(name, `/apps/${name}`)) },
                { text: "Project", items: [page("Contributing", "/contributing"), page("Third-party material", "/third-party"), page("API reference", "/api/")] },
            ],
        },
    },
});
