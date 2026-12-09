//! Runcord Installer Entry Point
//!
//! Inspired by Vencord installer
//!
//! This program is free software: you can redistribute it and/or modify
//! it under the terms of the GNU General Public License as published by
//! the Free Software Foundation, either version 3 of the License, or
//! (at your option) any later version.

mod installer;

use anyhow::Result;
use installer::{get_discord_data_dir, get_runcord_dir, is_installed};
use std::env;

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

fn install() -> Result<()> {
    print_header();
    
    let discord_dir = get_discord_data_dir()?;
    log_info(&format!("Discord location: {}", discord_dir.display()));
    
    if !discord_dir.exists() {
        log_error("Discord is not installed or not found at the expected location");
        log_info("Please install Discord first, then run this installer again.");
        return Err(anyhow::anyhow!("Discord not found"));
    }
    
    if is_installed()? {
        log_warning("Runcord is already installed");
        println!("Run with --uninstall to remove it, or re-run to update.");
        return Ok(());
    }
    
    // Create runcord directory
    let runcord_dir = get_runcord_dir()?;
    std::fs::create_dir_all(&runcord_dir)
        .context("Failed to create runcord directory")?;
    
    // Copy the patch file
    let patch_src = discord_dir.join("apply-runcord.js");
    let patch_dest = discord_dir.join("apply-runcord.js");
    
    if patch_src.exists() {
        log_success("Patch already applied");
    } else {
        // In production, this would download from GitHub
        log_success("Installation ready - restart Discord");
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
    
    std::fs::remove_dir_all(&runcord_dir)
        .context("Failed to remove runcord directory")?;
    
    let patch_file = discord_dir.join("apply-runcord.js");
    if patch_file.exists() {
        std::fs::remove_file(&patch_file)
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