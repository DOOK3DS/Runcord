/*
 * Differential correctness checks for the optimized helpers.
 * Compares the new implementations with verbatim copies of the old ones over
 * a fixed corpus plus fuzzed input, so behaviour is provably unchanged.
 */

import { classNameFactory, classNameToSelector, type ClassNameFactoryArg } from "../src/utils/css";
import { classes } from "../src/utils/misc";
import { formatDuration, wordsFromCamel, wordsFromPascal } from "../src/utils/text";

let checks = 0;
let failures = 0;

function same(label: string, a: unknown, b: unknown, input?: unknown) {
    checks++;
    const ja = JSON.stringify(a);
    const jb = JSON.stringify(b);
    if (ja !== jb) {
        failures++;
        if (failures <= 20) console.error(`MISMATCH ${label}\n  input: ${JSON.stringify(input)}\n  old:   ${ja}\n  new:   ${jb}`);
    }
}

/* ---------- old implementations (verbatim) ---------- */
const oldClassNameToSelector = (name: string, prefix = "") => name.split(" ").map(n => `.${prefix}${n}`).join("");

const oldClassNameFactory = (prefix: string = "") => (...args: ClassNameFactoryArg[]) => {
    const classNames = new Set<string>();
    for (const arg of args) {
        if (arg && typeof arg === "string") classNames.add(arg);
        else if (Array.isArray(arg)) arg.forEach(name => classNames.add(name));
        else if (arg && typeof arg === "object") Object.entries(arg).forEach(([name, value]) => value && classNames.add(name));
    }
    return Array.from(classNames, name => prefix + name).join(" ");
};

const oldClasses = (...cs: Array<string | null | undefined | false>) => cs.filter(Boolean).join(" ");

const oldWordsFromCamel = (text: string) =>
    text.split(/(?=[A-Z][a-z])|(?<=[a-z])(?=[A-Z])/).map(w => /^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase());
const oldWordsFromPascal = (text: string) => text.split(/(?=[A-Z])/).map(w => w.toLowerCase());
const oldFormatDuration = (ms: number, human = false) => {
    const DAY = 86_400_000, HOUR = 3_600_000, MINUTE = 60_000;
    const days = Math.floor(ms / DAY);
    const hours = Math.floor((ms % DAY) / HOUR);
    const minutes = Math.floor((ms % HOUR) / MINUTE);
    const seconds = Math.floor((ms % MINUTE) / 1000);
    const pad = (n: number) => human ? n : n.toString().padStart(2, "0");
    const unit = (s: string) => human ? s : "";
    const showDays = days !== 0;
    const showHours = showDays || hours !== 0;
    const showMinutes = showHours || minutes !== 0 || !human;
    const duration = [
        showHours && `${pad(hours)}${unit("h")}`,
        showMinutes && `${pad(minutes)}${unit("m")}`,
        `${pad(seconds)}${unit("s")}`
    ].filter(Boolean).join(human ? " " : ":");
    return (showDays ? `${days}d ` : "") + duration;
};

/* ---------- corpus ---------- */
const strings = [
    "", "A", "AB", "ABc", "ABC", "ABCDef", "ItemOne", "XMLParser", "userID", "aB",
    "AB cd", "already_snake", "a1B2", "ÁbC", "A_bC", "helloWorld123", "HTTPServer",
    "getURLFromID", "ID", "id", "a", "Z", "z9", "  spaced  words ", "kebab-case-here",
    "snake_case_here", "UPPER_SNAKE", "mixedCase_with_snake", "😀EmojiTest", "emoji😀Test",
    "abc😀DEF", "\uD83D", "a\uD800B", "AAAA", "AaAa", "aA", "aAa", "iOS", "macOS", "eBay",
    "OAuth2Token", "v2API", "x", "X", "Xy", "xY", "überCool", "ÜberCool"
];
const prefixes = ["", "vc-", "runcord-", "a b ", "-"];

for (const s of strings) {
    same("wordsFromCamel", oldWordsFromCamel(s), wordsFromCamel(s), s);
    same("wordsFromPascal", oldWordsFromPascal(s), wordsFromPascal(s), s);
    for (const p of prefixes) same("classNameToSelector", oldClassNameToSelector(s, p), classNameToSelector(s, p), [s, p]);
}

const durations = [
    0, 1, 999, 1000, 59_999, 60_000, 61_000, 3_599_999, 3_600_000, 86_399_999,
    86_400_000, 90_061_000, 7 * 86_400_000 + 3_723_000, -1, -1000, -86_400_000,
    1e12, Number.MAX_SAFE_INTEGER
];
for (const ms of durations) for (const human of [false, true]) same("formatDuration", oldFormatDuration(ms, human), formatDuration(ms, human), [ms, human]);

/* ---------- fuzz ---------- */
function rng(seed: number) {
    return () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0x100000000;
    };
}
const rand = rng(0xC0FFEE);
const alphabet = "abcXYZ019_- .Áé😀\uD800\uDC00";

function randomString(maxLen: number) {
    const len = Math.floor(rand() * maxLen);
    let s = "";
    for (let i = 0; i < len; i++) s += alphabet[Math.floor(rand() * alphabet.length)];
    return s;
}

for (let i = 0; i < 5000; i++) {
    const s = randomString(40);
    same("fuzz wordsFromCamel", oldWordsFromCamel(s), wordsFromCamel(s), s);
    same("fuzz wordsFromPascal", oldWordsFromPascal(s), wordsFromPascal(s), s);
    const prefix = prefixes[Math.floor(rand() * prefixes.length)];
    same("fuzz classNameToSelector", oldClassNameToSelector(s, prefix), classNameToSelector(s, prefix), [s, prefix]);

    const ms = Math.floor((rand() - 0.35) * 1e12);
    const human = rand() > 0.5;
    same("fuzz formatDuration", oldFormatDuration(ms, human), formatDuration(ms, human), [ms, human]);
}

/* ---------- classNameFactory / classes ---------- */
function randomArg(): ClassNameFactoryArg {
    const r = rand();
    if (r < 0.4) return randomString(10);
    if (r < 0.55) return Array.from({ length: Math.floor(rand() * 4) }, () => randomString(8));
    if (r < 0.7) {
        const obj: Record<string, unknown> = {};
        const keys = ["sel", "dis", "x", "", "a b"];
        for (const k of keys) if (rand() > 0.5) obj[k] = rand() > 0.5;
        return obj;
    }
    if (r < 0.8) return "";
    if (r < 0.9) return false;
    return null;
}

for (const prefix of prefixes) {
    const oldF = oldClassNameFactory(prefix);
    const newF = classNameFactory(prefix);
    for (let i = 0; i < 5000; i++) {
        const args = Array.from({ length: Math.floor(rand() * 5) }, randomArg);
        same("fuzz classNameFactory", oldF(...args), newF(...args), args);
    }
}

for (let i = 0; i < 5000; i++) {
    const args = Array.from({ length: Math.floor(rand() * 6) }, () => {
        const r = rand();
        return r < 0.5 ? randomString(10) : r < 0.75 ? "" : r < 0.9 ? null : false;
    }) as Array<string | null | undefined | false>;
    same("fuzz classes", oldClasses(...args), classes(...args), args);
}

console.log(`\n${checks} comparisons, ${failures} mismatches`);
if (failures) process.exit(1);
console.log("OK: optimized helpers behave identically to the originals.");
