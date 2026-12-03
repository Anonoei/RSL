// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Gathers the markdown of the repository into build/docs/, the folder docs/.vitepress/config.js builds the documentation from, and
// writes the API reference there. Needs `npm run build` first.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "build", "docs");
const { homepage } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

// source in the repository -> page in the documentation
const pages = new Map([
    ["README.md", "index.md"], ["CONTRIBUTING.md", "contributing.md"], ["THIRD-PARTY.md", "third-party.md"],
    ["docs/REFERENCES.md", "references.md"], ["apps/acu/MODELS.md", "acu-models.md"],
]);
for (const app of ["modem", "acu", "sandbox"]) pages.set(`docs/guide/app/${app}.md`, `guide/${app}.md`);
for (const dir of ["packages", "apps"]) for (const name of readdirSync(join(root, dir))) pages.set(`${dir}/${name}/README.md`, `${dir}/${name}.md`);

rmSync(out, { recursive: true, force: true });
cpSync(join(root, "docs", "images"), join(out, "images"), { recursive: true });

for (const [from, to] of pages) {
    // a link to a file that has a page goes to the page; one to any other file of the repository goes to GitHub
    const text = readFileSync(join(root, from), "utf8").replace(/\]\(([^)\s]+)\)/g, (whole, href) => {
        if (/^(?:[a-z]+:|#)/i.test(href)) return whole;
        const [path, anchor] = href.split("#");
        const file = posix.join(posix.dirname(from), path).replace(/\/$/, "");
        const target = pages.get(file) ?? (file.startsWith("docs/images/") ? file.slice("docs/".length) : null);
        const hash = anchor ? `#${anchor}` : "";
        if (target) return `](${posix.relative(posix.dirname(to), target)}${hash})`;
        const kind = statSync(join(root, file)).isDirectory() ? "tree" : "blob";     // throws on a broken link
        return `](${homepage}/${kind}/main/${file}${hash})`;
    });
    mkdirSync(dirname(join(out, to)), { recursive: true });
    writeFileSync(join(out, to), text);
}

// the packages' READMEs have pages of their own, so the API reference leaves them out
const options = join(root, "build", "typedoc.json");
const { packageOptions } = JSON.parse(readFileSync(join(root, "typedoc.json"), "utf8"));
writeFileSync(options, JSON.stringify({ extends: ["../typedoc.json"], packageOptions: { ...packageOptions, readme: "none" } }));
execFileSync(process.execPath, [join(root, "node_modules", "typedoc", "bin", "typedoc"), "--options", options,
    "--plugin", "typedoc-plugin-markdown", "--plugin", "typedoc-vitepress-theme", "--docsRoot", out, "--out", join(out, "api"), "--readme", "none", "--entryFileName", "index.md"],
    { cwd: root, stdio: "inherit" });
console.log(`${pages.size} pages and the API reference -> ${relative(root, out)}/`);
