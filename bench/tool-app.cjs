/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Drives the real (compiled) utils so a profiler can rank them as module code.
const text = require("./out/text.cjs");
const css = require("./out/css.cjs");

const names = [
    "messageContent", "authorId", "channelId", "guildId", "timestamp", "isEdited",
    "attachments", "embeds", "reactions", "mentions", "referencedMessage", "components"
];
const cl = css.classNameFactory("runcord-");
const re = "a.b*c+d?e(f)g[h]i{j}k|l\\m^n$o";

const deadline = Date.now() + Number(process.env.TOOL_MS ?? 8000);
let sink = 0;

while (Date.now() < deadline) {
    for (let i = 0; i < 500; i++) {
        sink += text.wordsFromCamel(names[i % names.length]).length;
        sink += text.wordsFromPascal(names[(i + 3) % names.length]).length;
        sink += text.escapeRegExp(re).length;
        sink += text.formatDuration((i * 7531) % 86400000, (i & 1) === 0).length;
        sink += cl("base", ["item", "editable"], { selected: (i & 1) === 0, disabled: (i & 3) === 0 }).length;
    }
}

globalThis.__sink = sink;
console.log("done", sink > 0);
