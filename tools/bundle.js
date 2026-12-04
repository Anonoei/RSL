// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Inline every <script src> of a page into a single self-contained HTML file in bundles/, beside an index page.
// Scripts are minified without renaming, and their comments left out.
import { copyFileSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { minifySync } from "@swc/core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pages = {
    "modem.html": "apps/modem/web/index.html",
    "acu.html": "apps/acu/web/index.html",
    "sandbox.html": "apps/sandbox/web/index.html",
};

const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
// goes at the top of each bundle, since a bundle may be passed on by itself
const NOTICE = `<!--
${pkg.description} (RSL) ${pkg.version}. Copyright (C) 2026 Anonoei.
Free software under the GNU General Public License, version 3 or later, with NO WARRANTY. A link to the license, the
notices for third-party material and the address of the source code are shown by the About button on this page.
Source code: ${pkg.homepage}
-->`;

const STYLE = /<link\b[^>]*?\brel\s*=\s*(["'])stylesheet\1[^>]*?\bhref\s*=\s*(["'])(.*?)\2[^>]*>/gi;
const SCRIPT = /<script\b([^>]*?)\ssrc\s*=\s*(["'])(.*?)\2([^>]*)><\/script>/gi;

const minify = (code) => minifySync(code, { compress: true, mangle: false, format: { comments: false }, sourceMap: false }).code
    .replace(/<(?=\/script|!--)/gi, "<\\");       // would otherwise end or confuse the block

function inline(page) {
    const html = readFileSync(resolve(root, page), "utf8");
    // a replacer function, so `$` in the sources is not read as a replacement pattern
    const read = (src, what) => {
        const file = resolve(root, dirname(page), src);
        try { return readFileSync(file, "utf8"); }
        catch (err) {
            if (err.code !== "ENOENT") throw err;
            throw new Error(`${page}: missing ${relative(root, file)} (run \`npm run build\` first)`, { cause: err });
        }
    };
    const styled = html.replace(STYLE, (tag, q1, q2, href) => {
        if (/^(?:[a-z]+:)?\/\//i.test(href)) return tag;
        return `<style>\n${read(href).replace(/<(?=\/style|!--)/gi, "<\\").trimEnd()}\n</style>`;
    });
    const noticed = styled.replace(/^<!doctype html>/i, (doctype) => `${doctype}\n${NOTICE}`)
        .replace(/<script>([\s\S]*?)<\/script>/g, (tag, code) => `<script>\n${minify(code)}\n</script>`);     // the page's own
    return noticed.replace(SCRIPT, (tag, before, quote, src, after) => {
        if (/^(?:[a-z]+:)?\/\//i.test(src)) return tag;     // remote scripts stay as links
        const file = resolve(root, dirname(page), src);
        let code;
        try { code = readFileSync(file, "utf8"); }
        catch (err) {
            if (err.code !== "ENOENT") throw err;
            throw new Error(`${page}: missing ${relative(root, file)} (run \`npm run build\` first)`, { cause: err });
        }
        return `<script${before}${after}>\n${minify(code)}\n</script>`;
    });
}

mkdirSync(resolve(root, "bundles"), { recursive: true });
for (const [name, page] of Object.entries(pages)) {
    const out = inline(page);
    writeFileSync(resolve(root, "bundles", name), out);
    console.log(`${page} -> bundles/${name} (${(Buffer.byteLength(out) / 1024).toFixed(0)} KiB)`);
}
copyFileSync(resolve(root, "site/index.html"), resolve(root, "bundles/index.html"));
console.log("site/index.html -> bundles/index.html");
