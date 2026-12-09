# Runcord Installation

## Quick Install (Recommended)

### Using the installer script

```bash
pnpm setup
```

This will:
1. Download the latest Runcord installer
2. Install Runcord to your Discord desktop app
3. Patch Discord to load Runcord

### Manual Installation

1. Download the latest release from [Runcord Releases](https://github.com/RuncordDev/Runcord/releases)
2. Extract the files to Discord's application folder:
   - **Windows**: `%LOCALAPPDATA%\Discord`
   - **macOS**: `~/Library/Application Support/Discord`
   - **Linux**: `~/.var/app/com.discordapp.Discord/config/discord`

## Browser Extension

For web Discord, install the extension from:
- Chrome Web Store (coming soon)
- Firefox Add-ons (coming soon)

## Development Install

To install a development build:

```bash
pnpm build:dev
pnpm inject
```

## Uninstall

```bash
pnpm setup --uninstall
```

Or run the installer directly:
```bash
RuncordInstaller --uninstall
```