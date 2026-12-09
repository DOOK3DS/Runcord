/*
 * Runcord, a Discord client mod
 * Copyright (c) 2025 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export function createAndAppendStyle(id: string, target: HTMLElement) {
    const style = document.createElement("style");
    style.id = id;
    target.append(style);
    return style;
}

export const classNameToSelector = (name: string, prefix = "") => {
    let out = "";
    for (const n of name.split(" ")) out += `.${prefix}${n}`;
    return out;
};

export type ClassNameFactoryArg = string | string[] | Record<string, unknown> | false | null | undefined | 0 | "";

/**
 * @param prefix The prefix to add to each class, defaults to `""`
 * @returns A classname generator function
 * @example
 * const cl = classNameFactory("plugin-");
 *
 * cl("base", ["item", "editable"], { selected: null, disabled: true })
 * // => "plugin-base plugin-item plugin-editable plugin-disabled"
 */
export const classNameFactory = (prefix: string = "") => (...args: ClassNameFactoryArg[]) => {
    // Small array instead of a Set: calls almost always pass < 8 entries, and
    // Set + Array.from + join allocated 3 objects per call on the render path.
    const classNames: string[] = [];
    for (const arg of args) {
        if (arg && typeof arg === "string") {
            if (!classNames.includes(arg)) classNames.push(arg);
        } else if (Array.isArray(arg)) {
            for (let i = 0; i < arg.length; i++) {
                if (!(i in arg)) continue; // forEach skips holes; keep that behaviour
                const name = arg[i];
                if (!classNames.includes(name)) classNames.push(name);
            }
        } else if (arg && typeof arg === "object") {
            for (const name of Object.keys(arg)) {
                if ((arg as Record<string, unknown>)[name] && !classNames.includes(name)) classNames.push(name);
            }
        }
    }

    if (!prefix) return classNames.join(" ");

    let out = "";
    for (let i = 0; i < classNames.length; i++) {
        out += (i ? " " : "") + prefix + classNames[i];
    }
    return out;
};
