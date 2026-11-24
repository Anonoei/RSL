# RSL Sandbox

RSL Sandbox: a registry of every block (`src/registry.ts`), graph documents with validation and building (`src/doc.ts`),
scenarios with locks and goals (`src/scenario.ts`, `src/scenarios.ts`), share links and files (`src/codec.ts`), plot data
(`src/views.ts`) and the page in `web/`. The scenarios, links and catalog are in `content/`, and are loaded with `addContent`. How to use the page: [docs/guide/app/sandbox.md](../../docs/guide/app/sandbox.md).

```js
import { readFileSync } from "node:fs";
import { parse } from "@rsl/content";
import { addContent, builtin, build, readings } from "sandbox";

for (const name of ["catalog.js", "scenarios.js", "links.js"]) {
    const file = import.meta.resolve("sandbox/package.json").replace("package.json", `content/${name}`);
    addContent(parse(readFileSync(new URL(file), "utf8"), name), name);
}

const built = build(builtin("modem").doc);
for (let i = 0; i < 8; i++) built.step(built.run.chunk);
console.log(readings(built, "ber"));
```

Built on [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
