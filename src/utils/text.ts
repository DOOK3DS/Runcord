/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Utils for readable text transformations eg: `toTitle(fromKebab())`

const isAsciiUpper = (code: number) => code >= 65 && code <= 90;
const isAsciiLower = (code: number) => code >= 97 && code <= 122;

const isAllCaps = (word: string) => {
    if (word.length < 2) return false;
    for (let i = 0; i < word.length; i++) {
        if (!isAsciiUpper(word.charCodeAt(i))) return false;
    }
    return true;
};

// Case style to words
export const wordsFromCamel = (text: string) => {
    const words: string[] = [];
    let start = 0;
    for (let i = 1; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (
            (isAsciiUpper(code) && isAsciiLower(text.charCodeAt(i + 1))) ||
            (isAsciiLower(text.charCodeAt(i - 1)) && isAsciiUpper(code))
        ) {
            const word = text.slice(start, i);
            words.push(isAllCaps(word) ? word : word.toLowerCase());
            start = i;
        }
    }

    const word = text.slice(start);
    words.push(isAllCaps(word) ? word : word.toLowerCase());
    return words;
};
export const wordsFromSnake = (text: string) => text.toLowerCase().split("_");
export const wordsFromKebab = (text: string) => text.toLowerCase().split("-");
export const wordsFromPascal = (text: string) => {
    const words: string[] = [];
    let start = 0;
    for (let i = 1; i < text.length; i++) {
        if (isAsciiUpper(text.charCodeAt(i))) {
            words.push(text.slice(start, i).toLowerCase());
            start = i;
        }
    }
    words.push(text.slice(start).toLowerCase());
    return words;
};
export const wordsFromTitle = (text: string) => text.toLowerCase().split(" ");

// Words to case style
export const wordsToCamel = (words: string[]) =>
    words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join("");
export const wordsToSnake = (words: string[]) => words.join("_").toUpperCase();
export const wordsToKebab = (words: string[]) => words.join("-").toLowerCase();
export const wordsToPascal = (words: string[]) =>
    words.map(w => w[0].toUpperCase() + w.slice(1)).join("");
export const wordsToTitle = (words: string[]) =>
    words.map(w => w[0].toUpperCase() + w.slice(1)).join(" ");

const units = ["years", "months", "weeks", "days", "hours", "minutes", "seconds"] as const;
type Units = typeof units[number];

function getUnitStr(unit: Units, isOne: boolean, short: boolean) {
    if (short === false) return isOne ? unit.slice(0, -1) : unit;

    return unit[0];
}

/**
 * Forms time into a human readable string link "1 day, 2 hours, 3 minutes and 4 seconds"
 * @param time The time on the specified unit
 * @param unit The unit the time is on
 * @param short Whether to use short units like "d" instead of "days"
 */
export function formatDurationVerbose(time: number, unit: Units, short: boolean = false) {
    const { moment } = require("@webpack/common") as typeof import("@webpack/common");
    const dur = moment.duration(time, unit);

    let unitsAmounts = units.map(unit => ({ amount: dur[unit](), unit }));

    let amountsToBeRemoved = 0;

    outer:
    for (let i = 0; i < unitsAmounts.length; i++) {
        if (unitsAmounts[i].amount === 0 || !(i + 1 < unitsAmounts.length)) continue;
        for (let v = i + 1; v < unitsAmounts.length; v++) {
            if (unitsAmounts[v].amount !== 0) continue outer;
        }

        amountsToBeRemoved = unitsAmounts.length - (i + 1);
    }
    unitsAmounts = amountsToBeRemoved === 0 ? unitsAmounts : unitsAmounts.slice(0, -amountsToBeRemoved);

    const daysAmountIndex = unitsAmounts.findIndex(({ unit }) => unit === "days");
    if (daysAmountIndex !== -1) {
        const daysAmount = unitsAmounts[daysAmountIndex];

        const daysMod = daysAmount.amount % 7;
        if (daysMod === 0) unitsAmounts.splice(daysAmountIndex, 1);
        else daysAmount.amount = daysMod;
    }

    let res: string = "";
    while (unitsAmounts.length) {
        const { amount, unit } = unitsAmounts.shift()!;

        if (res.length) res += unitsAmounts.length ? ", " : " and ";

        if (amount > 0 || res.length) {
            res += `${amount} ${getUnitStr(unit, amount === 1, short)}`;
        }
    }

    return res.length ? res : `0 ${getUnitStr(unit, false, short)}`;
}

export function formatDuration(ms: number, human = false) {
    const DAY = 86_400_000;
    const HOUR = 3_600_000;
    const MINUTE = 60_000;

    const days = Math.floor(ms / DAY);
    const hours = Math.floor((ms % DAY) / HOUR);
    const minutes = Math.floor((ms % HOUR) / MINUTE);
    const seconds = Math.floor((ms % MINUTE) / 1000);

    const showDays = days !== 0;
    const showHours = showDays || hours !== 0;
    const showMinutes = showHours || minutes !== 0 || !human;

    let duration = "";
    if (human) {
        if (showHours) duration += hours + "h ";
        if (showMinutes) duration += minutes + "m ";
        duration += seconds + "s";
    } else {
        if (showHours) duration += hours.toString().padStart(2, "0") + ":";
        if (showMinutes) duration += minutes.toString().padStart(2, "0") + ":";
        duration += seconds.toString().padStart(2, "0");
    }

    return (showDays ? `${days}d ` : "") + duration;
}

/**
 * Join an array of strings in a human readable way (1, 2 and 3)
 * @param elements Elements
 */
export function humanFriendlyJoin(elements: string[]): string;
/**
 * Join an array of strings in a human readable way (1, 2 and 3)
 * @param elements Elements
 * @param mapper Function that converts elements to a string
 */
export function humanFriendlyJoin<T>(elements: T[], mapper: (e: T) => string): string;
export function humanFriendlyJoin(elements: any[], mapper: (e: any) => string = s => s): string {
    const { length } = elements;
    if (length === 0)
        return "";
    if (length === 1)
        return mapper(elements[0]);

    let s = "";

    for (let i = 0; i < length; i++) {
        s += mapper(elements[i]);
        if (length - i > 2)
            s += ", ";
        else if (length - i > 1)
            s += " and ";
    }

    return s;
}

/**
 * Wrap the text in ``` with an optional language
 */
export function makeCodeblock(text: string, language?: string) {
    const chars = "```";
    return `${chars}${language || ""}\n${text.replaceAll("```", "\\`\\`\\`")}\n${chars}`;
}

export function stripIndent(strings: TemplateStringsArray, ...values: any[]) {
    const string = String.raw({ raw: strings }, ...values);

    const match = string.match(/^[ \t]*(?=\S)/gm);
    if (!match) return string.trim();

    const minIndent = match.reduce((r, a) => Math.min(r, a.length), Infinity);
    return string.replace(new RegExp(`^[ \\t]{${minIndent}}`, "gm"), "").trim();
}

export const ZWSP = "\u200b";
export function toInlineCode(s: string) {
    return "``" + ZWSP + s.replaceAll("`", ZWSP + "`" + ZWSP) + ZWSP + "``";
}

export const escapeRegExp: (s: string) => string = RegExp.escape ?? function (s: string) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};
