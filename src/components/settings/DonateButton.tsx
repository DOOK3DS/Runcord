/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button, ButtonProps, TextButton } from "@components/Button";
import { Heart } from "@components/Heart";

export default function DonateButton({ variant, ...props }: Omit<ButtonProps, "children" | "onClick" | "className">) {
    const commonProps = {
        ...props,
        onClick: () => RuncordNative.native.openExternal("https://github.com/sponsors/RuncordDev"),
        className: "runcord-donate-button",
        children: <><Heart />Donate</>
    };

    return variant
        ? <Button variant={variant} {...commonProps} />
        : <TextButton variant="secondary" {...commonProps} />;
}
