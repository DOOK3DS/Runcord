/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const RUNCORD_FILES = [
    IS_DISCORD_DESKTOP ? "patcher.js" : "runcordDesktopMain.js",
    IS_DISCORD_DESKTOP ? "preload.js" : "runcordDesktopPreload.js",
    IS_DISCORD_DESKTOP ? "renderer.js" : "runcordDesktopRenderer.js",
    IS_DISCORD_DESKTOP ? "renderer.css" : "runcordDesktopRenderer.css",
];

export function serializeErrors(func: (...args: any[]) => any) {
    return async function () {
        try {
            return {
                ok: true,
                value: await func(...arguments)
            };
        } catch (e: any) {
            return {
                ok: false,
                error: e instanceof Error ? {
                    // prototypes get lost, so turn error into plain object
                    ...e,
                    message: e.message,
                    name: e.name,
                    stack: e.stack
                } : e
            };
        }
    };
}
