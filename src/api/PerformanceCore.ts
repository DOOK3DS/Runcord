/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { getPluginMetrics } from "@api/pluginMetrics";
import type { PerfAnalysis, RendererSnapshot } from "@main/perfCore";

const BASE_INTERVAL_MS = 2000;
const OUTCOME_DELAY_MS = 1500;

/** A cache a plugin (or core code) lets the Performance Core inspect and trim. */
export interface PerformanceCache {
    name: string;
    plugin?: string;
    entries(): number;
    bytes?(): number;
    /** Drop everything except the newest `keepEntries` items. */
    trim(keepEntries: number): void;
}

const caches = new Map<string, PerformanceCache>();

let intervalMs = BASE_INTERVAL_MS;
let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;
let lastAnalysis: PerfAnalysis | null = null;
let loggedHeapWarning = false;

let frames = 0;
let framesSince = performance.now();
let fps = 0;

function sampleFrame() {
    frames++;
    requestAnimationFrame(sampleFrame);
}

function currentFps() {
    const now = performance.now();
    if (now - framesSince >= 1000) {
        fps = Math.round(frames * 1000 / (now - framesSince));
        frames = 0;
        framesSince = now;
    }
    return fps;
}

function memoryStats() {
    const { memory } = performance as any;
    if (!memory) {
        if (!loggedHeapWarning) {
            loggedHeapWarning = true;
            console.warn("[Runcord] performance.memory is unavailable, heap metrics are disabled");
        }
        return { heapUsedMB: 0, heapLimitMB: 0 };
    }
    return {
        heapUsedMB: memory.usedJSHeapSize / 1048576,
        heapLimitMB: memory.jsHeapSizeLimit / 1048576
    };
}

function safeCall<T>(fn: () => T, fallback: T): T {
    try {
        return fn();
    } catch {
        return fallback;
    }
}

function buildSnapshot(): RendererSnapshot {
    const cacheList = Array.from(caches.values(), cache => ({
        name: cache.name,
        plugin: cache.plugin,
        entries: safeCall(cache.entries, 0),
        bytes: cache.bytes ? safeCall(cache.bytes, 0) : 0
    }));

    return {
        ts: Date.now(),
        renderer: {
            ...memoryStats(),
            fps: currentFps(),
            domNodes: document.getElementsByTagName("*").length
        },
        caches: cacheList,
        plugins: getPluginMetrics(),
        listeners: getPluginMetrics().reduce((sum, p) => sum + p.listeners, 0)
    };
}

function trimCaches(keepEntries: number) {
    for (const cache of caches.values()) {
        try {
            cache.trim(keepEntries);
        } catch (err) {
            console.warn(`[Runcord] Failed to trim cache ${cache.name}`, err);
        }
    }
}

function scheduleOutcome(id: string, delayMs: number) {
    setTimeout(async () => {
        const after = buildSnapshot();
        const cachesMB = (after.caches ?? []).reduce((sum, c) => sum + c.bytes, 0) / 1048576;
        await RuncordNative.perfCore.outcome(id, {
            heapUsedMB: after.renderer?.heapUsedMB ?? 0,
            cacheMB: cachesMB
        }).catch(err => console.warn("[Runcord] Failed to record Performance Core outcome", err));
    }, delayMs);
}

async function runAction(action: NonNullable<PerfAnalysis["actions"]>[number]) {
    switch (action.kind) {
        case "trim-caches": {
            trimCaches(action.params?.keepEntriesPerCache ?? 200);
            scheduleOutcome(action.id, OUTCOME_DELAY_MS);
            break;
        }
        case "gc-hint": {
            const { gc } = globalThis as any;
            if (typeof gc === "function") {
                gc();
                scheduleOutcome(action.id, OUTCOME_DELAY_MS);
            } else {
                // No expose-gc flag: report no gain so the engine backs off instead of retrying.
                await RuncordNative.perfCore.outcome(action.id, {
                    heapUsedMB: memoryStats().heapUsedMB,
                    cacheMB: 0
                }).catch(() => { });
            }
            break;
        }
        case "throttle-sampling": {
            intervalMs = Math.max(BASE_INTERVAL_MS, action.params?.intervalMs ?? 5000);
            break;
        }
        default:
            console.warn("[Runcord] Unknown Performance Core action", action.kind);
    }
}

async function tick() {
    try {
        const snapshot = buildSnapshot();
        const analysis = await RuncordNative.perfCore.ingest(snapshot);
        lastAnalysis = analysis;

        if (analysis.actions?.length) {
            for (const action of analysis.actions) {
                await runAction(action);
            }
        }

        if (analysis.severity === "normal" && intervalMs !== BASE_INTERVAL_MS) {
            intervalMs = BASE_INTERVAL_MS;
        }
    } catch (err) {
        console.warn("[Runcord] Performance Core tick failed", err);
    }
}

function scheduleTick() {
    if (!started) return;
    timer = setTimeout(async () => {
        await tick();
        scheduleTick();
    }, intervalMs);
}

/**
 * Starts the Runcord Performance Core. This is core behaviour and cannot be
 * disabled by the user; every action it takes is allow-listed and reversible.
 */
export function startPerformanceCore() {
    if (started || IS_WEB) return;
    started = true;
    requestAnimationFrame(sampleFrame);
    scheduleTick();
}

export function stopPerformanceCore() {
    started = false;
    if (timer) clearTimeout(timer);
    timer = undefined;
}

/** Registers a cache so the engine can measure it and trim it when needed. */
export function registerCache(cache: PerformanceCache) {
    caches.set(cache.name, cache);
}

export function unregisterCache(name: string) {
    caches.delete(name);
}

/** Latest per-tick analysis, for the settings UI. */
export function getLastAnalysis() {
    return lastAnalysis;
}

/** Full report from the native engine. */
export function getPerformanceReport() {
    return RuncordNative.perfCore.report();
}

/** Forces an immediate measurement instead of waiting for the next tick. */
export async function runPerformanceAnalysis() {
    await tick();
    return lastAnalysis;
}
