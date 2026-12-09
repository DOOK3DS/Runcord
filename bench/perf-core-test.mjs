/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Smoke tests for the native Runcord Performance Core engine.
// Usage: node bench/perf-core-test.mjs
import { copyFileSync, existsSync } from "fs";
import { createRequire } from "module";
import { tmpdir } from "os";
import { join } from "path";

const require = createRequire(import.meta.url);
const built = new URL("../native/runcord-perf-core/target/release/runcord_perf_core.dll", import.meta.url);
if (!existsSync(built)) {
    console.error("Native core not built. Run: pnpm native:build");
    process.exit(1);
}
// Node only loads addons with a .node extension.
const addonPath = join(tmpdir(), `runcord-perf-core-test-${process.pid}.node`);
copyFileSync(built, addonPath);
const native = require(addonPath);

let checks = 0;
let failures = 0;

function check(label, actual, expected) {
    checks++;
    const ok = typeof expected === "function" ? expected(actual) : actual === expected;
    if (!ok) {
        failures++;
        console.error(`FAIL ${label}: got ${JSON.stringify(actual)}`);
    } else {
        console.log(`ok   ${label}`);
    }
}

function snapshot(t, heap, { cpu = 10, fps = 60, cacheMB = 0, dom = 4000 } = {}) {
    return {
        ts: t,
        cpuCores: 8,
        cpuTotalPct: cpu,
        renderer: { heapUsedMB: heap, heapLimitMB: 4096, fps, domNodes: dom },
        caches: cacheMB > 0 ? [{ name: "test", entries: 2000, bytes: cacheMB * 1048576 }] : [],
        plugins: [{ name: "Test", startMs: 10, cacheEntries: 2000, listeners: 1, timers: 0 }].concat(
            Array.from({ length: 5 }, (_, i) => ({ name: `P${i}`, startMs: i, cacheEntries: i * 10, listeners: 0, timers: 0 }))
        ),
        processes: [{ type: "Browser", pid: 1, cpu: 10, memMB: 300 }]
    };
}

/** Feeds `count` ticks and collects every action emitted along the way. */
function feed(engine, { count, start = 1_000_000, heap, gap = 2000, ...opts }) {
    const actions = [];
    let last;
    for (let i = 0; i < count; i++) {
        last = engine.ingest(snapshot(start + i * gap, valueAt(heap, i), opts));
        actions.push(...last.actions);
    }
    return { last, actions };
}

const valueAt = (heap, i) => (typeof heap === "function" ? heap(i) : heap);

console.log("=== info ===");
const info = native.coreInfo();
check("coreInfo version", info.version, "0.1.0");
check("coreInfo name", info.name, "Runcord Performance Core");
check("no telemetry", info.telemetry, false);

console.log("\n=== normal behaviour ===");
{
    const e = new native.PerfEngine();
    const { last, actions } = feed(e, { count: 20, heap: 150, cpu: 8 });
    check("severity normal", last.severity, "normal");
    check("no actions", actions.length, 0);
    check("samples counted", last.trends.samples, 20);
}

console.log("\n=== leak detection + trim action ===");
{
    const e = new native.PerfEngine({ minActionGapS: 1 });
    const { last, actions } = feed(e, { count: 40, heap: i => 150 + i * 2, cpu: 12, cacheMB: 40 });
    check("leak flagged", last.findings.some(f => f.kind === "heap-growth"), true);
    check("severity critical", last.severity, "critical");
    check("trim action emitted", actions.some(a => a.kind === "trim-caches"), true);
    check("slope is positive", last.trends.heapSlopeMBPerMin > 5, true);

    const action = actions.find(a => a.kind === "trim-caches");
    check("action has id", typeof action?.id, "string");

    const before = action.heapBeforeMB;
    const outcome = e.recordOutcome(action.id, { heapUsedMB: before - 8, cacheMB: 10 });
    check("outcome effective", outcome.effective, true);
    check("gain pct > 0", outcome.gainPct > 0, true);

    const report = e.report();
    check("report has history", Array.isArray(report.history) && report.history.length > 0, true);
    check("report ranks caches", report.topCaches.length >= 1, true);
    check("report records action", report.actions[0].verdict, "effective");
    check("report leak detected", report.leak.detected, true);

    // Right after a successful trim the cooldown must block a repeat.
    const next = e.ingest(snapshot(1_000_120_000, 220, { cpu: 12, fps: 60, cacheMB: 40 }));
    check("cooldown blocks repeat", next.actions.some(a => a.kind === "trim-caches"), false);
}

console.log("\n=== ineffective action is learned ===");
{
    const e = new native.PerfEngine({ minActionGapS: 1, trimCooldownS: 60 });
    const { last, actions } = feed(e, { count: 40, heap: i => 100 + i * 3, cpu: 10, cacheMB: 20 });
    const first = actions.find(a => a.kind === "trim-caches");
    check("first trim emitted", !!first, true);
    const o = e.recordOutcome(first.id, { heapUsedMB: last.metrics.heapMB, cacheMB: 20 });
    check("marked ineffective", o.effective, false);

    // Backoff doubles the 60 s cooldown, so the next ticks must stay blocked.
    const more = feed(e, { count: 10, start: 1_000_000 + 40 * 2000, heap: 220, cpu: 10, cacheMB: 20 });
    check("repeat blocked by backoff", more.actions.some(x => x.kind === "trim-caches"), false);
    check("strike recorded", e.report().ineffective["trim-caches"], 1);
}

console.log("\n=== cpu action and fps finding ===");
{
    const e = new native.PerfEngine({ minActionGapS: 1 });
    const { last, actions } = feed(e, { count: 30, heap: 150, cpu: 95, fps: 20 });
    check("cpu finding", last.findings.some(f => f.kind === "cpu-load"), true);
    check("low fps finding", last.findings.some(f => f.kind === "low-fps"), true);
    check("severity critical", last.severity, "critical");
    check("throttle action", actions.some(a => a.kind === "throttle-sampling"), true);
}

console.log("\n=== heap pressure without leak ===");
{
    const e = new native.PerfEngine({ minActionGapS: 1 });
    const { last, actions } = feed(e, { count: 20, heap: 3900, cpu: 10, cacheMB: 5 });
    check("heap pressure finding", last.findings.some(f => f.kind === "heap-pressure"), true);
    check("gc hint emitted", actions.some(a => a.kind === "gc-hint"), true);
}

console.log("\n=== os sampling ===");
{
    const e = new native.PerfEngine();
    const os = e.sampleOs([process.pid]);
    check("os returns memTotal", os.memTotalMB > 0, true);
    check("os returns own process", !!os.processes[String(process.pid)], true);
}

console.log(`\n${checks} checks, ${failures} failures`);
if (failures) process.exit(1);
console.log("OK: engine behaves as specified.");
