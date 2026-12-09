#!/usr/bin/env node

/*
 * Runcord Installer Script
 * Inspired by Vencord installer
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
*/

import { execSync, spawn } from "child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

// Try to load from release assets or use fallback
const RELEASE_BASE_URL = "https://github.com/RuncordDev/Runcord/releases/latest/download/";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ANSI Colors for nice output
const colors = {
    green: "\x1b[32m",
    red: "\x1b[31m",
    yellow: "\x1b[33m",
    blue: "\x1b[34m",
    reset: "\x1b[0m",
    bold: "\x1b[1m",
};

function log(message, color = colors.reset) {
    console.log(`${color}${message}${colors.reset}`);
}

function logError(message) {
    log(`❌ ${message}`, colors.red);
}

function logSuccess(message) {
    log(`✅ ${message}`, colors.green);
}

function logInfo(message) {
    log(`ℹ️  ${message}`, colors.blue);
}

function logWarning(message) {
    log(`⚠️  ${message}`, colors.yellow);
}

function getPlatform() {
    switch (process.platform) {
        case "win32": return "windows";
        case "darwin": return "macos";
        case "linux": return "linux";
        default: throw new Error("Unsupported platform");
    }
}

function getBinaryName(platform) {
    const baseName = "RuncordInstaller";
    switch (platform) {
        case "windows": return baseName + ".exe";
        case "macos": return baseName + "-darwin";
        case "linux": return baseName + "-linux";
        default: return baseName;
    }
}

async function downloadInstaller() {
    const platform = getPlatform();
    const binaryName = getBinaryName(platform);
    const url = RELEASE_BASE_URL + binaryName;
    
    logInfo(`Downloading Runcord installer for ${platform}...`);
    
    const tempDir = join(__dirname, "temp_installer");
    if (!existsSync(tempDir)) mkdirSync(tempDir, { recursive: true });
    
    const outputPath = join(tempDir, binaryName);
    
    try {
        const res = await fetch(url, {
            headers: { "User-Agent": "Runcord Installer" }
        });
        
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        
        const buffer = Buffer.from(await res.arrayBuffer());
        writeFileSync(outputPath, buffer);
        
        if (platform === "macos") {
            execSync(`chmod +x "${outputPath}"`, { stdio: "inherit" });
        }
        
        return outputPath;
    } catch (e) {
        throw new Error(`Failed to download installer: ${e.message}`);
    }
}

function printHeader() {
    console.log("\n");
    log("╔══════════════════════════════════╗", colors.bold);
    log("║        🧡 Runcord Setup         ║", colors.green);
    log("╚══════════════════════════════════╝", colors.green);
    console.log("\n");
}

async function main() {
    printHeader();
    
    const args = process.argv.slice(2);
    
    // If --uninstall flag
    const uninstallIdx = args.indexOf("--uninstall");
    if (uninstallIdx !== -1) {
        args.splice(uninstallIdx, 1);
    }
    
    try {
        const installerPath = await downloadInstaller();
        
        logSuccess("Installer downloaded successfully!");
        logInfo("Starting installation...\n");
        
        const platform = getPlatform();
        
        const result = spawn(installerPath, args, {
            stdio: "inherit",
            shell: platform === "windows",
            env: {
                ...process.env,
                RUNCORD_DEV_INSTALL: "1",
            }
        });
        
        result.on("close", (code) => {
            // Cleanup temp files
            const tempDir = join(__dirname, "temp_installer");
            if (existsSync(tempDir)) rmSync(tempDir, { recursive: true });
            
            if (code === 0) {
                console.log("\n");
                logSuccess("Installation complete!");
                logInfo("Restart Discord to apply changes.\n");
            } else {
                logError(`Installation failed with code: ${code}`);
                process.exit(code);
            }
        });
        
    } catch (error) {
        logError(error.message);
        logWarning("This feature requires the installer binary to be built first.");
        logInfo("Run: cd installer-rust && cargo build --release");
        process.exit(1);
    }
}

main();