// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Content files: `rsl.content.add(<JSON object>);`, with comments on whole lines only. A page runs one as a script, which
// queues the object; a file a person picks is read as text and parsed, so it is never run.

type Content = Record<string, unknown>;
/** a package's `addContent`: throws on content it refuses */
type AddContent = (object: any, name?: string) => void;

/** what the content scripts of a page have added, in order */
export const files: Content[] = [];
const names: (string | undefined)[] = [];

/** queues the object of a content file */
export function add(object: Content): void {
    names[files.length] = (globalThis.document?.currentScript as HTMLScriptElement | null | undefined)?.src?.split("/").pop() || undefined;
    files.push(object);
}

/** the object in the text of a content file; `name` begins the message of what is wrong with it */
export function parse(text: string, name: string): any {
    const code = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => !line.trim().startsWith("//")).join("\n").trim();
    // a .json file may also be the object on its own
    const bare = /\.json$/i.test(name) && code.startsWith("{");
    const json = bare ? code : /^rsl\.content\.add\(([\s\S]*)\)\s*;?$/.exec(code)?.[1];
    if (json === undefined) throw new Error(`${name}: is not a content file (it has to be one rsl.content.add(...) call)`);
    let object: unknown;
    try { object = JSON.parse(json); }
    catch (e) { throw new Error(`${name}: the content is not valid JSON (${(e as Error).message})`, { cause: e }); }
    if (!object || typeof object !== "object" || Array.isArray(object)) throw new Error(`${name}: the content has to be an object`);
    return object;
}

/** hands every queued file to a package's `addContent` */
export function apply(addContent: AddContent): void {
    files.forEach((file, i) => addContent(file, names[i]));
}

/**
 * Gives picked files to `addContent`. One may use what is in another, in whatever order they come, so those refused are
 * tried again for as long as others get in. Returns how many were taken and what is wrong with the rest.
 */
export function load(picked: { name: string; text: string }[], addContent: AddContent): { taken: number; wrong: string[] } {
    let left = picked, wrong: string[] = [], taken = 0;
    while (left.length) {
        const refused: typeof left = [];
        wrong = [];
        for (const file of left) {
            try { addContent(parse(file.text, file.name), file.name); taken++; }
            catch (e) { refused.push(file); wrong.push((e as Error).message); }
        }
        if (refused.length === left.length) break;
        left = refused;
    }
    return { taken, wrong };
}
