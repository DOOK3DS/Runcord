#!/usr/bin/env node
/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * Instalador do Runcord para Discord Desktop.
 * Replica fielmente o mecanismo do instalador oficial (VencordInstaller):
 *   1. Renomeia resources/app.asar -> resources/_app.asar
 *   2. Copia os arquivos de dist/ para %APPDATA%/Runcord/dist
 *   3. Grava um novo resources/app.asar que faz require() do patcher externo
 *
 * Uso:  node apply-runcord.js
 * Reverter: node apply-runcord.js --uninstall
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const REPO_DIST = path.join(__dirname, "dist");
// Mesmo caminho que o patcher usa por padrão:
// app.getPath("userData")/../Runcord  ->  %APPDATA%\Runcord
const DATA_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Runcord");
const INSTALL_DIST = path.join(DATA_DIR, "dist");
const INSTALLED_PATCHER = path.join(INSTALL_DIST, "patcher.js");

const UNINSTALL = process.argv.includes("--uninstall");

function log(msg) { console.log(msg); }
function die(msg) { console.error("\n[ERRO] " + msg); process.exit(1); }

/* ---------- Writer de ASAR mínimo (portado de app_asar.go) ---------- */
function writeAppAsar(outFile, patcherPath) {
    const packageJson = "{\n\t\"name\": \"discord\",\n\t\"main\": \"index.js\"\n}";
    const header = { files: {} };
    const { files } = header;

    let fileContents = "";

    const indexJsContents = "require(" + JSON.stringify(patcherPath) + ")";
    const indexJsBytes = Buffer.byteLength(indexJsContents, "utf-8");
    fileContents += indexJsContents;
    files["index.js"] = { size: indexJsBytes, offset: "0" };

    fileContents += packageJson;
    files["package.json"] = { size: Buffer.byteLength(packageJson, "utf-8"), offset: String(indexJsBytes) };

    let headerString = JSON.stringify(header);
    const headerStringSize = Buffer.byteLength(headerString, "utf-8");
    const dataSize = 4;
    const alignedSize = (headerStringSize + dataSize - 1) & ~(dataSize - 1);
    const headerSize = alignedSize + 8;
    const headerObjectSize = alignedSize + dataSize;
    const diff = alignedSize - headerStringSize;
    if (diff > 0) headerString += "0".repeat(diff);

    const sizeBuf = Buffer.alloc(16);
    sizeBuf.writeUInt32LE(dataSize >>> 0, 0);
    sizeBuf.writeUInt32LE(headerSize >>> 0, 4);
    sizeBuf.writeUInt32LE(headerObjectSize >>> 0, 8);
    sizeBuf.writeUInt32LE(headerStringSize >>> 0, 12);

    const out = Buffer.concat([
        sizeBuf,
        Buffer.from(headerString, "utf-8"),
        Buffer.from(fileContents, "utf-8")
    ]);
    fs.writeFileSync(outFile, out);
}

/* ---------- Localizar instalação do Discord ---------- */
function findDiscordResources() {
    const candidates = [
        path.join(process.env.LOCALAPPDATA || "", "Discord"),
        path.join(process.env.LOCALAPPDATA || "", "Programs", "Discord"),
        "C:\\Program Files\\Discord",
        "C:\\Program Files (x86)\\Discord"
    ].filter(Boolean);

    for (const base of candidates) {
        if (!fs.existsSync(base)) continue;
        // Subpastas app-X.Y.Z (Squirrel/Windows)
        const appDirs = fs.readdirSync(base)
            .filter(n => n.startsWith("app-") && fs.statSync(path.join(base, n)).isDirectory());

        if (appDirs.length) {
            appDirs.sort((a, b) => {
                const va = a.slice(4).split(".").map(Number);
                const vb = b.slice(4).split(".").map(Number);
                for (let i = 0; i < Math.max(va.length, vb.length); i++) {
                    if ((va[i] || 0) !== (vb[i] || 0)) return (vb[i] || 0) - (va[i] || 0);
                }
                return 0;
            });
            return path.join(base, appDirs[0], "resources");
        }

        // Instalação "flat" (electron comum)
        const direct = path.join(base, "resources");
        if (fs.existsSync(path.join(direct, "app.asar"))) return direct;
    }
    return null;
}

function isDiscordRunning() {
    try {
        const { execSync } = require("child_process");
        const out = execSync('tasklist /FI "IMAGENAME eq Discord.exe" /NH', { encoding: "utf-8" });
        return /discord\.exe/i.test(out);
    } catch {
        return false;
    }
}

// Arquivos que o Discord Desktop realmente carrega (ver src/main/updater/common.ts)
const DESKTOP_FILES = ["patcher.js", "preload.js", "renderer.js", "renderer.css"];

function copyDist() {
    fs.rmSync(INSTALL_DIST, { recursive: true, force: true });
    fs.mkdirSync(INSTALL_DIST, { recursive: true });

    for (const file of DESKTOP_FILES) {
        for (const name of [file, file + ".map"]) {
            const src = path.join(REPO_DIST, name);
            if (fs.existsSync(src)) fs.copyFileSync(src, path.join(INSTALL_DIST, name));
        }
    }

    const nativeSrc = path.join(REPO_DIST, "native");
    if (fs.existsSync(nativeSrc)) {
        fs.cpSync(nativeSrc, path.join(INSTALL_DIST, "native"), { recursive: true });
    }
}

/* ---------- Instalar ---------- */
function install() {
    if (isDiscordRunning()) {
        die("O Discord está aberto. Feche-o completamente (inclusive na bandeja do sistema) e tente novamente.");
    }

    const resources = findDiscordResources();
    if (!resources) die("Não encontrei a instalação do Discord Desktop.");

    const appAsar = path.join(resources, "app.asar");
    const appAsarBackup = path.join(resources, "_app.asar");

    log("Discord resources: " + resources);

    // 1) Backup do app.asar original (só na primeira vez)
    if (!fs.existsSync(appAsarBackup)) {
        if (!fs.existsSync(appAsar)) die("app.asar não encontrado em " + resources);
        log("Renomeando app.asar -> _app.asar (backup do original)...");
        fs.renameSync(appAsar, appAsarBackup);
    } else {
        log("_app.asar já existe (instalação anterior detectada). Atualizando...");
    }

    // 2) Copiar dist para %APPDATA%\Runcord\dist
    log("Copiando arquivos do Runcord para " + INSTALL_DIST + " ...");
    copyDist();

    if (!fs.existsSync(INSTALLED_PATCHER)) die("patcher.js não encontrado após copiar dist.");

    // 3) Gravar novo app.asar que carrega o patcher
    log("Gravando novo app.asar...");
    writeAppAsar(appAsar, INSTALLED_PATCHER);

    // Verificação básica: o arquivo existe e tem tamanho coerente
    const { size } = fs.statSync(appAsar);
    log("\n✅ Instalação concluída com sucesso!");
    log("   app.asar (" + size + " bytes) -> " + INSTALLED_PATCHER);
    log("\nAbra o Discord normalmente. Procure por 'Runcord' nas Configurações.");
}

/* ---------- Desinstalar ---------- */
function uninstall() {
    if (isDiscordRunning()) {
        die("O Discord está aberto. Feche-o completamente e tente novamente.");
    }

    const resources = findDiscordResources();
    if (!resources) die("Não encontrei a instalação do Discord Desktop.");

    const appAsar = path.join(resources, "app.asar");
    const appAsarBackup = path.join(resources, "_app.asar");

    if (!fs.existsSync(appAsarBackup)) {
        log("O Runcord não parece estar instalado (nenhum _app.asar encontrado).");
        return;
    }

    log("Removendo app.asar modificado...");
    try { fs.unlinkSync(appAsar); } catch { }
    log("Restaurando app.asar original...");
    fs.renameSync(appAsarBackup, appAsar);

    log("\n✅ Runcord desinstalado. O Discord voltou ao normal.");
}

if (UNINSTALL) uninstall();
else install();
