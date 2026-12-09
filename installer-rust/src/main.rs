//! Runcord Installer Entry Point
//!
//! Inspired by Vencord installer
//!
//! This program is free software: you can redistribute it and/or modify
//! it under the terms of the GNU General Public License as published by
//! the Free Software Foundation, either version 3 of the License, or
//! (at your option) any later version.

mod installer;

use anyhow::{Context, Result};
use installer::{get_discord_data_dir, get_runcord_dir, is_installed};
use std::env;
use std::fs;
use std::io::{self, Write};
use std::path::PathBuf;

const RUNCORD_DEV_INSTALL: &str = "RUNCORD_DEV_INSTALL";

#[derive(Debug, Clone, Copy, PartialEq)]
enum Command {
    Install,
    Uninstall,
    Status,
}

impl std::fmt::Display for Command {
    fn fmt(&self, f: &mut impl std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Command::Install => write!(f, "install"),
            Command::Uninstall => write!(f, "uninstall"),
            Command::Status => write!(f, "status"),
        }
    }
}

fn print_header() {
    println!();
    println!("╔══════════════════════════════════╗");
    println!("║        🧡 Runcord Setup         ║");
    println!("╚══════════════════════════════════╝");
    println!();
}

fn log_info(message: &str) {
    println!("ℹ️  {}", message);
}

fn log_success(message: &str) {
    println!("✅ {}", message);
}

fn log_error(message: &str) {
    eprintln!("❌ {}", message);
}

fn log_warning(message: &str) {
    eprintln!("⚠️  {}", message);
}

fn parse_args() -> Result<Command> {
    let args: Vec<String> = env::args().collect();
    
    if args.len() > 1 {
        match args[1].as_str() {
            "install" => Ok(Command::Install),
            "uninstall" => Ok(Command::Uninstall),
            "status" => Ok(Command::Status),
            "-h" | "--help" => {
                print_help();
                std::process::exit(0);
            }
            _ => Err(anyhow::anyhow!("Unknown command: {}", args[1])),
        }
    } else if env::var_os(RUNCORD_DEV_INSTALL).is_some() {
        // Development mode - download from releases
        Ok(Command::Install)
    } else {
        print_help();
        Ok(Command::Status)
    }
}

fn print_help() {
    println!("Usage: runcord-installer [command]");
    println!();
    println!("Commands:");
    println!("  install     Install Runcord");
    println!("  uninstall   Uninstall Runcord");
    println!("  status      Show installation status");
    println!("  --help, -h  Show this help message");
}

fn download_file(url: &str, output: &PathBuf) -> Result<()> {
    log_info(&format!("Downloading from {}...", url));
    
    let response = reqwest::blocking::get(url)
        .context("Failed to download file")?;
    
    if !response.status().is_success() {
        return Err(anyhow::anyhow!("HTTP {}", response.status()));
    }
    
    let mut file = fs::File::create(output)
        .context("Failed to create output file")?;
    
    let content = response.bytes()
        .context("Failed to read response body")?;
    
    file.write_all(&content)
        .context("Failed to write to output file")?;
    
    log_success("Download complete");
    Ok(())
}

fn apply_patch(discord_dir: &PathBuf, patch_url: &str) -> Result<()> {
    // Download patch file
    let mut patch_path = std::env::temp_dir();
    patch_path.push("runcord_patch.js");
    
    download_file(patch_url, &patch_path)?;
    
    // Copy patch to Discord directory
    let patch_dest = discord_dir.join("apply-runcord.js");
    fs::copy(&patch_path, &patch_dest)
        .context("Failed to copy patch file")?;
    
    log_success("Patch applied");
    
    // Clean up temp file
    let _ = fs::remove_file(&patch_path);
    
    Ok(())
}

fn install() -> Result<()> {
    print_header();
    
    let discord_dir = get_discord_data_dir()?;
    log_info(&format!("Discord location: {}", discord_dir.display()));
    
    if !discord_dir.exists() {
        log_error("Discord is not installed or not found at the expected location");
        log_info("Please install Discord first, then run this installer again.");
        return Err(anyhow::anyhow!("Discord not found"));
    }
    
    // Check if already installed
    if is_installed()? {
        log_warning("Runcord is already installed");
        println!("Run with --uninstall to remove it, or re-run to update.");
        return Ok(());
    }
    
    // Create runcord directory
    let runcord_dir = get_runcord_dir()?;
    fs::create_dir_all(&runcord_dir)
        .context("Failed to create runcord directory")?;
    
    // Download and apply patch
    let patch_url = "https://raw.githubusercontent.com/DOOK3DS/Runcord/main/apply-runcord.js";
    apply_patch(&discord_dir, patch_url)?;
    
    // Copy config
    let config_src = discord_dir.join("data\\config");
    let config_dest = runcord_dir.join("config.json");
    if config_src.exists() {
        fs::copy(&config_src, &config_dest).ok();
    }
    
    // Create default config if not exists
    if !config_dest.exists() {
        let default_config = serde_json::json!({
            "plugins": {},
            "settings": {}
        });
        fs::write(&config_dest, serde_json::to_string_pretty(&default_config)?).ok();
    }
    
    log_success("Installation complete!");
    log_info("Restart Discord to apply changes.");
    
    Ok(())
}

fn uninstall() -> Result<()> {
    print_header();
    
    let runcord_dir = get_runcord_dir()?;
    let discord_dir = get_discord_data_dir()?;
    
    if !runcord_dir.exists() {
        log_warning("Runcord doesn't appear to be installed");
        return Ok(());
    }
    
    // Remove runcord directory
    fs::remove_dir_all(&runcord_dir)
        .context("Failed to remove runcord directory")?;
    
    // Remove patch file
    let patch_file = discord_dir.join("apply-runcord.js");
    if patch_file.exists() {
        fs::remove_file(&patch_file)
            .context("Failed to remove patch file")?;
    }
    
    log_success("Uninstallation complete!");
    
    Ok(())
}

fn status() -> Result<()> {
    let installed = is_installed()?;
    
    if installed {
        log_success("Runcord is installed and active");
    } else {
        log_info("Runcord is not installed");
    }
    
    Ok(())
}

fn main() -> Result<()> {
    let cmd = parse_args()?;
    
    match cmd {
        Command::Install => install()?,
        Command::Uninstall => uninstall()?,
        Command::Status => status()?,
    }
    
    Ok(())
}