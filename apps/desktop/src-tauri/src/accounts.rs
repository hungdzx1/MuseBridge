use crate::config::app_data_dir;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MuseAccount {
    pub id: String,
    pub name: String,
    pub email: String,
    pub portal_url: String,
    #[serde(default)]
    pub cookie_input: String,
    pub bootstrapped: bool,
    pub bootstrapped_at: Option<String>,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateAccountPayload {
    pub name: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub portal_url: String,
    #[serde(default)]
    pub cookie_input: String,
    #[serde(default)]
    pub note: String,
}

pub fn list_accounts(app: &AppHandle) -> Result<Vec<MuseAccount>, String> {
    let path = app_data_dir(app)?.join("accounts.json");
    if !path.exists() {
        return Ok(vec![]);
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

fn persist_accounts(app: &AppHandle, accounts: &[MuseAccount]) -> Result<(), String> {
    let path = app_data_dir(app)?.join("accounts.json");
    let json = serde_json::to_string_pretty(accounts).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())
}

pub fn add_account(app: &AppHandle, payload: CreateAccountPayload) -> Result<MuseAccount, String> {
    let mut accounts = list_accounts(app)?;
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let acc = MuseAccount {
        id: format!("acc_{}", &Uuid::new_v4().simple().to_string()[..8]),
        name: if payload.name.trim().is_empty() {
            format!("Muse Account #{}", accounts.len() + 1)
        } else {
            payload.name.trim().to_string()
        },
        email: payload.email.trim().to_string(),
        portal_url: if payload.portal_url.trim().is_empty() {
            "https://muse.ai".to_string()
        } else {
            payload.portal_url.trim().to_string()
        },
        cookie_input: payload.cookie_input.trim().to_string(),
        bootstrapped: false,
        bootstrapped_at: None,
        note: payload.note.trim().to_string(),
        created_at: now,
    };
    accounts.push(acc.clone());
    persist_accounts(app, &accounts)?;
    Ok(acc)
}

pub fn mark_bootstrapped(app: &AppHandle, account_id: &str, done: bool) -> Result<Vec<MuseAccount>, String> {
    let mut accounts = list_accounts(app)?;
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    for acc in &mut accounts {
        if acc.id == account_id {
            acc.bootstrapped = done;
            acc.bootstrapped_at = if done { Some(now.clone()) } else { None };
        }
    }
    persist_accounts(app, &accounts)?;
    Ok(accounts)
}

pub fn update_account_cookie(app: &AppHandle, account_id: &str, cookie_input: String) -> Result<Vec<MuseAccount>, String> {
    let mut accounts = list_accounts(app)?;
    for acc in &mut accounts {
        if acc.id == account_id {
            acc.cookie_input = cookie_input.trim().to_string();
        }
    }
    persist_accounts(app, &accounts)?;
    Ok(accounts)
}

pub fn delete_account(app: &AppHandle, account_id: &str) -> Result<Vec<MuseAccount>, String> {
    let mut accounts = list_accounts(app)?;
    accounts.retain(|a| a.id != account_id);
    persist_accounts(app, &accounts)?;

    // Also remove isolated webview profile directory if present
    if let Ok(base) = app_data_dir(app) {
        let prof_dir = base.join("muse_profiles").join(account_id);
        let _ = std::fs::remove_dir_all(prof_dir);
    }
    Ok(accounts)
}
