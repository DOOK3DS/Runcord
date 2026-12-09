/*
 * Runcord, a Discord client mod
 * Copyright (c) 2024 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import gitHash from "~git-hash";
import gitRemote from "~git-remote";

export { gitHash, gitRemote };

export const RUNCORD_USER_AGENT = `Runcord/${gitHash}${gitRemote ? ` (https://github.com/${gitRemote})` : ""}`;

// Legacy export for backwards compatibility
export const VENCORD_USER_AGENT = RUNCORD_USER_AGENT;
