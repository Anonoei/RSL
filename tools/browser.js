// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Anonoei
// Drives a headless Chromium over its DevTools protocol, with nothing but Node. Set CHROMIUM to the program if it is
// not found.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function findChromium() {
    if (process.env.CHROMIUM) return process.env.CHROMIUM;
    for (const name of ["chromium", "chromium-browser", "google-chrome-stable", "google-chrome"]) {
        try { return execFileSync("which", [name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* next */ }
    }
    const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    return existsSync(mac) ? mac : null;
}

/** starts the browser; returns {page(url, size) -> Page, close()} */
export async function launch() {
    const program = findChromium();
    if (!program) throw new Error("no Chromium found: set CHROMIUM to the program");
    const profile = mkdtempSync(join(tmpdir(), "rsl-chromium-"));
    const child = spawn(program, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
        "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    const address = await new Promise((resolve, reject) => {
        let log = "";
        const timer = setTimeout(() => reject(new Error(`Chromium did not start:\n${log}`)), 30000);
        child.stderr.on("data", (d) => {
            log += d;
            const m = log.match(/DevTools listening on (ws:\S+)/);
            if (m) { clearTimeout(timer); resolve(m[1]); }
        });
        child.on("exit", () => reject(new Error(`Chromium stopped:\n${log}`)));
    });
    const socket = new WebSocket(address);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const waiting = new Map(), sessions = new Map();
    socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id) {
            const w = waiting.get(message.id); waiting.delete(message.id);
            if (message.error) w.reject(new Error(`${w.method}: ${message.error.message}`)); else w.resolve(message.result);
        } else sessions.get(message.sessionId)?.(message);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
        waiting.set(++id, { resolve, reject, method });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
    });

    return {
        async page(url, { width = 1400, height = 900 } = {}) {
            const { targetId } = await send("Target.createTarget", { url: "about:blank" });
            const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
            const errors = [], loads = [];
            sessions.set(sessionId, ({ method, params }) => {
                if (method === "Runtime.exceptionThrown") errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
                if (method === "Runtime.consoleAPICalled" && (params.type === "error" || params.type === "warning")) errors.push(`console.${params.type}: ${params.args.map(a => a.description ?? a.value).join(" ")}`);
                if (method === "Log.entryAdded" && params.entry.level === "error") errors.push(`${params.entry.text} ${params.entry.url ?? ""}`);
                if (method === "Network.requestWillBeSent" && !/^(file|data|blob|about):/.test(params.request.url)) errors.push(`network request: ${params.request.url}`);
                if (method === "Page.loadEventFired") loads.splice(0).forEach(f => f());
            });
            const call = (method, params) => send(method, params, sessionId);
            for (const domain of ["Runtime", "Log", "Network", "Page"]) await call(`${domain}.enable`);
            await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
            await call("Emulation.setFocusEmulationEnabled", { enabled: true });
            const goto = async (to) => { const loaded = new Promise(r => loads.push(r)); await call("Page.navigate", { url: to }); await loaded; };
            await goto(url);
            return {
                errors, goto,
                /** runs an expression in the page; a promise is waited for */
                async run(expression) {
                    const r = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
                    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
                    return r.result.value;
                },
                wait: (ms) => new Promise(r => setTimeout(r, ms)),
                async screenshot(file) { writeFileSync(file, Buffer.from((await call("Page.captureScreenshot", { format: "png" })).data, "base64")); },
                close: () => send("Target.closeTarget", { targetId }),
            };
        },
        async close() {
            const stopped = new Promise(r => child.once("exit", r));
            await send("Browser.close").catch(() => child.kill());
            await stopped;
            rmSync(profile, { recursive: true, force: true });
        },
    };
}
