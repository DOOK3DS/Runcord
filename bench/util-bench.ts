/*
 * Runcord performance baseline harness.
 * Imports the REAL modules (no copies) and measures hot pure helpers that run
 * on high-frequency paths in the renderer (CSS class generation, text case
 * transforms, list joins, lazy proxies).
 *
 * Usage:
 *   node bench/util-bench.cjs            # default ~1.2s per workload
 *   BENCH_MS=2000 node bench/util-bench.cjs
 */

import { classNameFactory, classNameToSelector } from "../src/utils/css";
import { ChangeList } from "../src/utils/ChangeList";
import { makeLazy, proxyLazy } from "../src/utils/lazy";
import {
    escapeRegExp,
    formatDuration,
    humanFriendlyJoin,
    makeCodeblock,
    toInlineCode,
    wordsFromCamel,
    wordsFromPascal,
    wordsToCamel,
    wordsToKebab,
    wordsToPascal,
    wordsToSnake,
    wordsToTitle,
} from "../src/utils/text";

const BUDGET_MS = Number(process.env.BENCH_MS ?? 1200);

const identifiers = [
    "messageContent", "authorId", "channelId", "guildId", "timestamp",
    "isEdited", "attachments", "embeds", "reactions", "mentions",
    "referencedMessage", "messageReference", "components", "stickerItems",
    "interaction", "applicationId", "webhookId", "pollData", "threadData",
    "memberCount", "nickname", "displayName", "avatarUrl", "presenceStatus",
    "userSettings", "themeName", "pluginEnabled", "pluginSettings", "versionHash",
    "ItemOne", "ItemTwo", "ItemThree", "ItemFour", "ItemFive",
    "ABCDef", "XMLParser", "HTTPClient", "JSONData", "URLParam",
];

const wordLists = [
    ["message", "content", "author", "id"],
    ["channel", "guild", "timestamp"],
    ["attachments", "embeds", "reactions", "mentions", "components"],
    ["item", "one", "two", "three", "four", "five", "six", "seven", "eight"],
];

const classStrings = [
    "runcord-message runcord-message-edited",
    "runcord-item runcord-item-selected runcord-item-editable",
    "runcord-settings-tab runcord-settings-tab-active",
];

const codeText = "const a = 1;\nfunction foo() { return a + 2; }\n".repeat(4);

// Pre-build a realistic classNameFactory like plugins/components do at module load
const cl = classNameFactory("runcord-plugin-");

function batchClassFactory() {
    let sink = 0;
    for (let i = 0; i < 1000; i++) {
        sink += cl(
            "runcord-message",
            ["runcord-item", "runcord-editable"],
            { "runcord-selected": (i & 1) === 0, "runcord-disabled": (i & 3) === 0 }
        ).length;
    }
    return sink;
}

function batchClassNameToSelector() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += classNameToSelector(classStrings[i % classStrings.length], "runcord-").length;
    return sink;
}

function batchWordsFromCamel() {
    let sink = 0;
    for (let i = 0; i < 1000; i++) {
        const words = wordsFromCamel(identifiers[i % identifiers.length]);
        sink += words.length;
    }
    return sink;
}

function batchWordsFromPascal() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += wordsFromPascal(identifiers[i % identifiers.length]).length;
    return sink;
}

function batchWordsToCamel() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += wordsToCamel(wordLists[i % wordLists.length]).length;
    return sink;
}

function batchWordsToKebab() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += wordsToKebab(wordLists[i % wordLists.length]).length;
    return sink;
}

function batchWordsToSnake() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += wordsToSnake(wordLists[i % wordLists.length]).length;
    return sink;
}

function batchWordsToPascal() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += wordsToPascal(wordLists[i % wordLists.length]).length;
    return sink;
}

function batchWordsToTitle() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += wordsToTitle(wordLists[i % wordLists.length]).length;
    return sink;
}

function batchHumanFriendlyJoin() {
    let sink = 0;
    const arr = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    for (let i = 0; i < 1000; i++)
        sink += humanFriendlyJoin(arr).length;
    return sink;
}

function batchFormatDuration() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += formatDuration((i * 7531) % 86_400_000, (i & 1) === 0).length;
    return sink;
}

function batchCodeblock() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += makeCodeblock(codeText, i & 1 ? "ts" : undefined).length;
    return sink;
}

function batchInlineCode() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += toInlineCode("some `inline` code value").length;
    return sink;
}

function batchEscapeRegExp() {
    let sink = 0;
    for (let i = 0; i < 1000; i++)
        sink += escapeRegExp("a.b*c+d?e(f)g[h]i{j}k|l\\m^n$o").length;
    return sink;
}

function batchChangeList() {
    const list = new ChangeList<string>();
    let sink = 0;
    for (let i = 0; i < 1000; i++) {
        list.handleChange("k" + (i % 97));
    }
    sink += list.changeCount;
    return sink;
}

async function batchProxyLazy() {
    // proxyLazy returns child proxies within the same tick (by design, so that
    // destructuring works). Measure the steady-state path after the tick flips.
    const proxies = Array.from({ length: 200 }, () =>
        proxyLazy(() => ({ alpha: 1, beta: 2, gamma: 3, delta: 4 }))
    );
    await new Promise<void>(r => setTimeout(r, 0));

    let sink = 0;
    for (const obj of proxies)
        sink += (obj as any).alpha + (obj as any).beta + (obj as any).gamma + (obj as any).delta;
    return sink;
}

function batchMakeLazy() {
    let sink = 0;
    for (let i = 0; i < 1000; i++) {
        const get = makeLazy(() => ({ value: i }));
        sink += (get() as any).value;
    }
    return sink;
}

interface Workload {
    name: string;
    batch: () => number | Promise<number>;
}

const workloads: Workload[] = [
    { name: "classNameFactory", batch: batchClassFactory },
    { name: "classNameToSelector", batch: batchClassNameToSelector },
    { name: "wordsFromCamel", batch: batchWordsFromCamel },
    { name: "wordsFromPascal", batch: batchWordsFromPascal },
    { name: "wordsToCamel", batch: batchWordsToCamel },
    { name: "wordsToKebab", batch: batchWordsToKebab },
    { name: "wordsToSnake", batch: batchWordsToSnake },
    { name: "wordsToPascal", batch: batchWordsToPascal },
    { name: "wordsToTitle", batch: batchWordsToTitle },
    { name: "humanFriendlyJoin", batch: batchHumanFriendlyJoin },
    { name: "formatDuration", batch: batchFormatDuration },
    { name: "makeCodeblock", batch: batchCodeblock },
    { name: "toInlineCode", batch: batchInlineCode },
    { name: "escapeRegExp", batch: batchEscapeRegExp },
    { name: "ChangeList", batch: batchChangeList },
    { name: "makeLazy", batch: batchMakeLazy },
    { name: "proxyLazy", batch: batchProxyLazy },
];

interface Result {
    name: string;
    batches: number;
    ms: number;
    opsPerSec: number;
    sink: number;
}

const results: Result[] = [];

async function main() {
    for (const w of workloads) {
        // warmup
        await w.batch();
        await w.batch();

        let batches = 0;
        let sink = 0;
        const start = performance.now();
        do {
            sink += await w.batch();
            batches++;
        } while (performance.now() - start < BUDGET_MS);
        const ms = performance.now() - start;

        results.push({ name: w.name, batches, ms, opsPerSec: batches / (ms / 1000), sink });
    }

    // keep sink alive so V8 cannot optimise work away
    if ((globalThis as any).__sink === undefined) (globalThis as any).__sink = 0;
    (globalThis as any).__sink += results.reduce((a, r) => a + r.sink, 0);

    if (process.argv.includes("--json")) {
        console.log(JSON.stringify({ budgetMs: BUDGET_MS, results }, null, 2));
    } else {
        console.log(`\nRuncord baseline (budget ${BUDGET_MS}ms/workload)\n`);
        console.log("workload".padEnd(22), "ops/sec".padStart(14), "batches".padStart(10));
        console.log("-".repeat(50));
        for (const r of results) {
            console.log(
                r.name.padEnd(22),
                Math.round(r.opsPerSec).toLocaleString("en-US").padStart(14),
                String(r.batches).padStart(10)
            );
        }
        console.log("");
    }
}

main();
