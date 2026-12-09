//! Runcord Installer Library
//! 
//! Provides cross-platform installation functionality for Runcord

use anyhow::{Context, Result};
use dirs::user_app_config_dir;
use std::path::PathBuf;

/// Get the Runcord GitHub releases URL
pub fn get_releases_url() -> &'static str {
    "https://github.com/DOOK3DS/Runcord/releases/latest/download"
}

/// Get the Discord data directory path for the current platform
pub fn get_discord_data_dir() -> Result<PathBuf> {
    #[cfg(windows)]
    {
        let local_appdata = std::env::var("LOCALAPPDATA").context("LOCALAPPDATA not set")?;
        Ok(PathBuf::from(local_appdata).join("Discord"))
    }
    
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").context("HOME not set")?;
        Ok(std::path::PathBuf::from(&home).join("Library/Application Support/discord"))
    }
    
    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").context("HOME not set")?;
        Ok(std::path::PathBuf::from(&home).join(".config/Discord"))
    }
    
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        Err(anyhow::anyhow!("Unsupported platform"))
    }
}

/// Get the Runcord installation directory
pub fn get_runcord_dir() -> Result<PathBuf> {
    let discord_dir = get_discord_data_dir()?;
    Ok(discord_dir.join("runcord"))
}

/// Check if Runcord is installed
pub fn is_installed() -> Result<bool> {
    let runcord_dir = get_runcord_dir()?;
    Ok(runcord_dir.exists())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_get_releases_url() {
        assert_eq!(get_releases_url(), "https://github.com/DOOK3DS/Runcord/releases/latest/download");
    }
}