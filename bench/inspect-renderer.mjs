const PORT = process.env.CDP_PORT ?? 9222;
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find(t => t.type === "page" && t.url.includes("discord.com"));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 1; const pending = new Map();
ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } };
const send = (method, params = {}) => new Promise((resolve, reject) => { const i = id++; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
const evalx = async (expression, awaitPromise = false) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
    if (r.exceptionDetails) return { __error: r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails) };
    return r.result?.value;
};

await send("Performance.enable");
const metrics = await send("Performance.getMetrics");
const m = Object.fromEntries(metrics.metrics.map(x => [x.name, x.value]));

const state = await evalx(`(() => {
    const items = document.querySelectorAll('[data-list-item-id^="chat-messages"]');
    const scroller = document.querySelector('[data-list-id="chat-messages"]');
    const title = document.querySelector('[class*="title_"]')?.textContent;
    return {
        messagesInDom: items.length,
        scrollerScrollTop: scroller?.scrollTop,
        scrollerScrollHeight: scroller?.scrollHeight,
        scrollerClientHeight: scroller?.clientHeight,
        title,
        runcordKeys: Object.keys(window.Runcord ?? {}).slice(0, 40),
        nav: {
            domContentLoaded: performance.timing.domContentLoadedEventEnd - performance.timing.navigationStart,
            loadEnd: performance.timing.loadEventEnd - performance.timing.navigationStart
        },
        resourceCount: performance.getEntriesByType("resource").length
    };
})()`);

console.log("state:", JSON.stringify(state, null, 2));
console.log("\nheap metrics:", {
    JSHeapUsedMB: (m.JSHeapUsedSize / 1048576).toFixed(1),
    JSHeapTotalMB: (m.JSHeapTotalSize / 1048576).toFixed(1),
    Nodes: m.Nodes,
    Documents: m.Documents,
    LayoutCount: m.LayoutCount,
    RecalcStyleCount: m.RecalcStyleCount,
    Frames: m.Frames
});

// Force GC if possible (only works with --js-flags=--expose-gc; ignore failures)
await evalx(`(async () => { if (globalThis.gc) { gc(); await new Promise(r => setTimeout(r, 500)); gc(); } return !!globalThis.gc; })()`, true);
const after = await send("Performance.getMetrics");
const m2 = Object.fromEntries(after.metrics.map(x => [x.name, x.value]));
console.log("after gc:", { JSHeapUsedMB: (m2.JSHeapUsedSize / 1048576).toFixed(1), Nodes: m2.Nodes });

ws.close();
