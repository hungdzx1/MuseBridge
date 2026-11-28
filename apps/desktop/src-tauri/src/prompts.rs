use crate::config::app_data_dir;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedPrompt {
    pub id: String,
    pub title: String,
    pub content: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreatePromptPayload {
    pub title: String,
    pub content: String,
}

pub fn list_prompts(app: &AppHandle) -> Result<Vec<SavedPrompt>, String> {
    let path = app_data_dir(app)?.join("prompts.json");
    if !path.exists() {
        return Ok(vec![]);
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

fn persist_prompts(app: &AppHandle, prompts: &[SavedPrompt]) -> Result<(), String> {
    let path = app_data_dir(app)?.join("prompts.json");
    let json = serde_json::to_string_pretty(prompts).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())
}

pub fn add_prompt(app: &AppHandle, payload: CreatePromptPayload) -> Result<Vec<SavedPrompt>, String> {
    let content = payload.content.trim().to_string();
    if content.is_empty() {
        return Err("Nội dung Prompt không được để trống.".to_string());
    }
    let title = if payload.title.trim().is_empty() {
        let short: String = content.chars().take(36).collect();
        if content.chars().count() > 36 {
            format!("{short}...")
        } else {
            short
        }
    } else {
        payload.title.trim().to_string()
    };

    let mut prompts = list_prompts(app)?;
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    prompts.insert(
        0,
        SavedPrompt {
            id: format!("prm_{}", &Uuid::new_v4().simple().to_string()[..8]),
            title,
            content,
            created_at: now,
        },
    );
    persist_prompts(app, &prompts)?;
    Ok(prompts)
}

pub fn delete_prompt(app: &AppHandle, prompt_id: &str) -> Result<Vec<SavedPrompt>, String> {
    let mut prompts = list_prompts(app)?;
    prompts.retain(|p| p.id != prompt_id);
    persist_prompts(app, &prompts)?;
    Ok(prompts)
}
