/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Measures renderer JS heap after a cold start with only a given plugin set enabled.
// Usage: node bench/measure-plugin-heap.mjs groups
//        node bench/measure-plugin-heap.mjs plugins decor,memberCount,messageLogger
import { execSync, spawn } from "child_process";
import fs from "fs";

const SETTINGS = "C:/Users/davis/AppData/Roaming/Runcord/settings/settings.json";
const BACKUP = "C:/Users/davis/AppData/Roaming/Runcord/settings/settings.user-backup.json";
const DISCORD = "C:/Users/davis/AppData/Local/Discord/Discord.exe";
const PORT = 9222;
const WAIT_MS = Number(process.env.MEASURE_WAIT_MS ?? 20000);
const SETTLE_MS = 3000;

const original = fs.readFileSync(SETTINGS, "utf8");
if (!fs.existsSync(BACKUP)) fs.writeFileSync(BACKUP, original);

const base = JSON.parse(original);
const core = Object.entries(base.plugins).filter(([, v]) => v?.enabled).map(([k]) => k);
const all = Object.keys(base.plugins).filter(n => !core.includes(n)).sort();

const mode = process.argv[2] ?? "groups";
let sets;
if (mode === "baseline") {
    sets = [{ label: "baseline", names: [] }];
} else if (mode === "all") {
    sets = [{ label: "all", names: all }];
} else if (mode === "plugins") {
    sets = process.argv.slice(3).join(",").split(",").filter(Boolean).map(n => ({ label: n, names: [n] }));
} else if (mode === "slice") {
    const start = Number(process.argv[3] ?? 0);
    const end = Number(process.argv[4] ?? all.length);
    sets = [{ label: `slice ${start}-${end}`, names: all.slice(start, end) }];
} else {
    const size = Number(process.env.GROUP_SIZE ?? 29);
    sets = [];
    for (let i = 0; i < all.length; i += size)
        sets.push({ label: `group ${i / size + 1}`, names: all.slice(i, i + size) });
}

const overrides = JSON.parse(process.env.PLUGIN_SETTINGS ?? "{}");

function writeSettings(names) {
    const s = JSON.parse(original);
    for (const k of Object.keys(s.plugins)) s.plugins[k] = s.plugins[k] || {};
    for (const k of Object.keys(s.plugins)) s.plugins[k].enabled = core.includes(k);
    for (const n of names) if (s.plugins[n]) s.plugins[n].enabled = true;
    for (const [k, v] of Object.entries(overrides)) s.plugins[k] = { ...(s.plugins[k] || {}), ...v };
    fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 4));
}

function killDiscord() {
    try { execSync("taskkill /IM Discord.exe /F", { stdio: "ignore" }); } catch { }
}

async function waitForCdp() {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
        try {
            const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
            const page = targets.find(t => t.type === "page" && t.url.includes("discord.com"));
            if (page) return page;
        } catch { }
        await new Promise(r => setTimeout(r, 600));
    }
    throw new Error("CDP timeout");
}

async function measure() {
    const page = await waitForCdp();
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

    await send("Performance.enable");
    await new Promise(r => setTimeout(r, WAIT_MS));
    await send("HeapProfiler.enable").catch(() => { });
    // Two full GCs so the number reflects retained memory, not garbage.
    await send("HeapProfiler.collectGarbage").catch(() => { });
    await new Promise(r => setTimeout(r, 1200));
    await send("HeapProfiler.collectGarbage").catch(() => { });
    await new Promise(r => setTimeout(r, 600));

    const metrics = await send("Performance.getMetrics");
    const m = Object.fromEntries(metrics.metrics.map(x => [x.name, x.value]));

    const info = await send("Runtime.evaluate", {
        expression: `(() => ({
            loaded: typeof window.Runcord !== "undefined",
            nodes: document.querySelectorAll("*").length
        }))()`,
        returnByValue: true
    });

    ws.close();
    return {
        heapMB: m.JSHeapUsedSize / 1048576,
        heapTotalMB: m.JSHeapTotalSize / 1048576,
        nodes: m.Nodes,
        domNodes: info.result?.value?.nodes ?? 0
    };
}

const results = [];

for (const set of sets) {
    process.stdout.write(`\n[${set.label}] enabling ${set.names.length} plugins... `);
    writeSettings(set.names);
    killDiscord();
    await new Promise(r => setTimeout(r, SETTLE_MS));

    spawn(DISCORD, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: "ignore" }).unref();

    try {
        const r = await measure();
        results.push({ label: set.label, ...r });
        console.log(`heap ${r.heapMB.toFixed(1)} MB, nodes ${r.nodes}`);
    } catch (e) {
        results.push({ label: set.label, error: e.message });
        console.log(`ERRO: ${e.message}`);
    }
}

killDiscord();
await new Promise(r => setTimeout(r, SETTLE_MS));
fs.writeFileSync(SETTINGS, original);
spawn(DISCORD, [], { detached: true, stdio: "ignore" }).unref();

console.log("\n=== RESULTADO (após GC, 20s de carga) ===");
const baseline = results.find(r => r.label.includes("baseline"))?.heapMB;
for (const r of results) {
    if (r.error) { console.log(r.label.padEnd(14), "ERRO", r.error); continue; }
    const delta = baseline != null ? ` (+${(r.heapMB - baseline).toFixed(1)} MB)` : "";
    console.log(r.label.padEnd(14), `${r.heapMB.toFixed(1)} MB`.padStart(10), delta, `nodes=${r.nodes}`);
}
