/*
 * Profiles the LIVE Discord renderer over the Chrome DevTools Protocol.
 *
 * Usage:
 *   node bench/profile-renderer.mjs idle 8
 *   node bench/profile-renderer.mjs scroll 10
 *
 * Requires Discord started with --remote-debugging-port=9222
 */

const PORT = process.env.CDP_PORT ?? 9222;
const mode = process.argv[2] ?? "scroll";
const seconds = Number(process.argv[3] ?? 10);

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find(t => t.type === "page" && t.url.includes("discord.com"));
if (!page) throw new Error("renderer page not found");

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
});

let nextId = 1;
const pending = new Map();
ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    }
};

function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
    });
}

async function evaluate(expression, awaitPromise = false) {
    const r = await send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result?.value;
}

// --- sanity check: is Runcord actually loaded? ---
const info = await evaluate(`(() => ({
    hasRuncord: typeof window.Runcord !== "undefined",
    version: window.Runcord?.version ?? null,
    pluginCount: window.Runcord?.plugins ? Object.keys(window.Runcord.plugins).length : 0,
    rendererBytes: performance.getEntriesByType("resource").length
}))()`);
console.log("renderer info:", info);

await send("Profiler.enable");
await send("Profiler.setSamplingInterval", { interval: 500 }); // 0.5ms
await send("Profiler.start");

if (mode === "scroll") {
    await evaluate(`(() => {
        const scroller = document.querySelector('[data-list-id="chat-messages"]')?.closest('[class*="scroller"]')
            ?? document.querySelector('[class*="messagesWrapper"]')?.parentElement
            ?? document.scrollingElement;
        if (!scroller) return "no scroller";
        let dir = -1;
        window.__profScroll = setInterval(() => {
            if (scroller.scrollTop <= 0) dir = 1;
            scroller.scrollBy({ top: dir * 900, behavior: "auto" });
        }, 120);
        return "scrolling " + scroller.className.slice(0, 60);
    })()`).then(r => console.log("activity:", r));
} else {
    console.log("activity: idle");
}

await new Promise(r => setTimeout(r, seconds * 1000));

if (mode === "scroll") await evaluate(`clearInterval(window.__profScroll)`);

const { profile } = await send("Profiler.stop");
await send("Profiler.disable");

// --- aggregate self time per (url, function) ---
const nodes = new Map(profile.nodes.map(n => [n.id, n]));
const byKey = new Map();
const total = profile.timeDeltas.reduce((a, b) => a + b, 0);

for (let i = 0; i < profile.samples.length; i++) {
    const node = nodes.get(profile.samples[i]);
    if (!node) continue;
    const { functionName, url } = node.callFrame;
    const key = `${url || "<anonymous>"}\u0000${functionName || "<anonymous>"}`;
    byKey.set(key, (byKey.get(key) ?? 0) + (profile.timeDeltas[i] ?? 0));
}

const rows = [...byKey.entries()]
    .map(([key, us]) => {
        const [url, fn] = key.split("\u0000");
        return { fn, url, ms: us / 1000, pct: (us / total) * 100 };
    })
    .sort((a, b) => b.ms - a.ms);

const isOurs = r =>
    /renderer\.js|runcord|patcher\.js|src\//i.test(r.url) ||
    /^(cl|classes|classNameFactory|escapeRegExp|formatDuration|humanFriendlyJoin|wordsFrom|makeCodeblock|toInlineCode|handleChange|checkbox|debounce)$/.test(r.fn);

console.log(`\ntotal sampled: ${(total / 1000).toFixed(0)}ms across ${profile.samples.length} samples`);
console.log("\n=== TOP 35 BY SELF TIME ===");
for (const r of rows.slice(0, 35))
    console.log(`${r.ms.toFixed(1).padStart(8)}ms ${r.pct.toFixed(2).padStart(6)}%  ${r.fn.slice(0, 42).padEnd(42)} ${r.url.replace(/^https?:\/\/[^/]+/, "").slice(0, 70)}`);

console.log("\n=== TOP RUN CORD-OWNED FUNCTIONS ===");
const ours = rows.filter(isOurs);
if (!ours.length) console.log("(none found in this profile)");
for (const r of ours.slice(0, 30))
    console.log(`${r.ms.toFixed(1).padStart(8)}ms ${r.pct.toFixed(2).padStart(6)}%  ${r.fn.slice(0, 42).padEnd(42)} ${r.url.replace(/^https?:\/\/[^/]+/, "").slice(0, 70)}`);

ws.close();
