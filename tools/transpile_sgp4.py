# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Anonoei
"""Mechanical C++ -> TypeScript translation of the SGP4 core of the AIAA 2006-6753 reference code.

Usage: python3 tools/transpile_sgp4.py <path to SGP4.cpp> packages/satellite/src/sgp4-core.ts
"""
import re, sys

src = open(sys.argv[1], encoding="latin-1").read()
src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
src = re.sub(r"//[^\n]*", "", src)
src = "\n".join(l.rstrip() for l in src.split("\n") if l.strip() and not l.lstrip().startswith("#"))

NAMES = ["dpper", "dscom", "dsinit", "dspace", "initl", "sgp4init", "sgp4"]

def block(s, start, open_ch, close_ch):
    depth = 0
    for k in range(start, len(s)):
        depth += s[k] == open_ch
        depth -= s[k] == close_ch
        if depth == 0:
            return k
    raise ValueError("unbalanced")

funcs = {}
for name in NAMES:
    for m in re.finditer(r"(?:static\s+)?(?:void|bool)\s+" + name + r"\s*\(", src):
        p0 = m.end() - 1
        p1 = block(src, p0, "(", ")")
        rest = src[p1 + 1:].lstrip()
        if not rest.startswith("{"):
            continue                                    # a prototype
        b0 = src.index("{", p1)
        funcs[name] = (src[p0 + 1:p1], src[b0 + 1:block(src, b0, "{", "}")])
        break
    assert name in funcs, name

def params(sig):
    out = []
    for p in sig.split(","):
        p = " ".join(p.split())
        arr = re.search(r"(\w+)\s*\[\d*\]$", p)
        nm = arr.group(1) if arr else re.findall(r"\w+", p)[-1]
        ref = "&" in p and "elsetrec" not in p
        out.append((nm, ref))
    return out

sigs = {n: params(funcs[n][0]) for n in NAMES}

def split_args(a):
    out, depth, cur = [], 0, ""
    for c in a:
        depth += c in "([{"
        depth -= c in ")]}"
        if c == "," and depth == 0:
            out.append(cur.strip()); cur = ""
        else:
            cur += c
    out.append(cur.strip())
    return out

def declarations(body):
    def repl(m):
        const, items = m.group(2), split_args(m.group(4))
        out = []
        for it in items:
            arr = re.match(r"^(\w+)\s*\[(\d+)\]$", it)
            if arr:
                out.append(f"{arr.group(1)} = new Array({arr.group(2)}).fill(0)")
            elif "=" in it:
                out.append(" ".join(it.split()))
            else:
                out.append(f"{it} = 0")
        return f"{m.group(1)}{'const' if const else 'let'} {', '.join(out)};"
    return re.sub(r"(^[ \t]*|(?<=[;{}])\s*)(const\s+)?(double|int|bool)\s+([^;()]*(?:\([^;]*\))?[^;]*);", repl, body, flags=re.M)

def calls(body):
    for name in NAMES + ["getgravconst"]:
        pos = 0
        while True:
            m = re.compile(r"(?<![\w.])" + name + r"\s*\(").search(body, pos)
            if not m:
                break
            p0 = m.end() - 1
            p1 = block(body, p0, "(", ")")
            end = body.index(";", p1) + 1
            args = split_args(body[p0 + 1:p1])
            if name == "getgravconst":
                fields = args[1:]
                new = "{ const g_ = getgravconst(%s); %s }" % (args[0], " ".join(f"{a} = g_.{a.split('.')[-1]};" for a in fields))
            else:
                sig = sigs[name]
                assert len(args) == len(sig), (name, len(args), len(sig))
                refs = [(sig[i][0], a) for i, a in enumerate(args) if sig[i][1]]
                vals = [a for i, a in enumerate(args) if not sig[i][1]]
                obj = ", ".join(f"{k}: {a}" for k, a in refs)
                back = " ".join(f"{a} = o_.{k};" for k, a in refs)
                lead = ["o_"] if refs else []
                call = f"{name}({', '.join(lead + vals)});"
                new = ("{ const o_ = { %s }; %s %s }" % (obj, call, back)) if refs else call
            body = body[:m.start()] + new + body[end:]
            pos = m.start() + len(new)
    return body

out = ["// @ts-nocheck",
       "/*",
       " * SGP4 / SDP4 propagator, translated mechanically (tools/transpile_sgp4.py) from the C++ reference code of",
       " * Vallado, Crawford, Hujsak and Kelso, \"Revisiting Spacetrack Report #3\", AIAA 2006-6753, as distributed by",
       " * CelesTrak. Variable names follow the original. Verified against its published ephemerides (tests/sgp4.test.js).",
       " *",
       " * Source: https://celestrak.org/publications/AIAA/2006-6753/. Its authors state that there is no license on the code",
       " * and that it may be used for any purpose; they ask for this citation and link. See THIRD-PARTY.md.",
       " */",
       "const { sin, cos, sqrt, pow, floor, atan2 } = Math, fabs = Math.abs, pi = Math.PI;",
       "const fmod = (a, b) => a % b;", ""]
for name in NAMES:
    sig, body = funcs[name]
    ps = sigs[name]
    body = re.sub(r"\n[ \t]*strcpy(?:_s)?\([^;]*;", "", body)
    body = declarations(body)
    # reference parameters live in the object `o`
    for nm, ref in ps:
        if ref:
            body = re.sub(r"(?<![\w.])" + nm + r"\b(?!\s*:)", "o." + nm, body)
    body = calls(body)
    vals = [nm for nm, ref in ps if not ref]
    lead = ["o"] if any(r for _, r in ps) else []
    head = ("export " if name in ("sgp4init", "sgp4") else "") + f"function {name}({', '.join(lead + vals)}) {{"
    out += [head, body.strip("\n"), "}", ""]

# epoch conversion used by initl
out.append('''export function gstime_SGP4(jdut1) {
    const tut1 = (jdut1 - 2451545.0) / 36525.0;
    let temp = -6.2e-6 * tut1 * tut1 * tut1 + 0.093104 * tut1 * tut1 + (876600.0 * 3600 + 8640184.812866) * tut1 + 67310.54841;
    temp = (temp * (pi / 180.0) / 240.0) % (2 * pi);
    return temp < 0.0 ? temp + 2 * pi : temp;
}

/** gravity constants of the reference code; element sets are generated with WGS 72 */
export function getgravconst(which) {
    const mus = which === "wgs84" ? 398600.5 : 398600.8;
    const radiusearthkm = which === "wgs84" ? 6378.137 : 6378.135;
    const j2 = which === "wgs84" ? 0.00108262998905 : 0.001082616;
    const j3 = which === "wgs84" ? -0.00000253215306 : -0.00000253881;
    const j4 = which === "wgs84" ? -0.00000161098761 : -0.00000165597;
    const xke = 60.0 / sqrt(radiusearthkm * radiusearthkm * radiusearthkm / mus);
    return { tumin: 1.0 / xke, mus, radiusearthkm, xke, j2, j3, j4, j3oj2: j3 / j2 };
}''')
open(sys.argv[2], "w").write("\n".join(out) + "\n")
