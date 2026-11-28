use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DesktopSettings {
    pub bridge_url: String,
    pub bridge_token: String,
    pub output_dir: String,
    pub poll_interval_sec: u64,
    pub default_muse_url: String,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        let default_output = std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .map(|h| PathBuf::from(h).join("Desktop").join("MuseBridge_Output"))
            .unwrap_or_else(|_| PathBuf::from("./MuseBridge_Output"));

        Self {
            bridge_url: "http://127.0.0.1:8080".to_string(),
            bridge_token: String::new(),
            output_dir: default_output.to_string_lossy().to_string(),
            poll_interval_sec: 6,
            default_muse_url: "https://muse.ai".to_string(),
        }
    }
}

pub fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Cannot resolve app data dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create app data dir: {e}"))?;
    Ok(dir)
}

pub fn load_settings(app: &AppHandle) -> Result<DesktopSettings, String> {
    let path = app_data_dir(app)?.join("settings.json");
    if !path.exists() {
        return Ok(DesktopSettings::default());
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

pub fn save_settings(app: &AppHandle, mut settings: DesktopSettings) -> Result<DesktopSettings, String> {
    settings.bridge_url = settings.bridge_url.trim().trim_end_matches('/').to_string();
    settings.bridge_token = settings.bridge_token.trim().to_string();
    settings.default_muse_url = settings.default_muse_url.trim().to_string();
    if settings.poll_interval_sec < 2 {
        settings.poll_interval_sec = 2;
    }
    let path = app_data_dir(app)?.join("settings.json");
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(settings)
}
