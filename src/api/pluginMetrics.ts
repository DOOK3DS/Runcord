/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Dependency-free counters shared by the plugin manager and the Performance Core.

export interface PluginMetric {
    name: string;
    startMs: number;
    listeners: number;
}

const startTimes = new Map<string, number>();
const listenerCounts = new Map<string, number>();

export function recordPluginStart(name: string, ms: number) {
    startTimes.set(name, ms);
}

export function recordPluginListeners(name: string, count: number) {
    listenerCounts.set(name, count);
}

export function getPluginMetrics(): PluginMetric[] {
    const names = new Set([...startTimes.keys(), ...listenerCounts.keys()]);
    return Array.from(names, name => ({
        name,
        startMs: startTimes.get(name) ?? 0,
        listeners: listenerCounts.get(name) ?? 0
    }));
}
