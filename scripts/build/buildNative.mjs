#!/usr/bin/env node
/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Builds the Rust Performance Core and places it next to the JS bundles.
// Run with: pnpm native:build
import { spawnSync } from "child_process";
import { copyFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";

const crateDir = "native/runcord-perf-core";
const manifest = join(crateDir, "Cargo.toml");
const dll = join(crateDir, "target/release/runcord_perf_core.dll");

const cargo = spawnSync("cargo", ["build", "--release", "--manifest-path", manifest], {
    stdio: "inherit",
    shell: process.platform === "win32"
});

if (cargo.status !== 0) {
    console.error("cargo build failed");
    process.exit(cargo.status ?? 1);
}

if (!existsSync(dll)) {
    console.error("Native addon not found after build:", dll);
    process.exit(1);
}

mkdirSync("dist/native", { recursive: true });
try {
    copyFileSync(dll, "dist/native/runcord_perf_core.node");
} catch (err) {
    console.error("Could not copy the addon. Close Discord completely and run again.", err.message);
    process.exit(1);
}
console.log("Built dist/native/runcord_perf_core.node");
