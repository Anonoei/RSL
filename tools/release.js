// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// `npm run release`: builds, checks and gathers everything that is handed out into release/rsl-<version>/ and one archive
// of that folder. It needs a clean working tree, so that the source archive is the source of the bundles.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const name = `rsl-${pkg.version}`, out = join(root, "release", name);

const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: "inherit" });
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const fail = (why) => { console.error(`release: ${why}`); process.exit(1); };

const workspaces = ["packages", "apps"].flatMap(dir => readdirSync(join(root, dir)).map(name => `${dir}/${name}`));
for (const file of ["package.json", ...workspaces.map(p => `${p}/package.json`)]) {
    const { version } = JSON.parse(readFileSync(join(root, file), "utf8"));
    if (version !== pkg.version) fail(`${file} has version ${version}, the root has ${pkg.version}`);
}
if (git("status", "--porcelain")) fail("the working tree has changes that are not committed (see `git status`)");
const commit = git("rev-parse", "HEAD");

// start from nothing, so that no stale file can end up in a bundle
for (const p of workspaces) rmSync(join(root, p, "dist"), { recursive: true, force: true });
rmSync(join(root, "bundles"), { recursive: true, force: true });
for (const script of ["typecheck", "build", "test-all", "bundle", "smoke"]) run("npm", "run", script);

rmSync(join(root, "release"), { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, "bundles"), out, { recursive: true });
cpSync(join(root, "LICENSE"), join(out, "LICENSE.txt"));     // with an extension, so that a browser shows it
// the pages hold their content already; these are for instructors to copy from
for (const app of ["modem", "acu", "sandbox"]) cpSync(join(root, "apps", app, "content"), join(out, "content", app), { recursive: true });

const style = `
    :root { color-scheme: light dark; }
    body { font: 16px/1.5 system-ui, sans-serif; max-width: 52rem; margin: 0 auto; padding: 24px 16px; }
    li { margin-bottom: 6px; }
    table { border-collapse: collapse; display: block; overflow-x: auto; }
    th, td { border: 1px solid #8886; padding: 4px 8px; text-align: left; vertical-align: top; }
    code, pre { font-size: 0.9em; }
    pre { overflow-x: auto; }
`;
const html = (title, body) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${style}</style>
</head>
<body>
${body}
</body>
</html>
`;

// the documents, as web pages: [source, page in the release]
const DOCUMENTS = [
    ["docs/guide/app/modem.md", "guide/modem.html"], ["docs/guide/app/acu.md", "guide/acu.html"], ["docs/guide/app/sandbox.md", "guide/sandbox.html"],
    ["docs/REFERENCES.md", "REFERENCES.html"], ["THIRD-PARTY.md", "THIRD-PARTY.html"],
    ["apps/acu/MODELS.md", "ACU-MODELS.html"],
];
const pages = new Map(DOCUMENTS.map(([from, to]) => [join(root, from), join(out, to)]));
pages.set(join(root, "LICENSE"), join(out, "LICENSE.txt"));
for (const [from, to] of DOCUMENTS) {
    // a link to another document goes to its page; one to a file that is not in the release keeps its text only
    const body = marked.parse(readFileSync(join(root, from), "utf8")).replace(/<a href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g, (whole, href, rest, text) => {
        if (/^(?:[a-z]+:|#)/i.test(href)) return whole;
        const [path, anchor] = href.split("#"), target = pages.get(resolve(root, dirname(from), path));
        return target ? `<a href="${relative(dirname(join(out, to)), target)}${anchor ? `#${anchor}` : ""}"${rest}>${text}</a>` : text;
    });
    const title = readFileSync(join(root, from), "utf8").match(/^# (.+)$/m)?.[1] ?? name;
    mkdirSync(dirname(join(out, to)), { recursive: true });
    writeFileSync(join(out, to), html(title, body));
}
git("archive", "--format=tar.gz", `--prefix=${name}-source/`, "-o", join(out, `${name}-source.tar.gz`), "HEAD");

writeFileSync(join(out, "README.txt"), `RSL ${pkg.version}

Open index.html in a web browser. Nothing needs to be installed and no network connection is needed.

  modem.html     RSL Modem: from bits to a modem output, through an amplifier and a channel, and back
  acu.html       RSL ACU: a satellite antenna controller simulator
  sandbox.html   RSL Sandbox: build, run and share graphs of RF blocks
  guide/         how to use each page, for students and instructors
  content/       the lessons, scenarios and sites of the pages, as examples for your own (Load content)
  REFERENCES.html, ACU-MODELS.html
                 the models and constants, their sources and how far they were checked

RSL is free software under the GNU General Public License, version 3 or later (LICENSE.txt), and comes with NO WARRANTY.
Material from others is listed in THIRD-PARTY.html. The complete source code is in ${name}-source.tar.gz
(commit ${commit}); please keep it with the pages when you pass them on.
${pkg.homepage}
`);

writeFileSync(join(out, "index.html"), html(`RSL ${pkg.version}`, `<h1>RSL ${pkg.version}</h1>
<p>A training tool for radio-frequency systems. Its models are simplified: do not use it to design or operate real equipment.</p>
<ul>
    <li><a href="modem.html">RSL Modem</a>: from bits to a modem output, through an amplifier and a channel, and back. (<a href="guide/modem.html">Guide</a>)</li>
    <li><a href="acu.html">RSL ACU</a>: point, peak and polarize a satellite antenna, then transmit. (<a href="guide/acu.html">Guide</a>)</li>
    <li><a href="sandbox.html">RSL Sandbox</a>: build, run and share graphs of RF blocks. (<a href="guide/sandbox.html">Guide</a>)</li>
</ul>
<p><a href="REFERENCES.html">Models, sources and known limitations</a> (and <a href="ACU-MODELS.html">those of RSL ACU</a>).</p>
<p>Free software under the <a href="LICENSE.txt">GNU GPL, version 3 or later</a>, with no warranty.
<a href="THIRD-PARTY.html">Third-party material</a>. <a href="${name}-source.tar.gz">Source code</a>.</p>`));

const files = (dir) => readdirSync(dir).flatMap(f => { const path = join(dir, f); return statSync(path).isDirectory() ? files(path) : [path]; });
const sums = files(out).sort().map(f => `${createHash("sha256").update(readFileSync(f)).digest("hex")}  ${relative(out, f)}`);
writeFileSync(join(out, "SHA256SUMS"), sums.join("\n") + "\n");
run("tar", "-czf", join("release", `${name}.tar.gz`), "-C", "release", name);
if (!existsSync(join(root, "release", `${name}.tar.gz`))) fail("the archive was not written");
console.log(`\nrelease: release/${name}/ and release/${name}.tar.gz (commit ${commit.slice(0, 8)})`);
