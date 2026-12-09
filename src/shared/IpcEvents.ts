/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const enum IpcEvents {
    INIT_FILE_WATCHERS = "RuncordInitFileWatchers",

    OPEN_QUICKCSS = "RuncordOpenQuickCss",
    GET_QUICK_CSS = "RuncordGetQuickCss",
    SET_QUICK_CSS = "RuncordSetQuickCss",
    QUICK_CSS_UPDATE = "RuncordQuickCssUpdate",

    GET_SETTINGS = "RuncordGetSettings",
    SET_SETTINGS = "RuncordSetSettings",

    GET_THEMES_LIST = "RuncordGetThemesList",
    GET_THEME_DATA = "RuncordGetThemeData",
    GET_THEME_SYSTEM_VALUES = "RuncordGetThemeSystemValues",
    THEME_UPDATE = "RuncordThemeUpdate",

    OPEN_EXTERNAL = "RuncordOpenExternal",
    OPEN_THEMES_FOLDER = "RuncordOpenThemesFolder",
    OPEN_SETTINGS_FOLDER = "RuncordOpenSettingsFolder",

    UPDATER_LIST_UPDATES = "RuncordGetUpdates",
    UPDATER_GET_REPO = "RuncordGetRepo",
    UPDATER_FETCH_UPDATE = "RuncordUpdate",
    UPDATER_APPLY_UPDATE = "RuncordBuild",

    OPEN_MONACO_EDITOR = "RuncordOpenMonacoEditor",
    GET_MONACO_THEME = "RuncordGetMonacoTheme",

    GET_PLUGIN_IPC_METHOD_MAP = "RuncordGetPluginIpcMethodMap",

    CSP_IS_DOMAIN_ALLOWED = "RuncordCspIsDomainAllowed",
    CSP_REMOVE_OVERRIDE = "RuncordCspRemoveOverride",
    CSP_REQUEST_ADD_OVERRIDE = "RuncordCspRequestAddOverride",

    GET_RENDERER_CSS = "RuncordGetRendererCss",
    RENDERER_CSS_UPDATE = "RuncordRendererCssUpdate",
    PRELOAD_GET_RENDERER_JS = "RuncordPreloadGetRendererJs",

    SUPPORTS_WINDOWS_MATERIAL = "RuncordSupportsWindowsMaterial",

    PERF_CORE_INGEST = "RuncordPerfCoreIngest",
    PERF_CORE_OUTCOME = "RuncordPerfCoreOutcome",
    PERF_CORE_REPORT = "RuncordPerfCoreReport",
}
