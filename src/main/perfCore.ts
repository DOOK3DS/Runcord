/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IpcEvents } from "@shared/IpcEvents";
import { app, ipcMain } from "electron";
import { existsSync } from "fs";
import { createRequire } from "module";
import { cpus } from "os";
import { join } from "path";

/** Metrics the renderer sends every tick. Kept loose because it crosses IPC. */
export interface RendererSnapshot {
    ts: number;
    renderer?: {
        heapUsedMB?: number;
        heapLimitMB?: number;
        fps?: number;
        domNodes?: number;
    };
    caches?: Array<{ name: string; plugin?: string; entries: number; bytes: number; }>;
    plugins?: Array<{ name: string; startMs: number; listeners: number; }>;
    listeners?: number;
}

export interface PerfAnalysis {
    available: boolean;
    reason?: string;
    severity?: "normal" | "elevated" | "critical";
    findings?: Array<{ kind: string; severity: string; value: number; detail: string; }>;
    actions?: Array<{ id: string; kind: string; target: string; reason: string; params: Record<string, any>; expectedGainMB: number; }>;
    metrics?: Record<string, number>;
    trends?: Record<string, number>;
}

interface NativeEngine {
    sampleOs(pids: number[]): {
        processes: Record<string, { cpu: number; memMB: number; readBytes: number; writtenBytes: number; threads: number; }>;
        memTotalMB: number;
        memAvailableMB: number;
    };
    ingest(snapshot: unknown): PerfAnalysis;
    recordOutcome(id: string, after: { heapUsedMB: number; cacheMB: number; }): unknown;
    report(): Record<string, any>;
}

interface NativeModule {
    PerfEngine: new (config?: Record<string, unknown>) => NativeEngine;
    coreInfo(): Record<string, unknown>;
}

const ADDON_PATH = join(__dirname, "native", "runcord_perf_core.node");

let engine: NativeEngine | null = null;
let coreInfo: Record<string, unknown> = {};
let unavailableReason = "";

try {
    if (existsSync(ADDON_PATH)) {
        const native = createRequire(__filename)(ADDON_PATH) as NativeModule;
        engine = new native.PerfEngine();
        coreInfo = native.coreInfo();
    } else {
        unavailableReason = `native module missing at ${ADDON_PATH}`;
    }
} catch (err) {
    unavailableReason = String(err);
}

if (engine) {
    console.info("[Runcord] Performance Core loaded", coreInfo);
} else {
    console.warn("[Runcord] Performance Core unavailable:", unavailableReason);
}

function unavailable(): PerfAnalysis {
    return { available: false, reason: unavailableReason || "native module not loaded" };
}

function appMetrics() {
    return app.isReady() ? app.getAppMetrics() : [];
}

// Reading OS-level stats (disk I/O, thread counts) is relatively expensive, and
// they change slowly, so refresh them every 5 s instead of every 2 s tick.
const OS_SAMPLE_INTERVAL_MS = 5000;
let osSample: ReturnType<NativeEngine["sampleOs"]> | null = null;
let osSampledAt = 0;

ipcMain.handle(IpcEvents.PERF_CORE_INGEST, (_e, snapshot: RendererSnapshot): PerfAnalysis => {
    if (!engine) return unavailable();

    const metrics = appMetrics();
    const pids = metrics.map(m => m.pid);

    const now = Date.now();
    if (!osSample || now - osSampledAt >= OS_SAMPLE_INTERVAL_MS) {
        osSample = engine.sampleOs(pids);
        osSampledAt = now;
    }
    const os = osSample;

    const processes = metrics.map(m => {
        const extra = os.processes?.[String(m.pid)];
        return {
            ...extra,
            type: m.type,
            pid: m.pid,
            cpu: extra?.cpu ?? m.cpu?.percentCPUUsage ?? 0,
            memMB: extra?.memMB ?? (m.memory?.workingSetSize ?? 0) / 1024
        };
    });

    const cores = Math.max(1, cpus().length);
    const cpuTotalPct = processes.reduce((sum, p) => sum + (p.cpu || 0), 0) / cores;

    return engine.ingest({
        ...snapshot,
        processes,
        cpuCores: cores,
        cpuTotalPct,
        system: { memTotalMB: os.memTotalMB, memAvailableMB: os.memAvailableMB }
    });
});

ipcMain.handle(IpcEvents.PERF_CORE_OUTCOME, (_e, id: string, after: { heapUsedMB: number; cacheMB: number; }) => {
    if (!engine) return unavailable();
    return engine.recordOutcome(id, after);
});

ipcMain.handle(IpcEvents.PERF_CORE_REPORT, () => {
    if (!engine) return unavailable();

    return {
        available: true,
        info: coreInfo,
        cores: cpus().length,
        report: engine.report()
    };
});
