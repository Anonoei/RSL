// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// @ts-check
/*
 * Runs a page's engine in a Web Worker, or in the page when that is not possible. An engine is an object whose methods
 * take and return only what can be posted. The worker is built from the page's own <script data-worker> tags: from
 * their text in a bundle, by address otherwise (which a page opened from a file may not do: it then runs in the page).
 */

/** what runs in the worker, after the scripts: it makes the engine and answers calls in the order they were sent */
function serve(factory) {
    const engine = factory.split(".").reduce((o, k) => o[k], self)();
    self.onmessage = ({ data: { id, method, args } }) => {
        try { self.postMessage({ id, result: engine[method](...args) }); }
        catch (e) { self.postMessage({ id, error: e.stack || String(e) }); }
    };
    self.postMessage({ ready: true });
}

function source(factory) {
    const parts = [.../** @type {NodeListOf<HTMLScriptElement>} */ (document.querySelectorAll("script[data-worker]"))].map((s) => (s.src ? `importScripts(${JSON.stringify(s.src)});` : s.textContent));
    return `${parts.join("\n;\n")}\n;(${serve})(${JSON.stringify(factory)});`;
}

/**
 * o: {factory: the global name of the function that makes the engine, e.g. "Modem.engine", worker: false to stay in
 * the page}. Returns {call(method, ...args) -> Promise, threaded()}. Calls are carried out in order.
 */
export function engine(o) {
    let worker = null, local = null, nextId = 0, ready = false;
    const waiting = new Map();          // id -> {method, args, resolve, reject}
    const here = ({ method, args, resolve, reject }) => {
        local ??= o.factory.split(".").reduce((x, k) => x[k], window)();
        try { resolve(local[method](...args)); } catch (e) { reject(e); }
    };
    /** a worker that never started: what it was sent is carried out in the page instead */
    const giveUp = (why) => {
        console.info(`running in the page: no worker (${why})`);
        worker.terminate(); worker = null;
        for (const call of waiting.values()) here(call);
        waiting.clear();
    };
    if (o.worker !== false && typeof Worker === "function") {
        try {
            const url = URL.createObjectURL(new Blob([source(o.factory)], { type: "text/javascript" }));
            worker = new Worker(url);
            worker.onmessage = ({ data }) => {
                if (data.ready) { ready = true; URL.revokeObjectURL(url); return; }
                const call = waiting.get(data.id);
                waiting.delete(data.id);
                if (data.error) call.reject(new Error(data.error)); else call.resolve(data.result);
            };
            worker.onerror = (e) => {
                e.preventDefault();
                if (!ready) giveUp(e.message || "it did not load");
                else console.error(`worker: ${e.message}`);
            };
        } catch (e) { worker = null; }
    }
    return {
        threaded: () => !!worker,
        call(method, ...args) {
            return new Promise((resolve, reject) => {
                const call = { method, args, resolve, reject };
                if (!worker) return here(call);
                waiting.set(++nextId, call);
                worker.postMessage({ id: nextId, method, args });
            });
        },
    };
}
