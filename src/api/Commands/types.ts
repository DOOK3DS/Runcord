/*
 * Runcord, a Discord client mod
 * Copyright (c) 2025 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Command } from "@runcord/discord-types";
export { ApplicationCommandInputType, ApplicationCommandOptionType, ApplicationCommandType } from "@runcord/discord-types/enums";

export interface RuncordCommand extends Command {
    isRuncordCommand?: boolean;
    isVencordCommand?: boolean;
    rootCommand?: RuncordCommand;
}

// Legacy export for backwards compatibility
export type VencordCommand = RuncordCommand;
