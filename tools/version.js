// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// One semantic version (semver.org) for the whole repository.
//   npm run set-version                      shows it, and fails if any package differs
//   npm run set-version -- minor             or major, patch, or a version such as 1.0.0-rc.1: writes it everywhere
//   node tools/version.js --tag v0.2.0       fails unless the tag is `v` and the version
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NUMBER = "(0|[1-9]\\d*)", PART = "(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)";
const SEMVER = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}(-${PART}(?:\\.${PART})*)?$`);

const files = () => ["package.json", ...["packages", "apps"].flatMap(dir => readdirSync(join(root, dir)).map(name => `${dir}/${name}/package.json`))];
const read = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
const DEPENDENCIES = ["dependencies", "devDependencies", "peerDependencies"];

/** the version of the repository; throws if it is not one, or a package or a dependency between packages differs */
export function version() {
    const all = files().map(file => [file, read(file)]), wanted = all[0][1].version, own = new Set(all.map(([, p]) => p.name));
    if (!SEMVER.test(wanted)) throw new Error(`package.json: "${wanted}" is not a semantic version`);
    for (const [file, pkg] of all) {
        if (pkg.version !== wanted) throw new Error(`${file} has version ${pkg.version}, the root has ${wanted}`);
        for (const key of DEPENDENCIES) for (const [name, v] of Object.entries(pkg[key] ?? {})) {
            if (own.has(name) && v !== wanted) throw new Error(`${file} depends on ${name} ${v}, not ${wanted}`);
        }
    }
    return wanted;
}

/** the version after this one; `to` is "major", "minor", "patch" or a version */
function next(now, to) {
    if (SEMVER.test(to)) return to;
    const [, ...m] = now.match(SEMVER), [major, minor, patch] = m.slice(0, 3).map(Number), pre = !!m[3];
    // a pre-release comes before its version, so finishing one may only mean dropping its suffix
    if (to === "major") return pre && !minor && !patch ? `${major}.0.0` : `${major + 1}.0.0`;
    if (to === "minor") return pre && !patch ? `${major}.${minor}.0` : `${major}.${minor + 1}.0`;
    if (to === "patch") return `${major}.${minor}.${pre ? patch : patch + 1}`;
    throw new Error(`"${to}" is not major, minor, patch or a semantic version`);
}

function set(to) {
    const wanted = next(version(), to), all = files().map(file => [file, read(file)]), own = new Set(all.map(([, p]) => p.name));
    for (const [file, pkg] of all) {
        pkg.version = wanted;
        for (const key of DEPENDENCIES) for (const name of Object.keys(pkg[key] ?? {})) if (own.has(name)) pkg[key][name] = wanted;
        const indent = readFileSync(join(root, file), "utf8").match(/^[ \t]+/m)?.[0] ?? 4;
        writeFileSync(join(root, file), `${JSON.stringify(pkg, null, indent)}\n`);
    }
    execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: root, stdio: "inherit" });
    return wanted;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const [first, second] = process.argv.slice(2);
    try {
        if (first === "--tag") {
            const v = version();
            if (second !== `v${v}`) throw new Error(`the tag is ${second}, the version is ${v}: it should be v${v}`);
            console.log(v);
        } else console.log(first ? set(first) : version());
    } catch (err) {
        console.error(`version: ${err.message}`);
        process.exit(1);
    }
}
