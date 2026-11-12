# @rsl/content

Content files hold lessons, scenarios and sites as one `rsl.content.add(<JSON object>);` call. A page runs one as a
script, which queues the object; a file a person picks is parsed as text, so it is never run.

```js
import { parse, load } from "@rsl/content";

console.log(parse('rsl.content.add({"sites": []});', "sites.js"));
console.log(load([{ name: "a.js", text: "rsl.content.add({});" }], () => {}));
```

Part of [RSL](../../README.md). License: GPL-3.0-or-later. The models are for training; see
[docs/REFERENCES.md](../../docs/REFERENCES.md) for their sources and how far each was checked.
