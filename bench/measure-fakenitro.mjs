/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Times fakeNitro's real APNG -> GIF conversion inside the running Discord renderer.
// Requires Discord launched with --remote-debugging-port=9222 and FakeNitro loaded.
const PORT = 9222;

const stickers = [
    ["781291442961383434", "12 frames"],
    ["781321379546398740", "11 frames"],
    ["781291131828699156", "25 frames"],
    ["1228092333061443654", "50 frames"]
];

async function waitForPage() {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
        try {
            const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
            const page = targets.find(t => t.type === "page" && t.url.includes("discord.com"));
            if (page) return page;
        } catch { }
        await new Promise(r => setTimeout(r, 500));
    }
    throw new Error("CDP page not found");
}

const page = await waitForPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let id = 1;
const pending = new Map();
ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
    }
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = id++;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
});

const info = await send("Runtime.evaluate", {
    expression: `(() => ({
        hasRuncord: typeof window.Runcord !== "undefined",
        hasFakeNitro: !!window.Runcord?.Plugins?.plugins?.FakeNitro,
        version: window.Runcord?.Updater?.repository
    }))()`,
    returnByValue: true
});
console.log("renderer:", JSON.stringify(info.result?.value));

for (const [stickerId, label] of stickers) {
    const expr = `(async () => {
        const url = "https://media.discordapp.net/stickers/${stickerId}.png?size=160";
        const fn = window.Runcord.Plugins.plugins.FakeNitro.makeAnimatedStickerFile;
        const t0 = performance.now();
        const file = await fn.call(window.Runcord.Plugins.plugins.FakeNitro, url, "${stickerId}");
        const ms = performance.now() - t0;
        return { ms: Math.round(ms), bytes: file.size, type: file.type };
    })()`;

    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
        console.log(stickerId, label, "ERROR", r.exceptionDetails.text, r.exceptionDetails.exception?.description ?? "");
    } else {
        const v = r.result.value;
        console.log(`${stickerId} (${label}): ${v.ms} ms -> ${(v.bytes / 1024).toFixed(0)} KB ${v.type}`);
    }
}

ws.close();
