# Runcord Installer

A cross-platform Rust installer for Runcord, inspired by the Vencord installer.

## Building

### Prerequisites

- Rust toolchain (stable)
- Cargo

### Build Commands

```bash
# Build for current platform
cargo build --release

# Build for specific targets
cargo build --release --target x86_64-pc-windows-msvc
cargo build --release --target x86_64-apple-darwin
cargo build --release --target x86_64-unknown-linux-gnu
```

### Windows

```bash
cargo build --release
# Output: target/release/RuncordInstaller.exe
```

### macOS

```bash
cargo build --release --target x86_64-apple-darwin
# Output: target/release/RuncordInstaller
```

### Linux

```bash
cargo build --release --target x86_64-unknown-linux-gnu
# Output: target/release/RuncordInstaller
```

## Release Process

The installer binaries are built via GitHub Actions when changes are pushed to the `main` branch. The binaries are uploaded as release assets and used by the JavaScript installer (`install.js`) in the root repository.

## License

GPL-3.0-or-later