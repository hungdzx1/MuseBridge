mod accounts;
mod bridge_client;
mod config;
mod onboarding;

use accounts::{CreateAccountPayload, MuseAccount};
use bridge_client::{BatchInputItem, BatchSubmitSummary};
use config::DesktopSettings;
use muse_shared::{CommandRecord, HealthResponse};
use tauri::AppHandle;

#[tauri::command]
fn get_settings(app: AppHandle) -> Result<DesktopSettings, String> {
    config::load_settings(&app)
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: DesktopSettings) -> Result<DesktopSettings, String> {
    config::save_settings(&app, settings)
}

#[tauri::command]
async fn check_health(bridge_url: String) -> Result<HealthResponse, String> {
    bridge_client::check_bridge_health(&bridge_url).await
}

#[tauri::command]
async fn preview_bootstrap(bridge_url: String) -> Result<String, String> {
    bridge_client::fetch_bootstrap_preview(&bridge_url).await
}

#[tauri::command]
async fn list_commands(
    app: AppHandle,
    status: Option<String>,
) -> Result<Vec<CommandRecord>, String> {
    bridge_client::list_bridge_commands(&app, status).await
}

#[tauri::command]
async fn submit_batch(
    app: AppHandle,
    items: Vec<BatchInputItem>,
) -> Result<BatchSubmitSummary, String> {
    bridge_client::submit_batch(app, items).await
}

#[tauri::command]
async fn download_output(
    app: AppHandle,
    download_url: String,
    filename: String,
) -> Result<String, String> {
    bridge_client::download_file_to_output(&app, &download_url, &filename).await
}

#[tauri::command]
fn list_accounts(app: AppHandle) -> Result<Vec<MuseAccount>, String> {
    accounts::list_accounts(&app)
}

#[tauri::command]
fn add_account(app: AppHandle, payload: CreateAccountPayload) -> Result<MuseAccount, String> {
    accounts::add_account(&app, payload)
}

#[tauri::command]
fn mark_account_bootstrapped(
    app: AppHandle,
    account_id: String,
    done: bool,
) -> Result<Vec<MuseAccount>, String> {
    accounts::mark_bootstrapped(&app, &account_id, done)
}

#[tauri::command]
fn update_account_cookie(
    app: AppHandle,
    account_id: String,
    cookie_input: String,
) -> Result<Vec<MuseAccount>, String> {
    accounts::update_account_cookie(&app, &account_id, cookie_input)
}

#[tauri::command]
fn delete_account(app: AppHandle, account_id: String) -> Result<Vec<MuseAccount>, String> {
    accounts::delete_account(&app, &account_id)
}

#[tauri::command]
async fn open_muse_login(
    app: AppHandle,
    account_id: String,
    portal_url: String,
    cookie_input: String,
) -> Result<(), String> {
    onboarding::open_login_window(&app, &account_id, &portal_url, &cookie_input)
}

#[tauri::command]
fn send_bootstrap_message(
    app: AppHandle,
    account_id: String,
    text: String,
    auto_submit: bool,
) -> Result<(), String> {
    onboarding::send_text_to_login_window(&app, &account_id, &text, auto_submit)
}

#[tauri::command]
fn close_muse_login(app: AppHandle, account_id: String) -> Result<(), String> {
    onboarding::close_login_window(&app, &account_id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            check_health,
            preview_bootstrap,
            list_commands,
            submit_batch,
            download_output,
            list_accounts,
            add_account,
            mark_account_bootstrapped,
            update_account_cookie,
            delete_account,
            open_muse_login,
            send_bootstrap_message,
            close_muse_login
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
